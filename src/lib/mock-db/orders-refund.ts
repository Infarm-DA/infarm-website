// src/lib/mock-db/orders-refund.ts
// Pengembalian dana: tandai/selesaikan refund, klaim sebelum uang dikirim (SEC-045),
// laporan refund GA4, dan hasil menutup tagihan.
// Dipecah dari orders.ts (audit kerapian 16 Nov 2026) — isi fungsi tidak berubah.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { providerOfOrder } from '@/lib/payment-provider'
import type { Order, RefundWorkItem } from '@/types/order'
import { isUnknownColumnError, type OrderRow } from '@/lib/mock-db/orders-shared'
import { getOrderByOrderId } from '@/lib/mock-db/orders-read'

// === Pengembalian dana ===

// Menandai pesanan sebagai PERLU_REFUND. Dipanggil saat pesanan yang SUDAH LUNAS dibatalkan.
//
// ── Kenapa penandaan ini otomatis, bukan diserahkan ke admin ──
// Uang pembeli yang tertahan adalah keadaan yang paling mudah terlupakan: pesanannya tampak
// selesai (Dibatalkan), stoknya sudah rapi, penjemputannya sudah dihapus. Tak ada satu pun
// yang menyisakan pekerjaan terlihat, padahal ada. Mengandalkan admin mengingat sendiri berarti
// mengandalkan hal yang justru tak ada pengingatnya.
//
// TIDAK menimpa status yang sudah ada: pesanan yang sudah SUDAH_REFUND atau ditandai TIDAK_PERLU
// tak boleh kembali jadi PERLU_REFUND hanya karena pembatalannya diproses ulang.
export async function markRefundNeeded(orderId: string): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({ refund_status: 'PERLU_REFUND' })
    .eq('nomor_invoice', orderId)
    .is('refund_status', null)
    .select('id')
    .maybeSingle()

  if (error) {
    if (error.code === 'PGRST204' || error.code === '42703') {
      console.error(
        `[orders] kolom refund_* belum ada untuk ${orderId} — ` +
          'jalankan migration 20260910130000_orders_refund.sql',
      )
    } else {
      console.error(`[orders] gagal menandai perlu refund ${orderId}:`, error.message)
    }
    return false
  }
  // data null = tak ada baris tersentuh, yang di sini berarti statusnya SUDAH terisi. Itu keadaan
  // normal (pembatalan diproses ulang), bukan kegagalan.
  return Boolean(data)
}

// Pesanan yang menunggu pengembalian dana, terbaru dulu.
// Daftar kerja pengembalian dana.
//
// Memuat DUA keadaan, dan itu disengaja (SEC-049):
//   PERLU_REFUND    — belum dikirim; inilah yang punya tombol
//   SEDANG_DIPROSES — sudah dikirim ke Xendit, hasilnya belum dipastikan
//
// Versi pertama hanya memuat PERLU_REFUND. Akibatnya baris yang tertinggal di SEDANG_DIPROSES —
// karena callback-nya tak kunjung datang, atau karena permintaannya timeout sehingga klaimnya
// sengaja dipertahankan — menghilang dari SETIAP layar di OMS. Uang yang mungkin sudah keluar,
// pembeli yang menunggu, dan tak satu pun daftar yang menyebutkannya. Keadaan yang paling perlu
// dilihat orang justru menjadi yang paling tak terlihat.
//
// Menampilkannya di sini tak menambah wewenang apa pun: barisnya tetap tak bisa dikirim ulang
// (server menolak apa pun selain PERLU_REFUND). Yang berubah hanya satu — ia terlihat.
export async function readOrdersNeedingRefund(limit = 200): Promise<RefundWorkItem[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    // `*` DIPERTAHANKAN dengan sengaja: sebagian kolom refund masih optional di skema (lihat
    // OrderRow), dan menyebut kolom yang belum ada membuat PostgREST menolak SELURUH query dengan
    // 42703. Penyempitannya dilakukan saat memetakan di bawah — yang menentukan kebocoran adalah
    // apa yang MENINGGALKAN server, bukan apa yang dibaca di dalamnya.
    .select('*')
    .in('refund_status', ['PERLU_REFUND', 'SEDANG_DIPROSES'])
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    console.error('[orders] gagal membaca daftar perlu refund:', error.message)
    return []
  }

  // Item pesanan SENGAJA tidak ikut diambil. Yang dibutuhkan admin di daftar ini adalah siapa,
  // berapa, dibayar lewat apa, dan sejak kapan menunggu — bukan isi paketnya.
  return ((data as OrderRow[]) ?? []).map((r) => ({
    orderId: r.nomor_invoice,
    customerName: r.nama_customer,
    ...(r.no_telepon ? { customerPhone: r.no_telepon } : {}),
    ...(r.email ? { customerEmail: r.email } : {}),
    date: r.created_at,
    totalAmount: r.jumlah_total,
    ...(r.metode_pembayaran ? { paymentMethod: r.metode_pembayaran } : {}),
    ...(r.refund_status === 'PERLU_REFUND' || r.refund_status === 'SEDANG_DIPROSES'
      ? { refundStatus: r.refund_status }
      : {}),
    ...(r.refund_reference ? { refundReference: r.refund_reference } : {}),
    ...(r.refund_at ? { refundAt: r.refund_at } : {}),
    ...(r.refund_by ? { refundBy: r.refund_by } : {}),
    gateway: providerOfOrder({ invoiceUrl: r.invoice_url ?? undefined, transactionId: r.id_transaksi ?? undefined }),
  }))
}

