// src/lib/paket.ts
// Aturan MURNI produk paket (bundle) — tanpa database, aman diimpor dari server maupun client.
//
// Produk paket = satu baris products biasa yang TIDAK punya stok sendiri; isinya 1+ komponen
// (produk tanpa varian ATAU satu varian tertentu) dengan jumlah bulat >= 1. Tak bersarang, tak
// bervarian. Akses datanya ada di src/lib/mock-db/paket.ts; skema & RPC-nya di
// supabase/migrations/20261027120000_produk_paket.sql.
//
// Dipisah supaya semua angka turunan (stok, berat, kebutuhan stok pesanan) dihitung SATU fungsi
// yang sama di storefront, OMS, dan pemeriksaan checkout — dan bisa diuji unit.

// Satu komponen paket. quantity = jumlah per SATU paket.
export type PaketItem = {
  productId: string
  variantId?: string
  quantity: number
}

// Kebutuhan stok minimal (bentuknya sama dengan StockRequirement di lib/warehouse.ts).
type Requirement = { productId: string; variantId?: string; quantity: number }

// Batas jumlah komponen & jumlah per komponen — pagar terhadap payload liar, bukan aturan bisnis.
export const PAKET_MAX_ITEMS = 30
export const PAKET_MAX_QTY = 999

// Kunci produk+varian. Produk tanpa varian dan variannya tak boleh bertabrakan (stok terpisah).
export function paketItemKey(item: { productId: string; variantId?: string | null }): string {
  return `${item.productId}::${item.variantId ?? ''}`
}

// === Stok turunan ===

// Stok paket = min atas komponen dari floor(stok komponen / jumlah per paket).
// `stockOf` mengembalikan stok EFEKTIF komponen (komponen arsip → 0, itu urusan pemanggil).
// `limitingKey` = komponen yang paling membatasi (untuk "dibatasi oleh <SKU>" di OMS); null bila
// paket kosong. Paket tanpa isi = stok 0 — tak bisa dijual sampai isinya diisi.
export function deriveBundleStock(
  items: readonly PaketItem[],
  stockOf: (item: PaketItem) => number,
): { stock: number; limitingKey: string | null } {
  if (items.length === 0) return { stock: 0, limitingKey: null }
  let stock = Number.POSITIVE_INFINITY
  let limitingKey: string | null = null
  for (const item of items) {
    const qty = Math.max(1, Math.floor(item.quantity))
    const raw = stockOf(item)
    const available = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0
    const bisa = Math.floor(available / qty)
    if (bisa < stock) {
      stock = bisa
      limitingKey = paketItemKey(item)
    }
  }
  return { stock: Number.isFinite(stock) ? stock : 0, limitingKey }
}

// Versi per gudang: aturan yang sama dihitung untuk tiap gudang secara terpisah, karena satu
// pesanan selalu dipenuhi SATU gudang.
export function deriveBundleStockPerWarehouse(
  items: readonly PaketItem[],
  warehouseIds: readonly string[],
  stockAt: (item: PaketItem, warehouseId: string) => number,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const warehouseId of warehouseIds) {
    out[warehouseId] = deriveBundleStock(items, (item) => stockAt(item, warehouseId)).stock
  }
  return out
}

// === Berat ===

// Berat paket (gram) = Σ berat komponen × jumlah. undefined bila ada komponen yang beratnya
// belum diisi: lebih jujur daripada menjumlahkan sebagian — paket tampil "berat belum diisi" di
// OMS dan admin tahu komponen mana yang harus dilengkapi.
export function bundleWeight(
  items: readonly PaketItem[],
  beratOf: (productId: string) => number | undefined,
): number | undefined {
  if (items.length === 0) return undefined
  let total = 0
  for (const item of items) {
    const berat = beratOf(item.productId)
    if (typeof berat !== 'number' || !Number.isFinite(berat) || berat < 1) return undefined
    total += Math.floor(berat) * Math.max(1, Math.floor(item.quantity))
  }
  return total
}

// === Kebutuhan stok ===

