// src/lib/order-create-pricing.ts
// Harga OTORITATIF pesanan baru (murni, tanpa database): harga per baris dari DB — paket/combo,
// varian, atau harga satuan — beserta hadiah promo yang berhak diterima. Dipakai
// POST /api/orders/create; route yang membaca data dan menerjemahkan penolakan menjadi respons HTTP.
// Dipisah dari route (audit kerapian 16 Nov 2026) supaya bisa diuji unit; urutan pemeriksaan dan
// hasilnya tidak berubah.

import { allocateComboPrices } from '@/lib/promo-cart'
import { comboMultiplier } from '@/lib/cart-lines'
import { bisaDibeliSatuan } from '@/lib/khusus-paket'
import { comboIdOf } from '@/lib/order-create-payload'
import { isPromotionExpired, type Promotion } from '@/types/promotion'
import type { PriceCheckLine } from '@/lib/price-change'
import type { OrderItem } from '@/types/order'
import type { StoredProduct } from '@/types/product'
import type { ProductVariant } from '@/types/variant'
import { comboPeriodStatus, type ProductCombo } from '@/types/combo'

// === Harga per baris ===

// Alasan penolakan. Route menerjemahkannya menjadi respons 422 dengan teks yang sama seperti dulu.
export type PricingRejection =
  | { code: 'COMBO_INVALID'; comboName: string }
  | { code: 'COMBO_OUT_OF_PERIOD'; comboName: string }
  | { code: 'PRODUCT_UNAVAILABLE' }
  | { code: 'MIN_ORDER_QTY'; productId: string; productName: string; minOrderQty: number }
  | { code: 'VARIANT_INVALID' }

export type PricedOrder = {
  subtotal: number
  pricedItems: OrderItem[]
  // Pasangan harga satuan klien ↔ server PER BARIS, untuk deteksi PRICE_CHANGED (lib/price-change.ts)
  priceCheckLines: PriceCheckLine[]
}

export type PriceOrderInput = {
  items: OrderItem[]
  products: Map<string, StoredProduct>
  variants: Map<string, ProductVariant>
  // Paket yang diklaim keranjang; claimedCombos[i] = hasil baca DB untuk claimedComboIds[i]
  claimedComboIds: string[]
  claimedCombos: (ProductCombo | null)[]
  // "Sekarang" untuk memeriksa periode paket. Disuntik agar fungsi tetap murni & bisa diuji;
  // route mengisi Date.now().
  nowMs?: number
}

