// src/lib/delivery-proof.ts
// Mengurai BUKTI PENGIRIMAN (foto/video kurir) dari respons GET /order Mengantar. Murni — tanpa
// I/O — supaya bisa diuji dengan potongan respons apa adanya.
//
// ── Dua tempat bukti, menurut dokumentasi (api-public.mengantar.com/docs/id/get-orders.md) ──
//   1. `proofHistory[]` di objek pesanan: { status, date, photo, video? } — SEMUA kurir, tapi HANYA
//      muncul bila pesanan dicari dengan `?order_id=` (pencarian `?tracking_id=` mengembalikannya
//      kosong).
//   2. `history[].proofUrl` — entri DELIVERED, terdokumentasi untuk JNE.
// Keduanya dibaca; tautan yang sama hanya dicatat sekali.
//
// ── Kenapa tautan tak pernah disimpan ──
// Foto J&T dilayani dari jmsfile.jntexpress.id dengan tautan bertanda tangan (`?AccessKey…`) yang
// kedaluwarsa. Menyimpannya di database berarti menyimpan tautan yang mati; meminta ulang ke Mengantar
// setiap kali dibutuhkan selalu memberi tautan segar.
//
// ── Hanya https ──
// Sandbox Mengantar mengisi `proofUrl` dengan teks contoh ("url.jpeg"). Apa pun selain URL https
// dibuang supaya OMS tak menampilkan gambar rusak.

export type DeliveryProofItem = {
  kind: 'photo' | 'video'
  url: string
  status?: string // mis. "DELIVERED"
  date?: string // apa adanya dari Mengantar (ISO atau "DD-MM-YYYY HH:mm")
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

// Objek pesanan di dalam respons: `{ data: [pesanan] }`, `{ data: pesanan }`, atau pesanan langsung.
function orderObjectOf(body: unknown): Record<string, unknown> | null {
  const root = asRecord(body)
  if (!root) return null
  const data = root.data
  if (Array.isArray(data)) return asRecord(data[0])
  return asRecord(data) ?? root
}

// Semua bukti pengiriman yang bisa ditampilkan, urut sesuai respons. Kosong = belum ada bukti.
export function parseDeliveryProofs(body: unknown): DeliveryProofItem[] {
  const order = orderObjectOf(body)
  if (!order) return []

  const items: DeliveryProofItem[] = []
  const seen = new Set<string>()
  const add = (item: DeliveryProofItem) => {
    if (!isHttpsUrl(item.url) || seen.has(item.url)) return
    seen.add(item.url)
    items.push(item)
  }

  // === 1. proofHistory[] ===
  if (Array.isArray(order.proofHistory)) {
    for (const raw of order.proofHistory) {
      const row = asRecord(raw)
      if (!row) continue
      const status = asString(row.status) || undefined
      const date = asString(row.date) || undefined
      const photo = asString(row.photo)
      const video = asString(row.video)
      if (photo) add({ kind: 'photo', url: photo, status, date })
      if (video) add({ kind: 'video', url: video, status, date })
    }
  }

  // === 2. history[].proofUrl ===
  if (Array.isArray(order.history)) {
    for (const raw of order.history) {
      const row = asRecord(raw)
      const url = asString(row?.proofUrl)
      if (!row || !url) continue
      add({
        kind: 'photo',
        url,
        status: asString(row.code) || undefined,
        date: asString(row.date) || undefined,
      })
    }
  }

  return items
}