// Mengubah baris kebutuhan PAKET menjadi kebutuhan KOMPONEN (jumlah dikalikan). Baris bukan paket
// diteruskan apa adanya. Dipakai pemeriksaan stok gudang sebelum checkout — RPC sendiri memotong
// stok komponen, jadi pemeriksaan di depan harus menilai hal yang sama.
//
// Baris bervarian tak pernah paket (paket tak punya varian), jadi hanya baris tanpa varian yang
// dicari di `compByPaket`.
export function expandPaketRequirements<T extends Requirement>(
  reqs: readonly T[],
  compByPaket: ReadonlyMap<string, readonly PaketItem[]>,
): Requirement[] {
  const out: Requirement[] = []
  for (const req of reqs) {
    const komponen = req.variantId ? undefined : compByPaket.get(req.productId)
    if (!komponen || komponen.length === 0) {
      out.push(
        req.variantId
          ? { productId: req.productId, variantId: req.variantId, quantity: req.quantity }
          : { productId: req.productId, quantity: req.quantity },
      )
      continue
    }
    for (const k of komponen) {
      out.push(
        k.variantId
          ? { productId: k.productId, variantId: k.variantId, quantity: k.quantity * req.quantity }
          : { productId: k.productId, quantity: k.quantity * req.quantity },
      )
    }
  }
  return out
}

// Item pesanan → item stok, memakai POTRET isi paket yang disimpan RPC saat pesanan dibuat
// (order_items.komponen_paket). Baris tanpa potret diteruskan apa adanya.
//
// SENGAJA tidak jatuh ke isi paket SAAT INI bila potretnya kosong: sejak migration
// 20261027120000 RPC selalu menulis potret untuk baris paket, jadi baris tanpa potret pasti dibuat
// sebagai produk biasa. Memakai isi terkini justru salah untuk baris lama dari produk yang kemudian
// diubah menjadi paket — stok dikembalikan ke barang yang tak pernah dipotong.
export function orderItemsToStockItems(
  items: readonly (Omit<Requirement, 'variantId'> & { variantId?: string | null; komponenPaket?: readonly PaketItem[] | null })[],
): Requirement[] {
  const out: Requirement[] = []
  for (const item of items) {
    if (!item.quantity || item.quantity <= 0) continue
    const komponen = item.komponenPaket
    if (komponen && komponen.length > 0) {
      for (const k of komponen) {
        out.push(
          k.variantId
            ? { productId: k.productId, variantId: k.variantId, quantity: k.quantity * item.quantity }
            : { productId: k.productId, quantity: k.quantity * item.quantity },
        )
      }
      continue
    }
    out.push(
      item.variantId
        ? { productId: item.productId, variantId: item.variantId, quantity: item.quantity }
        : { productId: item.productId, quantity: item.quantity },
    )
  }
  return out
}

// Membaca potret jsonb order_items.komponen_paket. null bila kosong/rusak — baris diperlakukan
// sebagai produk biasa.
export function parseKomponenSnapshot(raw: unknown): PaketItem[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  const out: PaketItem[] = []
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) return null
    const o = r as Record<string, unknown>
    const productId = typeof o.product_id === 'string' ? o.product_id : ''
    const variantId = typeof o.variant_id === 'string' && o.variant_id ? o.variant_id : undefined
    const quantity = typeof o.quantity === 'number' ? o.quantity : Number(o.quantity)
    if (!productId || !Number.isInteger(quantity) || quantity < 1) return null
    out.push(variantId ? { productId, variantId, quantity } : { productId, quantity })
  }
  return out
}

// === Validasi isi paket ===

// Info komponen yang dibutuhkan validasi. undefined dari `productOf` = produk tak ditemukan.
export type PaketComponentInfo = {
  isPaket: boolean
  variantIds: readonly string[] // kosong = produk tanpa varian
}