// Menetapkan harga tiap baris pesanan dari data DB dan menjumlahkan subtotalnya. Penolakan pertama
// yang ditemui dikembalikan — urutannya: paket dulu (semuanya), lalu baris demi baris.
export function priceOrderLines(
  input: PriceOrderInput,
): { ok: true; value: PricedOrder } | { ok: false; rejection: PricingRejection } {
  const { items, products, variants, claimedComboIds, claimedCombos } = input
  const nowMs = input.nowMs ?? Date.now()

  // === Harga paket/combo — OTORITATIF dari DB (SEC-033) ===
  //
  // Sebelum ini server tak mengenal `comboId` sama sekali, sehingga tiap anggota paket jatuh ke
  // `prod.promoPrice` di cabang terakhir. Akibatnya pembeli melihat harga paket di layar lalu
  // DITAGIH harga satuan — arah kerugiannya terbalik dari kebanyakan temuan: yang dirugikan
  // pembeli, bukan toko.
  //
  // Polanya menyalin dua cabang yang sudah terbukti di bawah (promo_price produk & harga varian):
  // ambil baris otoritatif dari DB, pastikan anak benar-benar milik induknya, baru tetapkan harga.
  const comboUnitPrice = new Map<string, number>() // kunci: `${comboId}::${productId}`

  // Paket yang diklaim tapi TIDAK lolos verifikasi kini DITOLAK 422, bukan diam-diam dihargai
  // satuan seperti sebelumnya (SEC-033 lanjutan).
  //
  // Kenapa berubah sikap: keranjang dulu membiarkan pembeli menghapus satu anggota paket, dan sisa
  // itemnya tetap membawa comboId sambil MENAMPILKAN harga alokasi paket (mis. 11.392). Server
  // menolak pencocokan lalu menagih harga satuan (15.000) — pembeli membayar lebih tanpa
  // diberi tahu. Sejak keranjang memperlakukan paket sebagai satu kesatuan (stepper dikunci,
  // menghapus satu anggota mengeluarkan seluruh paket), klien yang sah TIDAK MUNGKIN lagi
  // mengirim paket rusak. Jadi kalau tetap terjadi, itu cookie basi atau manipulasi — dan
  // menolak terang-terangan jauh lebih baik daripada menagih lebih diam-diam.
  for (const [index, comboId] of claimedComboIds.entries()) {
    const combo = claimedCombos[index]
    if (!combo || !combo.isActive) {
      return { ok: false, rejection: { code: 'COMBO_INVALID', comboName: 'yang dipilih' } }
    }
    // Di luar periode berlaku (belum mulai / sudah berakhir). Pembeli bisa saja masih menyimpannya
    // di keranjang dari sebelum batasnya lewat — ditolak dengan alasan sendiri supaya ia tahu
    // paketnya berakhir, bukan "berubah". Tak jatuh ke harga satuan, sama seperti COMBO_INVALID.
    if (comboPeriodStatus(combo, nowMs) !== 'running') {
      return { ok: false, rejection: { code: 'COMBO_OUT_OF_PERIOD', comboName: combo.name } }
    }

    const lines = items.filter((it) => comboIdOf(it) === comboId)

    // Isi paket harus berupa KELIPATAN SERAGAM dari definisinya di DB: paket 1-1-1 boleh 3-3-3
    // (tiga paket) tapi tidak 3-3-2; setiap anggota tepat satu baris, tanpa varian, tanpa produk
    // asing. Aturannya satu fungsi yang juga dipakai keranjang (lib/cart-lines.ts) — keranjang
    // tak bisa lagi menyatakan sah sesuatu yang ditolak di sini.
    //
    // Sebelumnya hanya N = 1 yang diterima, dan pemeriksaannya bolong: paket A-B yang dikirim
    // sebagai [A, A] lolos karena jumlah barisnya kebetulan sama dan setiap A cocok.
    if (comboMultiplier(combo.items, lines) === null) {
      return { ok: false, rejection: { code: 'COMBO_INVALID', comboName: combo.name } }
    }

    // Harga dialokasikan ulang di server dengan fungsi yang SAMA PERSIS dengan yang dipakai klien
    // saat menyusun keranjang (allocateComboPrices), memakai comboPrice dari DB. Fungsi yang sama
    // = pembulatan yang sama = total server identik dengan yang dilihat pembeli. Harga di sini
    // harga SATUAN per produk, jadi N paket otomatis bernilai N × harga paket di loop bawah.
    for (const alloc of allocateComboPrices(combo.items, combo.comboPrice)) {
      comboUnitPrice.set(`${comboId}::${alloc.productId}`, alloc.price)
    }
  }

  let subtotal = 0
  const pricedItems: OrderItem[] = []
  for (const it of items) {
    const prod = products.get(it.productId)
    // Produk wajib ada, tidak diarsipkan, dan bukan khusus isi paket (tak dijual satuan); harga
    // diambil dari DB, bukan dari payload. RPC create_order_with_items menolak hal yang sama.
    if (!prod || !bisaDibeliSatuan(prod)) {
      return { ok: false, rejection: { code: 'PRODUCT_UNAVAILABLE' } }
    }

    // === Minimum pembelian per produk (otoritatif dari DB, bukan dari payload) ===
    // Berlaku PER BARIS keranjang (produk+varian) — konsisten dengan tombol +/− di keranjang.
    const minQty = prod.minOrderQty ?? 1
    if (minQty > 1 && it.quantity < minQty) {
      return {
        ok: false,
        rejection: {
          code: 'MIN_ORDER_QTY',
          productId: it.productId,
          productName: prod.name,
          minOrderQty: minQty,
        },
      }
    }

    // Baris berpaket dihargai dengan alokasi paket. Paket yang TIDAK lolos verifikasi tak pernah
    // sampai ke sini — sudah ditolak COMBO_INVALID di atas (dulu jatuh ke harga satuan; sikap itu
    // dicabut karena pembeli ditagih lebih tanpa diberi tahu). Baris tanpa comboId melanjutkan ke
    // harga varian / harga satuan di bawah.
    const comboPrice = comboIdOf(it)
      ? comboUnitPrice.get(`${comboIdOf(it)}::${it.productId}`)
      : undefined

    if (comboPrice !== undefined) {
      subtotal += comboPrice * it.quantity
      pricedItems.push({
        productId: it.productId,
        name: prod.name,
        quantity: it.quantity,
        price: comboPrice, // snapshot harga PAKET hasil alokasi server
        comboId: comboIdOf(it), // → order_items.combo_id, dasar laporan penjualan paket
      })
    } else if (it.variantId) {
      // === Produk BERVARIAN: harga OTORITATIF dari varian (bukan dari payload) ===
      const variant = variants.get(it.variantId)
      // Varian wajib ada & benar-benar milik produk ini → cegah manipulasi (harga/varian palsu).
      if (!variant || variant.productId !== it.productId) {
        return { ok: false, rejection: { code: 'VARIANT_INVALID' } }
      }
      subtotal += variant.price * it.quantity
      pricedItems.push({
        productId: it.productId,
        name: prod.name,
        quantity: it.quantity,
        price: variant.price, // snapshot harga VARIAN dari DB
        variantId: it.variantId,
      })
    } else {
      subtotal += prod.promoPrice * it.quantity
      pricedItems.push({
        productId: it.productId,
        name: prod.name,
        quantity: it.quantity,
        price: prod.promoPrice, // snapshot harga jual dari DB
      })
    }
  }

  // Diambil di sini karena saat ini `pricedItems` masih tepat satu baris per `items` dengan urutan
  // sama (hadiah promo baru disisipkan sesudahnya, dan tak pernah dibandingkan).
  const priceCheckLines: PriceCheckLine[] = items.map((it, index) => ({
    productId: it.productId,
    ...(it.variantId ? { variantId: it.variantId } : {}),
    ...(comboIdOf(it) ? { comboId: comboIdOf(it) } : {}),
    name: pricedItems[index].name,
    clientPrice: it.price,
    serverPrice: pricedItems[index].price,
  }))

  return { ok: true, value: { subtotal, pricedItems, priceCheckLines } }
}