// SEDANG_DIPROSES SENGAJA TIDAK ADA DI SINI (SEC-049). Keadaan itu hanya boleh ditulis oleh
// claimRefundForProcessing(), yang mewajibkan sebuah `reference`. Membiarkannya bisa ditulis lewat
// jalur ini berarti membuka kembali cara melahirkan baris "sedang diproses" tanpa nomor referensi —
// baris yang tak bisa dicocokkan callback mana pun, dan karenanya tak akan pernah tertutup.
export type RefundResolution =
  | { status: 'SUDAH_REFUND'; amount: number; note: string; by: string; reference?: string }
  | { status: 'TIDAK_PERLU'; note: string; by: string }

// Menutup satu baris daftar kerja refund.
//
// `by` dan `note` WAJIB untuk kedua cabang. Pengembalian dana jalur transfer bank dijalankan
// manusia di luar sistem ini, jadi satu-satunya bukti yang akan pernah ada adalah apa yang
// diketik di sini — nomor referensi transfer, atau alasan mengapa tak ada yang perlu dikembalikan.
export async function resolveRefund(
  orderId: string,
  resolution: RefundResolution,
): Promise<Order | null> {
  const supabase = createAdminClient()
  const patch: Record<string, string | number | null> = {
    refund_status: resolution.status,
    refund_note: resolution.note.slice(0, 1000),
    refund_at: new Date().toISOString(),
    refund_by: resolution.by.slice(0, 120),
    // TIDAK_PERLU tak memindahkan uang, jadi nominalnya dikosongkan alih-alih ditulis 0 — nol
    // berarti "dikembalikan, tapi habis dipotong biaya", makna yang sama sekali berbeda.
    refund_amount: resolution.status === 'TIDAK_PERLU' ? null : Math.round(resolution.amount),
    // Hanya terisi bila SISTEM yang mengembalikan (id refund/void Xendit). Pengembalian manual
    // meninggalkannya null — dan itu keadaan yang akan tetap umum, karena transfer bank tak bisa
    // dikembalikan lewat Xendit sama sekali.
    //
    // Pada SEDANG_DIPROSES nilainya JUSTRU paling penting: itulah satu-satunya cara mencocokkan
    // callback `refund.succeeded`/`refund.failed` yang datang belakangan dengan pesanan ini.
    refund_reference:
      resolution.status !== 'TIDAK_PERLU' && resolution.reference ? resolution.reference : null,
  }

  // Hanya baris yang BELUM selesai yang boleh ditutup. Ini compare-and-swap: dua admin yang
  // menekan tombol bersamaan tak boleh sama-sama berhasil, karena keduanya lalu mengira uangnya
  // sudah dikirim padahal hanya satu yang benar-benar mengirim.
  //
  // SEDANG_DIPROSES ikut boleh ditutup di sini, dan itu perlu: bila Xendit sudah menerima
  // permintaannya tapi hasilnya gagal tercatat (atau callback-nya tak pernah datang), penutupan
  // manual oleh admin yang sudah memeriksa dashboard adalah SATU-SATUNYA jalan keluar barisnya.
  // Menutup pintu itu akan membuat baris tersebut tertahan selamanya.
  const { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('nomor_invoice', orderId)
    .in('refund_status', ['PERLU_REFUND', 'SEDANG_DIPROSES'])
    .select('id')
    .maybeSingle()

  if (error) {
    console.error(`[orders] gagal menutup refund ${orderId}:`, error.message)
    return null
  }
  if (!data) return null
  return getOrderByOrderId(orderId)
}

// === Klaim pengembalian dana SEBELUM uang dikirim (SEC-045) ===

// Menandai satu baris sebagai SEDANG DIKERJAKAN, atomik, sebelum Xendit dipanggil.
//
// Kenapa ada: memeriksa `refundStatus` dari hasil query lalu memanggil Xendit adalah pola
// baca-lalu-bertindak. Di antara keduanya ada jeda jaringan, dan dua permintaan kembar — dua tab,
// dua admin, satu curl yang diulang — bisa sama-sama lolos pemeriksaan itu lalu sama-sama
// mengirim uang. Uang yang terkirim dua kali tak bisa ditarik kembali.
//
// `WHERE refund_status = 'PERLU_REFUND'` dijalankan DATABASE, jadi berapa pun permintaan yang tiba
// bersamaan, hanya satu yang memenangkannya. Yang kalah berhenti tanpa pernah menyentuh Xendit.
// Pola yang sama dengan CAS pembatalan pesanan (SEC-020) — bedanya, yang dilindungi di sini bukan
// stok yang bisa dikoreksi, melainkan transfer keluar yang permanen.
//
// `reference` diisi id CHARGE (`ewc_…`), bukan nomor refund: nomor refund belum ada pada titik ini,
// sedangkan id charge sudah diketahui dan disebut kembali oleh Xendit di callback sebagai
// `data.charge_id`. Jadi callback yang tiba sebelum balasan HTTP-nya diproses tetap bisa menemukan
// baris ini. Nomor refund dari Xendit (`ewr_…`) menimpanya di finalizeClaimedRefund.
//
// Dulu diisi kunci acak. Callback secepat itu pasti tak menemukan apa pun dan tak pernah dikirim
// ulang, karena webhook membalas 200 untuk callback yang tak cocok.
export async function claimRefundForProcessing(
  orderId: string,
  claim: { reference: string; by: string; amount: number; note: string },
): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({
      refund_status: 'SEDANG_DIPROSES',
      refund_reference: claim.reference,
      refund_by: claim.by.slice(0, 120),
      refund_amount: Math.round(claim.amount),
      refund_at: new Date().toISOString(),
      refund_note: claim.note.slice(0, 1000),
    })
    .eq('nomor_invoice', orderId)
    .eq('refund_status', 'PERLU_REFUND')
    .select('id')
    .maybeSingle()

  if (error) {
    console.error(`[orders] gagal mengklaim refund ${orderId}:`, error.message)
    return false
  }
  return Boolean(data)
}

