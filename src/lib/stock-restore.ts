// src/lib/stock-restore.ts
// Aturan MURNI untuk stok yang gagal dikembalikan saat pesanan batal/kedaluwarsa (audit U4):
// bentuk isi kolom orders.stock_restore_pending, pengurangan daftar stok, dan kunci percobaan
// ulang. Tanpa I/O dan tanpa jam sistem (nowMs disuntikkan) supaya bisa diuji tanpa database.
//
// Orkestrasinya (menulis stok, menyimpan tanda, mencoba ulang) ada di lib/order-stock-return.ts.

// Satu sel stok: produk (+ varian) dan jumlahnya. Bentuknya sama dengan StockRequirement di
// lib/warehouse.ts — ditulis ulang di sini karena berkas itu server-only dan menarik mock-db.
export type StockRestoreItem = {
  productId: string
  variantId?: string
  quantity: number
}

// Isi kolom orders.stock_restore_pending.
export type StockRestorePending = {
  warehouseId?: string // gudang tujuan; kosong → gudang default (pesanan lama)
  items: StockRestoreItem[] // komponen stok yang BELUM kembali (isi paket sudah diurai)
  attempts: number // berapa kali sudah dicoba (1 = percobaan pertama saat pembatalan)
  at: string // waktu penulisan terakhir — sekaligus penanda versi untuk klaim bersyarat
  claimedAt?: string // diisi selama satu pemicu sedang mencoba ulang
}

// Berapa lama klaim percobaan ulang dihormati. Percobaan ulang normalnya selesai dalam hitungan
// detik; klaim yang lebih tua dari ini berarti pemicunya mati di tengah jalan, dan pesanan itu
// boleh diambil pemicu lain supaya tak tersangkut selamanya.
export const STOCK_RESTORE_CLAIM_MS = 10 * 60_000

function itemKey(item: { productId: string; variantId?: string }): string {
  return `${item.productId}::${item.variantId ?? ''}`
}

// Membaca isi kolom dari database. Nilai yang rusak/kosong → null (diperlakukan "tak ada yang
// tertunda"), supaya satu baris aneh tak menjatuhkan daftar masalah OMS.
export function parseStockRestorePending(raw: unknown): StockRestorePending | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (!Array.isArray(r.items) || typeof r.at !== 'string') return null

  const items: StockRestoreItem[] = []
  for (const it of r.items) {
    if (!it || typeof it !== 'object') continue
    const { productId, variantId, quantity } = it as Record<string, unknown>
    if (typeof productId !== 'string' || !productId) continue
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0) continue
    items.push(
      typeof variantId === 'string' && variantId
        ? { productId, variantId, quantity }
        : { productId, quantity },
    )
  }
  if (items.length === 0) return null

  const pending: StockRestorePending = {
    items,
    attempts: typeof r.attempts === 'number' && r.attempts > 0 ? Math.floor(r.attempts) : 1,
    at: r.at,
  }
  if (typeof r.warehouseId === 'string' && r.warehouseId) pending.warehouseId = r.warehouseId
  if (typeof r.claimedAt === 'string' && r.claimedAt) pending.claimedAt = r.claimedAt
  return pending
}

// Mengurangi `items` dengan `exclude` per sel stok; sel yang habis dibuang. Dipakai riwayat mutasi
// supaya stok yang GAGAL kembali tidak ikut dicatat seolah-olah sudah kembali.
export function subtractStockItems<T extends StockRestoreItem>(
  items: readonly T[],
  exclude: readonly StockRestoreItem[],
): T[] {
  if (exclude.length === 0) return [...items]
  const sisa = new Map<string, number>()
  for (const e of exclude) sisa.set(itemKey(e), (sisa.get(itemKey(e)) ?? 0) + e.quantity)

  const out: T[] = []
  for (const item of items) {
    const key = itemKey(item)
    const kurang = Math.min(item.quantity, sisa.get(key) ?? 0)
    if (kurang > 0) sisa.set(key, (sisa.get(key) ?? 0) - kurang)
    const quantity = item.quantity - kurang
    if (quantity > 0) out.push({ ...item, quantity })
  }
  return out
}

// true = pemicu lain sedang mencoba ulang pesanan ini dan klaimnya masih berlaku.
export function isStockRestoreClaimed(pending: StockRestorePending, nowMs: number): boolean {
  if (!pending.claimedAt) return false
  const t = new Date(pending.claimedAt).getTime()
  return Number.isFinite(t) && nowMs - t < STOCK_RESTORE_CLAIM_MS
}

// Total unit yang belum kembali — untuk pesan ke admin ("3 unit belum kembali").
export function pendingUnitCount(pending: StockRestorePending): number {
  return pending.items.reduce((n, i) => n + i.quantity, 0)
}
