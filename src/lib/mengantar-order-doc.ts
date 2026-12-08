// src/lib/mengantar-order-doc.ts
// Membaca DOKUMEN PESANAN Mengantar — bentuk yang sama di jawaban booking (POST /order) dan di
// pencarian satu pesanan (GET /order?order_id=): `{ success, data: [pesanan] }`. Murni, tanpa I/O,
// supaya bisa diuji dengan potongan respons apa adanya.
//
// ── Kenapa modul ini ada: saldo Mengantar kurang (MGT-91, 3 Des 2026) ──
// Saat saldo tak cukup, Mengantar TIDAK menolak booking. Ia menjawab success:true dan membuat
// pesanannya berstatus "Belum Dibayar": `isPaid: false`, `status: "active"`, `cnote_no` kosong.
// Dokumentasi resmi (api-public.mengantar.com/docs/id/get-orders.md) menyatakan `cnote_no` "kosong
// selama order belum dibayar" dan `isPaid` "false selama order belum dibayar". Dulu kasus ini jatuh
// ke 'no-awb' — OMS hanya menulis "Booking gagal", identitas pesanannya dibuang, dan Booking ulang
// dengan kunci idempotensi yang sama hanya memutar ulang jawaban tanpa resi itu.

export type MengantarOrderDoc = {
  isPaid?: boolean // undefined bila field tak ada di respons
  trackingNumber?: string // cnote_no, kosong → undefined
  serviceCode?: string // SERVICE_CODE
  status?: string // status kurir / "active" / "error"
  mengantarObjectId?: string // _id
  mengantarOrderId?: string // ORDER_ID — kunci pencarian GET /order?order_id=
  mengantarBatchId?: string // batch_id
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function teks(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

// Dokumen pesanan PERTAMA di respons: `{ data: [pesanan] }`, `{ data: pesanan }`, atau null.
// Respons tanpa `data` sengaja null (bukan akar respons): akar booking tak pernah berisi pesanan.
export function readMengantarOrderDoc(body: unknown): MengantarOrderDoc | null {
  const root = asRecord(body)
  if (!root) return null
  const raw = Array.isArray(root.data) ? root.data[0] : root.data
  const row = asRecord(raw)
  if (!row) return null

  const isPaid = typeof row.isPaid === 'boolean' ? row.isPaid : undefined
  const trackingNumber = teks(row.cnote_no)
  const serviceCode = teks(row.SERVICE_CODE)
  const status = teks(row.status)
  const objectId = teks(row._id)
  const orderId = teks(row.ORDER_ID)
  // batch_id bisa di item atau di akar respons; item didahulukan (lihat mengantar-shipment.ts)
  const batchId = teks(row.batch_id) ?? teks(root.batch_id)

  return {
    ...(isPaid !== undefined ? { isPaid } : {}),
    ...(trackingNumber ? { trackingNumber } : {}),
    ...(serviceCode ? { serviceCode } : {}),
    ...(status ? { status } : {}),
    ...(objectId ? { mengantarObjectId: objectId } : {}),
    ...(orderId ? { mengantarOrderId: orderId } : {}),
    ...(batchId ? { mengantarBatchId: batchId } : {}),
  }
}

// true bila jawaban booking = pesanan dibuat tapi BELUM DIBAYAR karena saldo kurang: isPaid
// eksplisit false dan tanpa resi. isPaid yang tak ada TIDAK dianggap saldo kurang — tanpa bukti,
// kasusnya tetap 'no-awb' (hasil tak pasti).
export function isUnpaidBalanceDoc(doc: MengantarOrderDoc | null): boolean {
  return !!doc && doc.isPaid === false && !doc.trackingNumber
}

// === Penanda di shipment_error ===

// Awalan shipment_error untuk kasus saldo kurang. shipment_error ditulis `${reason}: ${detail}`
// (lib/shipment-booking.ts), jadi awalan ini = nama alasannya.
export const UNPAID_BALANCE_REASON = 'unpaid-balance'

// true bila galat booking yang tersimpan adalah kasus saldo Mengantar kurang.
export function isUnpaidBalanceError(shipmentError: string | null | undefined): boolean {
  return typeof shipmentError === 'string' && shipmentError.startsWith(`${UNPAID_BALANCE_REASON}:`)
}

// Teks yang dilihat admin. Satu sumber untuk OMS, lonceng, dan pesan route.
export const UNPAID_BALANCE_LABEL = 'Saldo Mengantar tidak cukup'
// Jalur utamanya 2 langkah tanpa membuka dashboard Mengantar (lapis 1, 4 Des 2026): membuat pesanan
// BARU di dashboard justru sumber kirim ganda, karena pesanan Belum Dibayar yang lama masih ada.
export const UNPAID_BALANCE_STEPS =
  'Pesanan sudah dibuat di Mengantar tapi Belum Dibayar. 1) Isi saldo Mengantar. 2) Tekan "Bayar & terbitkan resi" di OMS. JANGAN buat pesanan baru di dashboard Mengantar dan jangan Booking ulang — pesanannya sudah ada.'