// Menutup klaim yang uangnya SUDAH dikirim.
//
// Dikunci pada `refund_reference` klaimnya, bukan hanya pada nomor invoice: bila baris itu sudah
// disentuh proses lain (mis. callback yang tiba lebih cepat daripada respons HTTP-nya), penulisan
// ini harus KALAH, bukan menimpa hasil yang lebih baru.
export async function finalizeClaimedRefund(
  orderId: string,
  claimReference: string,
  hasil: { status: 'SUDAH_REFUND' | 'SEDANG_DIPROSES'; note: string; reference?: string },
): Promise<Order | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({
      refund_status: hasil.status,
      refund_note: hasil.note.slice(0, 1000),
      refund_at: new Date().toISOString(),
      // Nomor dari Xendit menggantikan kunci klaim kita — itulah yang dicocokkan callback
      // refund.succeeded/refund.failed nanti. Bila Xendit tak memberi nomor, kunci klaim
      // DIPERTAHANKAN: apa pun lebih baik daripada null, yang membuat barisnya tak bisa dicocokkan
      // oleh siapa pun (SEC-049).
      refund_reference: hasil.reference || claimReference,
    })
    .eq('nomor_invoice', orderId)
    .eq('refund_reference', claimReference)
    .eq('refund_status', 'SEDANG_DIPROSES')
    .select('id')
    .maybeSingle()

  if (error) {
    console.error(`[orders] gagal menutup klaim refund ${orderId}:`, error.message)
    return null
  }
  if (!data) return null
  return getOrderByOrderId(orderId)
}