// === Hadiah promo (type='free_product') ===

export type FreeProductWarning = { code: string; promotionId: string; productName: string }
export type FreeProductPromo = { id: string; name: string; type: string; value: number }

// Memilih produk hadiah dari promo yang tersedia (kuotanya belum habis) berdasarkan subtotal hasil
// hitung SERVER. Client TIDAK dipercaya soal produk gratis — hanya promo yang benar-benar memenuhi
// syarat yang menambahkan hadiah, mencegah manipulasi dapat barang gratis tanpa min_purchase.
export function pickFreeProducts(
  availablePromotions: Promotion[],
  subtotal: number,
  products: Map<string, StoredProduct>,
  nowMs: number,
): { items: OrderItem[]; promos: FreeProductPromo[]; warnings: FreeProductWarning[] } {
  const items: OrderItem[] = []
  const addedFreeIds = new Set<string>()
  // Peringatan yang ikut dikirim ke pembeli bersama respons sukses (bukan error — pesanannya tetap
  // dibuat). Lihat blok hadiah tak tersedia di bawah.
  const warnings: FreeProductWarning[] = []
  // Promo hadiah yang benar-benar diberikan, untuk orders.promo_terpakai. `value` = harga jual
  // hadiah SAAT pesanan dibuat — biaya promo bagi toko. Dulu hadiah tak tercatat di sana sama sekali
  // (hanya order_items.promotion_id, harga 0), sehingga laporan biaya promo hadiah selalu kosong.
  const promos: FreeProductPromo[] = []
  for (const promo of availablePromotions) {
    if (promo.type !== 'free_product' || !promo.isActive || !promo.freeProductId) continue
    if (isPromotionExpired(promo.endAt, nowMs)) continue // sudah kedaluwarsa
    if (promo.startAt && new Date(promo.startAt).getTime() > nowMs) continue // belum mulai
    if (subtotal < promo.minPurchase) continue // syarat belanja belum terpenuhi
    if (addedFreeIds.has(promo.freeProductId)) continue // hindari duplikat produk gratis
    const prod = products.get(promo.freeProductId)
    // Hadiah tak tersedia. Dulu dilewati DIAM-DIAM: pembeli sudah memenuhi syarat, sudah melihat
    // janji hadiah di keranjang, lalu tak menerimanya tanpa satu pun pesan. Kini dicatat sebagai
    // peringatan yang ikut dikirim di respons dan ditampilkan di halaman sukses.
    //
    // Checkout SENGAJA tidak diblokir: menggagalkan pembelian gara-gara bonus yang kebetulan habis
    // jauh lebih merugikan pembeli daripada memberitahunya dengan jujur.
    if (!prod || !bisaDibeliSatuan(prod) || prod.stock <= 0) {
      warnings.push({
        code: 'FREE_PRODUCT_UNAVAILABLE',
        promotionId: promo.id,
        productName: prod?.name ?? promo.freeProductName ?? 'Produk hadiah',
      })
      continue
    }
    addedFreeIds.add(promo.freeProductId)
    promos.push({ id: promo.id, name: promo.name, type: promo.type, value: prod.promoPrice })
    items.push({
      productId: promo.freeProductId,
      name: prod.name,
      quantity: 1, // aturan promo: 1 produk hadiah
      price: 0, // GRATIS — tak menambah subtotal
      isPromoItem: true,
      promotionId: promo.id,
    })
  }
  return { items, promos, warnings }
}
