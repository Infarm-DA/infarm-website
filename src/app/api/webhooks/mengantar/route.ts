// src/app/api/webhooks/mengantar/route.ts
// Webhook status paket Mengantar → tanggal terima & status pesanan (Dikirim) tanpa menunggu admin
// membuka OMS atau cron harian.
//   POST { cnote_no, order_id, courier, service_code, status_category }
//   Header x-signature + x-timestamp (lihat lib/mengantar-webhook.ts).
//
// ── Arti jawaban (Mengantar mencoba ulang selain 2xx, dan MENJEDA webhook setelah 20 gagal) ──
//   401  tanda tangan salah / waktu basi — bukan dari Mengantar; tak ada yang ditulis.
//   413  isi terlalu besar.
//   500  MENGANTAR_WEBHOOK_SECRET belum di-set (salah konfigurasi kita), atau penulisan status
//        gagal — Mengantar mencoba ulang.
//   200  semua yang SAH, termasuk yang sengaja diabaikan (resi bukan milik toko, status yang tak
//        menggerakkan apa pun, pembatalan dari kurir). Menjawab galat untuk kiriman sah yang memang
//        tak relevan hanya akan menghitung menuju jeda otomatis tanpa manfaat apa pun.
//
// Pelengkap, bukan pengganti: pengiriman webhook best effort (gagal 3× = hilang). Sinkron saat
// halaman Pesanan OMS dibuka (`/api/orders/sync-tracking`) dan cron `sync-delivered` tetap berjalan
// sebagai jaring pengaman — ketiganya memakai aturan yang sama (lib/courier-status-sync.ts).

import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { readTrackingSyncCandidateByTracking } from '@/lib/mock-db/orders'
import { applyCourierLabels } from '@/lib/courier-status-sync'
import { fetchTrackingDetail, trackingLabelsOf } from '@/lib/mengantar-tracking'
import {
  WEBHOOK_MAX_BODY_BYTES,
  isCourierCancellation,
  isFreshMengantarTimestamp,
  parseMengantarWebhook,
  verifyMengantarSignature,
} from '@/lib/mengantar-webhook'

// node:crypto + Supabase butuh runtime Node.js, bukan Edge
export const runtime = 'nodejs'

const LOG = '[mengantar-webhook]'

// Status webhook yang memicu pembacaan riwayat pelacakan (deteksi penjemputan gagal).
const PERLU_BACA_RIWAYAT = /pending\s*pick\s*-?\s*up|pick\s*-?\s*up\s*fail/i

export async function POST(request: Request) {
  // Secret dibaca di sini, bukan lewat requireServerSecret: di dev fungsi itu mengganti nilai kosong
  // dengan secret ACAK, yang membuat setiap kiriman gagal 401 tanpa penjelasan. Kosong = 500 yang
  // terang, persis seperti webhook Midtrans tanpa server key.
  const secret = process.env.MENGANTAR_WEBHOOK_SECRET?.trim()
  if (!secret) {
    console.error(`${LOG} MENGANTAR_WEBHOOK_SECRET belum di-set`)
    return NextResponse.json({ error: 'Webhook belum dikonfigurasi.' }, { status: 500 })
  }

  // Isi MENTAH — tanda tangan dihitung atas byte yang diterima, bukan JSON hasil serialisasi ulang.
  const rawBody = await request.text()
  if (Buffer.byteLength(rawBody, 'utf8') > WEBHOOK_MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Isi terlalu besar.' }, { status: 413 })
  }

  const timestamp = request.headers.get('x-timestamp')
  const signature = request.headers.get('x-signature')
  // Jawaban kedua penolakan SENGAJA sama: tak perlu memberi tahu pemalsu bagian mana yang salah.
  if (
    !verifyMengantarSignature(secret, timestamp, rawBody, signature) ||
    !isFreshMengantarTimestamp(timestamp, Date.now())
  ) {
    console.warn(`${LOG} kiriman ditolak: tanda tangan/waktu tidak sah`)
    return NextResponse.json({ error: 'Tanda tangan tidak sah.' }, { status: 401 })
  }

  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    body = null
  }
  const payload = parseMengantarWebhook(body)
  if (!payload) {
    // Sah (tanda tangan cocok) tapi bentuknya tak dikenal — catat, jangan dihitung sebagai gagal.
    console.warn(`${LOG} kiriman sah tapi bentuknya tak dikenali; diabaikan`)
    return NextResponse.json({ ok: true, ignored: 'bentuk-tak-dikenal' })
  }

  const { trackingNumber, statusCategory } = payload

  if (isCourierCancellation(statusCategory)) {
    // Membatalkan pesanan berarti mengembalikan stok & dana — keputusan admin, bukan webhook.
    console.warn(`${LOG} resi ${trackingNumber}: kurir mengirim ${statusCategory}; perlu dicek admin`)
    return NextResponse.json({ ok: true, ignored: 'pembatalan-kurir' })
  }

  // Lunas + status masih bisa maju + resi cocok. Selain itu (resi dari dashboard Mengantar, pesanan
  // sudah Selesai/Dibatalkan) bukan urusan webhook ini.
  const candidate = await readTrackingSyncCandidateByTracking(trackingNumber)
  if (!candidate) {
    return NextResponse.json({ ok: true, ignored: 'pesanan-tak-relevan' })
  }

  // status_category dialirkan ke kosakata status kurir yang SAMA dengan halaman lacak & sinkron
  // OMS (COURIER_STATUS_MAP lewat applyCourierLabels): DELIVERED → tanggal terima + 'Dikirim',
  // PICKED UP / ON DELIVERY → 'Dikirim', sisanya (PENDING PICKUP, UNDELIVERED, RTS, …) tak
  // menggerakkan status. 'Selesai' tak pernah ditulis otomatis.
  //
  // PENDING PICKUP pada pesanan yang masih Diproses bisa berarti PENJEMPUTAN GAGAL: Mengantar tak
  // mengirim status khusus untuk itu — kabar "Pesanan gagal di-pick up" hanya ada di riwayat
  // pelacakan (SPX 1 Des 2026: gagal 13.03, webhook PENDING PICKUP 13.19). Jadi riwayatnya dibaca
  // (GET, gratis, tanpa efek samping) dan ikut dinilai, supaya OMS langsung menandai gagal pickup.
  // Gagal membaca riwayat tak menggagalkan webhook — sinkron halaman Pesanan OMS jaring pengamannya.
  const labels = [statusCategory]
  if (candidate.status === 'Diproses' && PERLU_BACA_RIWAYAT.test(statusCategory)) {
    const detail = await fetchTrackingDetail(trackingNumber, { fresh: true })
    labels.push(...trackingLabelsOf(detail))
  }
  const outcome = await applyCourierLabels(candidate, labels, LOG)

  if (outcome.status === 'advanced' || outcome.delivered) {
    // Halaman lacak pembeli dirender server; buang cache-nya hanya bila memang ada yang berubah.
    revalidatePath('/track')
  }

  if (outcome.status === 'failed') {
    // Penulisan status gagal (DB, atau admin mengubah status bersamaan) — minta Mengantar mengulang.
    return NextResponse.json({ error: 'Gagal menyimpan status.' }, { status: 500 })
  }

  console.log(
    `${LOG} ${candidate.orderId} (${trackingNumber}) ${statusCategory}: ${outcome.status}${outcome.delivered ? ', tanggal terima dikunci' : ''}`,
  )
  return NextResponse.json({
    ok: true,
    orderId: candidate.orderId,
    result: outcome.status,
    delivered: outcome.delivered,
  })
}