// Melepas klaim yang ternyata TAK JADI mengirim uang, mengembalikan barisnya menjadi pekerjaan.
//
// ⚠️ HANYA untuk penolakan yang PASTI — Xendit menjawab dengan kode error yang jelas, jadi kita
// tahu tak ada uang yang keluar. Timeout dan respons tak terbaca TIDAK BOLEH dilepas: pada kedua
// kasus itu permintaannya bisa saja sampai dan diproses setelah kita berhenti menunggu. Melepasnya
// berarti mengundang pengiriman kedua untuk uang yang mungkin sudah keluar — persis kerusakan yang
// klaim ini dibangun untuk mencegah.
export async function releaseRefundClaim(
  orderId: string,
  claimReference: string,
  alasan: string,
  // Gateway yang menolak — dulu tertulis mati "Xendit", sehingga penolakan Midtrans ikut tercatat
  // sebagai penolakan Xendit.
  gateway: 'Xendit' | 'Midtrans' = 'Xendit',
): Promise<boolean> {
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('orders')
    .update({
      refund_status: 'PERLU_REFUND',
      refund_reference: null,
      refund_at: null,
      refund_by: null,
      refund_amount: null,
      refund_note: `Percobaan pengembalian ditolak ${gateway}: ${alasan}`.slice(0, 1000),
    })
    .eq('nomor_invoice', orderId)
    .eq('refund_reference', claimReference)
    .eq('refund_status', 'SEDANG_DIPROSES')

  if (error) {
    console.error(`[orders] gagal melepas klaim refund ${orderId}:`, error.message)
    return false
  }
  return true
}

// Menyelesaikan pengembalian dana yang tadinya SEDANG_DIPROSES, berdasarkan callback Xendit.
//
// Pencocokannya lewat `refund_reference` — nomor yang Xendit berikan saat pengembalian dimulai dan
// yang ia sebut kembali di callback-nya. Bukan lewat nomor invoice: callback refund TIDAK memuat
// `external_id` kita, jadi nomor inilah satu-satunya benang penghubungnya.
//
// `berhasil: false` mengembalikan barisnya ke PERLU_REFUND, bukan menandainya gagal permanen —
// dananya memang belum kembali ke pembeli, jadi ia harus MUNCUL LAGI sebagai pekerjaan. Alasannya
// ditambahkan ke catatan supaya admin tahu percobaan sebelumnya sudah pernah dilakukan.
export async function settleRefundByReference(
  reference: string,
  berhasil: boolean,
  detail: string,
): Promise<{ orderId: string } | null> {
  const supabase = createAdminClient()

  const { data: rows, error: readError } = await supabase
    .from('orders')
    .select('nomor_invoice, refund_note')
    .eq('refund_reference', reference)
    .eq('refund_status', 'SEDANG_DIPROSES')
    .limit(1)

  if (readError) {
    console.error(`[orders] gagal mencari refund ref ${reference}:`, readError.message)
    return null
  }
  const row = (rows as { nomor_invoice: string; refund_note: string | null }[] | null)?.[0]
  // Tak ketemu = callback untuk pengembalian yang bukan milik kita, ATAU sudah diselesaikan
  // callback kembar sebelumnya. Keduanya bukan kesalahan — Xendit mengulang kirim callback.
  if (!row) return null

  const catatanLama = row.refund_note ?? ''
  const patch: Record<string, string | null> = berhasil
    ? {
        refund_status: 'SUDAH_REFUND',
        refund_at: new Date().toISOString(),
        refund_note: `${catatanLama} — dikonfirmasi Xendit: ${detail}`.trim().slice(0, 1000),
      }
    : {
        refund_status: 'PERLU_REFUND',
        // Waktu & pelaku dikosongkan: tak ada pengembalian yang benar-benar terjadi, dan
        // meninggalkannya akan membuat baris ini terbaca seolah pernah selesai.
        refund_at: null,
        refund_by: null,
        refund_amount: null,
        refund_reference: null,
        refund_note: `${catatanLama} — GAGAL menurut Xendit: ${detail}. Perlu diulang.`
          .trim()
          .slice(0, 1000),
      }

  // `.select()` WAJIB: tanpa itu UPDATE yang tak mengenai baris apa pun tetap "berhasil", dan
  // callback kembar (atau callback yang kalah cepat dari finalizeClaimedRefund) ikut mengira
  // dirinya yang menutup refund ini. Status di DB tetap benar, tapi efek samping sesudahnya —
  // event GA4 `refund` — akan terkirim dua kali. Hanya pemenang yang mendapat orderId.
  const { data: updated, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('nomor_invoice', row.nomor_invoice)
    .eq('refund_status', 'SEDANG_DIPROSES')
    .select('id')
    .maybeSingle()

  if (error) {
    console.error(`[orders] gagal menutup refund ${row.nomor_invoice}:`, error.message)
    return null
  }
  if (!updated) return null
  return { orderId: row.nomor_invoice }
}

// === Laporan refund ke GA4 ===

// Hasil `claimGaRefundSend`:
//   CLAIMED     → pemanggil ini satu-satunya yang boleh mengirim event `refund` untuk pesanan ini.
//   TAKEN       → sudah dikirim (atau sedang dikirim) oleh pemanggil lain — JANGAN kirim.
//   UNAVAILABLE → kolom belum di-migrate / DB galat. Pemanggil tetap boleh mengirim: ia hanya
//                 dipanggil oleh PEMENANG perpindahan ke SUDAH_REFUND (compare-and-swap di
//                 resolveRefund / finalizeClaimedRefund / settleRefundByReference), jadi lapis itu
//                 masih menjaga satu event per pesanan.
export type GaRefundClaim = 'CLAIMED' | 'TAKEN' | 'UNAVAILABLE'

// Menandai event GA4 `refund` pesanan ini SEDANG/SUDAH dikirim — sekali saja, walau dipanggil
// serentak. Syaratnya dinilai database: ga_refund_sent_at masih NULL dan refund-nya SUDAH_REFUND.
//
// Kenapa kolom tersendiri, bukan cukup mengandalkan perpindahan status: penjaga di status hanya
// berlaku bila SETIAP jalur penutupan refund menulis dengan benar. Kolom ini menjaga di satu
// tempat untuk semua jalur, sekaligus menyisakan jejak pesanan yang refund-nya BELUM sampai ke GA4
// (pengiriman gagal, atau pesanan dari sebelum fitur ini) — itulah daftar yang perlu disusulkan.
export async function claimGaRefundSend(orderId: string): Promise<GaRefundClaim> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({ ga_refund_sent_at: new Date().toISOString() })
    .eq('nomor_invoice', orderId)
    .eq('refund_status', 'SUDAH_REFUND')
    .is('ga_refund_sent_at', null)
    .select('id')
    .maybeSingle()

  if (error) {
    if (isUnknownColumnError(error)) {
      console.error(
        `[orders] kolom ga_refund_sent_at belum ada (${orderId}) — jalankan migration 20261005130000_orders_ga_refund_sent_at.sql. Event refund tetap dikirim tanpa penanda.`,
      )
    } else {
      console.error(`[orders] gagal mengklaim laporan refund GA4 ${orderId}:`, error.message)
    }
    return 'UNAVAILABLE'
  }
  return data ? 'CLAIMED' : 'TAKEN'
}