// Payload mentah dari OMS → daftar komponen bersih. Hanya bentuk yang diperiksa di sini; aturan
// bisnisnya di validatePaketComposition.
export function parsePaketItemsPayload(raw: unknown): { items: PaketItem[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: 'Isi paket tidak valid.' }
  if (raw.length > PAKET_MAX_ITEMS) return { error: `Isi paket maksimal ${PAKET_MAX_ITEMS} produk.` }
  const items: PaketItem[] = []
  for (const r of raw) {
    if (typeof r !== 'object' || r === null) return { error: 'Isi paket tidak valid.' }
    const o = r as Record<string, unknown>
    const productId = typeof o.productId === 'string' ? o.productId.trim() : ''
    const variantId =
      typeof o.variantId === 'string' && o.variantId.trim() ? o.variantId.trim() : undefined
    if (!productId) return { error: 'Produk isi paket wajib dipilih.' }
    if (typeof o.quantity !== 'number') return { error: 'Jumlah isi paket harus berupa angka.' }
    items.push(variantId ? { productId, variantId, quantity: o.quantity } : { productId, quantity: o.quantity })
  }
  return { items }
}

// Memeriksa isi paket. Mengembalikan pesan error (Bahasa Indonesia, siap tampil) atau null.
// `paketId` = id paket yang sedang diedit (kosong saat membuat paket baru).
export function validatePaketComposition(
  items: readonly PaketItem[],
  ctx: { paketId?: string; productOf: (productId: string) => PaketComponentInfo | undefined },
): string | null {
  if (items.length === 0) return 'Isi paket minimal 1 produk.'
  if (items.length > PAKET_MAX_ITEMS) return `Isi paket maksimal ${PAKET_MAX_ITEMS} produk.`

  const seen = new Set<string>()
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) {
      return 'Jumlah tiap isi paket harus bilangan bulat minimal 1.'
    }
    if (item.quantity > PAKET_MAX_QTY) return `Jumlah tiap isi paket maksimal ${PAKET_MAX_QTY}.`
    if (ctx.paketId && item.productId === ctx.paketId) return 'Paket tidak boleh berisi dirinya sendiri.'

    const key = paketItemKey(item)
    if (seen.has(key)) return 'Ada produk yang dipilih dua kali di isi paket — gabungkan jumlahnya.'
    seen.add(key)

    const info = ctx.productOf(item.productId)
    if (!info) return 'Produk isi paket tidak ditemukan.'
    if (info.isPaket) return 'Produk paket tidak boleh berisi produk paket lain.'
    if (item.variantId) {
      if (!info.variantIds.includes(item.variantId)) return 'Varian isi paket tidak cocok dengan produknya.'
    } else if (info.variantIds.length > 0) {
      return 'Produk isi paket punya varian — pilih variannya.'
    }
  }
  return null
}

// === Spesifikasi teks (untuk impor massal, PR berikutnya) ===