// Melepas klaim yang ternyata GAGAL terkirim ke GA4, supaya pesanan ini muncul lagi di daftar
// susulan (ga_refund_sent_at IS NULL). Hanya untuk kegagalan yang pasti tak tercatat di GA4.
export async function releaseGaRefundClaim(orderId: string): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('orders')
    .update({ ga_refund_sent_at: null })
    .eq('nomor_invoice', orderId)

  if (error) {
    console.error(`[orders] gagal melepas klaim laporan refund GA4 ${orderId}:`, error.message)
  }
}

// === Hasil mematikan tagihan Xendit ===

// Dipanggil SETELAH POST /invoices/{id}/expire!, oleh alur pembatalan pesanan.
//
// `expired: true` juga MENGOSONGKAN invoice_expire_error: percobaan sebelumnya yang gagal sudah
// tak relevan begitu tagihannya benar-benar mati, dan pesan lama yang tertinggal akan membuat
// admin mengejar sesuatu yang sudah beres.
export type InvoiceExpiryUpdate = { expired: true } | { expired: false; error: string }

export async function setInvoiceExpiry(
  orderId: string,
  update: InvoiceExpiryUpdate,
): Promise<boolean> {
  const supabase = createAdminClient()
  const patch: Record<string, string | null> = update.expired
    ? { invoice_expired_at: new Date().toISOString(), invoice_expire_error: null }
    : { invoice_expire_error: update.error.slice(0, 500) }

  const { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('nomor_invoice', orderId)
    .select('id')
    .maybeSingle()

  if (error) {
    // PGRST204/42703 = migration 20260910120000 belum dijalankan. Dicetak dengan nama filenya
    // karena akibatnya TIDAK terlihat di UI: pembatalan pesanannya sendiri tetap berhasil, hanya
    // jejak tagihannya yang hilang — dan justru jejak itu yang menjadi daftar kerja admin.
    if (error.code === 'PGRST204' || error.code === '42703') {
      console.error(
        `[orders] kolom invoice_expire* belum ada untuk ${orderId} — ` +
          'jalankan migration 20260910120000_orders_invoice_expire.sql',
      )
    } else {
      console.error(`[orders] gagal menyimpan hasil mematikan tagihan ${orderId}:`, error.message)
    }
    return false
  }
  return Boolean(data)
}