// "INF-A*2 + INF-B" → [{ sku: 'INF-A', quantity: 2 }, { sku: 'INF-B', quantity: 1 }].
//
// Pemisah: koma, titik koma, baris baru, atau "+" yang DIAPIT SPASI. "+" tanpa spasi tidak memisah
// karena SKU boleh memuat "+" (SKU_REGEX di product-validation.ts). Jumlah ditulis "*N" di belakang
// SKU (spasi di sekitar "*" boleh); tanpa "*N" berarti 1. SKU dinormalkan ke huruf besar.
export function parsePaketSpec(
  spec: string,
): { items: { sku: string; quantity: number }[] } | { error: string } {
  const parts = spec
    .split(/\s+\+\s+|[,;\n]/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
  if (parts.length === 0) return { error: 'Isi paket kosong.' }

  const items: { sku: string; quantity: number }[] = []
  for (const part of parts) {
    const m = part.match(/^(.+?)\s*\*\s*(\d+)$/)
    const sku = (m ? m[1] : part).trim().toUpperCase()
    const quantity = m ? Number(m[2]) : 1
    if (!sku || /\s/.test(sku)) return { error: `Bagian "${part}" tidak bisa dibaca.` }
    if (!Number.isInteger(quantity) || quantity < 1) return { error: `Jumlah pada "${part}" minimal 1.` }
    const prev = items.find((i) => i.sku === sku)
    if (prev) prev.quantity += quantity
    else items.push({ sku, quantity })
  }
  return { items }
}

// === Tampilan (halaman produk storefront & Detail Pesanan OMS) ===

// Satu isi paket yang siap ditampilkan di halaman produk paket ("Isi Paket").
// `unitPrice` = harga jual SAAT INI per satuan (varian → harga varian); null bila produknya tak
// terbaca ATAU belum berharga (≤ 0, mis. produk khusus isi paket) — baris tetap tampil, tapi
// ringkasan hemat dilewati supaya angkanya tak menyesatkan.
// `linkable` = produk isi tayang satuan (tidak diarsipkan & bukan khusus isi paket) sehingga boleh
// ditautkan ke halamannya.
export type IsiPaketTampil = {
  key: string
  productId: string
  variantId?: string
  name: string
  variantName?: string
  imageUrl: string
  quantity: number
  unitPrice: number | null
  linkable: boolean
}

export function susunIsiPaket(
  items: readonly PaketItem[],
  productOf: (
    productId: string,
  ) => { name: string; imageUrl: string; price: number; archived: boolean; khususPaket?: boolean } | undefined,
  variantOf: (variantId: string) => { name: string; price: number } | undefined,
): IsiPaketTampil[] {
  return items.map((item) => {
    const product = productOf(item.productId)
    const variant = item.variantId ? variantOf(item.variantId) : undefined
    const raw = !product ? null : item.variantId ? (variant ? variant.price : null) : product.price
    const unitPrice = raw !== null && raw > 0 ? raw : null
    return {
      key: paketItemKey(item),
      productId: item.productId,
      ...(item.variantId ? { variantId: item.variantId } : {}),
      name: product?.name ?? 'Produk',
      ...(variant?.name ? { variantName: variant.name } : {}),
      imageUrl: product?.imageUrl ?? '',
      quantity: item.quantity,
      unitPrice,
      linkable: Boolean(product && !product.archived && !product.khususPaket),
    }
  })
}

// "Total harga satuan Rp X · Hemat Rp Y": jumlah harga satuan isi × jumlah dibanding harga paket.
// null bila tak ada yang dihemat, isi kosong, atau ada harga isi yang tak diketahui — baris hemat
// tak ditampilkan sama sekali daripada menampilkan angka setengah benar.
export function hitungHematPaket(
  isi: readonly { unitPrice: number | null; quantity: number }[],
  paketPrice: number,
): { totalSatuan: number; hemat: number } | null {
  if (isi.length === 0) return null
  let totalSatuan = 0
  for (const i of isi) {
    if (i.unitPrice === null || !Number.isFinite(i.unitPrice)) return null
    totalSatuan += i.unitPrice * i.quantity
  }
  const hemat = totalSatuan - paketPrice
  return hemat > 0 ? { totalSatuan, hemat } : null
}

// Label isi paket untuk Detail Pesanan OMS, di-resolve server dari potret (order_items.komponen_paket).
// Kunci peta = paketItemKey(komponen).
export type KomponenLabel = { name: string; variantName?: string; sku?: string }

// Satu baris daftar kemas gudang: isi paket × jumlah baris pesanan.
export type BarisKemasPaket = { key: string; name: string; variantName?: string; sku?: string; quantity: number }

// Potret isi per SATU paket → baris kemas untuk `lineQty` paket. Komponen tanpa label (produknya
// sudah dihapus) tetap muncul sebagai "Produk" supaya jumlah barang yang dikemas tak berkurang diam-diam.
export function barisKemasPaket(
  komponen: readonly PaketItem[],
  lineQty: number,
  labels?: Readonly<Record<string, KomponenLabel>>,
): BarisKemasPaket[] {
  const kali = Math.max(0, Math.floor(lineQty))
  return komponen.map((k) => {
    const key = paketItemKey(k)
    const label = labels?.[key]
    return {
      key,
      name: label?.name ?? 'Produk',
      ...(label?.variantName ? { variantName: label.variantName } : {}),
      ...(label?.sku ? { sku: label.sku } : {}),
      quantity: k.quantity * kali,
    }
  })
}
