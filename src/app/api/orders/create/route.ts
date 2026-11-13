// src/app/api/orders/create/route.ts
// API menulis pesanan baru ke Supabase (orders + order_items + kurangi stok, atomik via RPC).
// Dipanggil POST dari halaman checkout ecommerce saat "Bayar Sekarang".
//
// Perlindungan: rate limit per-IP (lihat @/lib/rate-limit) untuk mencegah order spam dari bot.
// Batas dipilih longgar untuk manusia (checkout normal = 1 submit; retry setelah error stok masih muat).

import { NextResponse } from 'next/server'
import { RATE_LIMITS, enforceRateLimit, getClientIp } from '@/lib/rate-limit'
import { revalidatePath, revalidateTag } from 'next/cache'
import {
  saveOrder,
  OrderStockError,
  PromoQuotaError,
  attachAnalyticsIdentifiers,
  attachDeliveryEstimate,
} from '@/lib/mock-db/orders'
import { readProductsByIds } from '@/lib/mock-db/products'
import { readPromotions } from '@/lib/mock-db/promotions'
import { parseExpectedPromoIds, planPromoQuota, promoQuotaMessage } from '@/lib/promo-quota'
import { getComboById } from '@/lib/mock-db/combos'
import { allocateComboPrices, computeOrderPromos } from '@/lib/promo-cart'
import { comboMultiplier } from '@/lib/cart-lines'
import { XENDIT_MIN_AMOUNT } from '@/lib/payment-limits'
import { parseMetaCookie } from '@/lib/meta-cookies'
import { getVariantsByIds } from '@/lib/mock-db/variants'
import { getMinOrderAmount, getMaxDiscountPercent } from '@/lib/mock-db/settings'
import {
  getEffectiveStock,
  getQuoteOriginId,
  mergeRequirements,
  resolveWarehouseForOrder,
  type StockRequirement,
} from '@/lib/warehouse'
import { getWarehouseById } from '@/lib/mock-db/warehouses'
import { expandRequirementsWithPaket } from '@/lib/mock-db/paket'
import { MENGANTAR_ORIGIN_ID_REGEX } from '@/lib/warehouse-validation'
import {
  dropUnshippableGifts,
  getCachedShippingOptions,
  resolveShippingOptions,
  shippingOptionsKey,
  type WarehouseShippingOption,
} from '@/lib/warehouse-shipping'
import { shippingWeightKg } from '@/lib/shipping-weight'
import {
  assessShippingQuotes,
  fallbackWarehouseDecision,
  matchChosenQuote,
  otherWarehouseQuotes,
  replacementPriceDecision,
  replacementQuoteCandidates,
  warehouseHasEnoughStock,
} from '@/lib/order-fulfillment'
import type { Warehouse } from '@/types/warehouse'
import { formatRupiah } from '@/lib/format'
import {
  detectPriceChange,
  priceChangedMessage,
  type PriceChangedItem,
  type PriceCheckLine,
} from '@/lib/price-change'
import { validateBuyerContact } from '@/lib/buyer-contact-validation'
import { orderPayloadLimitError } from '@/lib/order-payload-limits'
import { EMAIL_DOMAIN_NOT_FOUND_MESSAGE } from '@/lib/email'
import { checkEmailDomain } from '@/lib/email-domain'
import { isPromotionExpired } from '@/types/promotion'
import { courierDisplayName } from '@/lib/mengantar-estimate'
import { bisaDibeliSatuan } from '@/lib/khusus-paket'
import { claimOrderKey, orderKeyContext, replayIfKnown } from '@/lib/order-create-idempotency'
import {
  completeOrderIdempotencyKey,
  releaseOrderIdempotencyKey,
} from '@/lib/mock-db/order-idempotency'
import type {
  CreateOrderInput,
  OrderItem,
  OrderLogistics,
  OrderShippingAddress,
} from '@/types/order'

// createAdminClient (Supabase) butuh runtime Node.js, bukan Edge
export const runtime = 'nodejs'
// Cek ongkir ke Mengantar bisa makan 2 × 8 detik (timeout + satu coba ulang, lib/warehouse-shipping).
// Tanpa ini fungsi Vercel dimatikan di batas bawaan 10 detik sebelum sempat menjawab.
export const maxDuration = 30

const LOG = '[orders-create]'

// Item keranjang seperti yang DIKIRIM klien. `comboId` hanya ada di payload masuk, tidak di
// OrderItem yang disimpan — order_items tak punya kolomnya, dan harga hasil alokasi combo sudah
// tersimpan di kolom price tiap baris.
type IncomingItem = OrderItem & { comboId?: string }

// Membaca comboId sebuah item dengan aman (payload klien tak bisa dipercaya bentuknya).
function comboIdOf(item: OrderItem): string | undefined {
  const raw = (item as IncomingItem).comboId
  return typeof raw === 'string' && raw.length > 0 ? raw : undefined
}

// Bagian alamat yang tak diperiksa isValidPayload (provinsi, kota, …). Nilai bukan-string dijadikan
// kosong alih-alih diteruskan apa adanya ke RPC, dan panjangnya dibatasi supaya satu permintaan tak
// bisa menyimpan teks raksasa ke kolom yang ikut tampil di OMS dan label kurir.
const ALAMAT_MAX = 200
function teksAlamat(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, ALAMAT_MAX) : ''
}

// `logistics` dari klien hanya nilai awal nama ekspedisi & jenis layanan (ditulis ulang oleh booking
// kurir setelah bayar). Diterima hanya bila kedua field berupa string; selain itu diabaikan, dan
// kolomnya kosong seperti pesanan yang dibuat tanpa field ini.
const LOGISTIK_MAX = 60
function logistikDariBody(raw: unknown): OrderLogistics | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { courier, service } = raw as Record<string, unknown>
  if (typeof courier !== 'string' || typeof service !== 'string') return undefined
  const c = courier.trim().slice(0, LOGISTIK_MAX)
  const s = service.trim().slice(0, LOGISTIK_MAX)
  return c && s ? { courier: c, service: s } : undefined
}

// Validasi payload di server (jangan percaya input client mentah-mentah)
function isValidPayload(body: unknown): body is CreateOrderInput {
  if (typeof body !== 'object' || body === null) return false
  const b = body as Record<string, unknown>

  const addr = b.address as Partial<OrderShippingAddress> | undefined
  const addressOk =
    typeof addr === 'object' &&
    addr !== null &&
    typeof addr.shippingAddress === 'string' &&
    typeof addr.destinationId === 'string' &&
    addr.destinationId.length > 0

  const itemsOk =
    Array.isArray(b.items) &&
    b.items.length > 0 &&
    b.items.every((item) => {
      const it = item as OrderItem
      return (
        typeof it.productId === 'string' &&
        typeof it.quantity === 'number' &&
        it.quantity >= 1 &&
        typeof it.price === 'number' &&
        (it.variantId === undefined || it.variantId === null || typeof it.variantId === 'string') &&
        // comboId opsional. Nilainya TIDAK dipercaya sebagai harga — ia hanya petunjuk paket mana
        // yang harus dicari ke DB (lihat blok "Harga paket/combo" di bawah).
        ((item as IncomingItem).comboId === undefined ||
          typeof (item as IncomingItem).comboId === 'string')
      )
    })

  return (
    typeof b.customerName === 'string' &&
    b.customerName.trim().length > 0 &&
    (b.customerEmail === undefined || typeof b.customerEmail === 'string') &&
    (b.customerPhone === undefined || typeof b.customerPhone === 'string') &&
    typeof b.totalAmount === 'number' &&
    b.totalAmount >= 0 &&
    itemsOk &&
    addressOk
  )
}

// Memverifikasi satu gudang: ada, aktif, dan stoknya CUKUP untuk seluruh kebutuhan pesanan.
// null bila tidak lolos — pemanggil lanjut ke kandidat berikutnya.
//
// Ini guard race condition: buyer bisa melihat ongkir gudang A, mengisi form beberapa menit,
// lalu stok A habis lebih dulu oleh pembeli lain. Pengecekan memakai data FRESH (getEffectiveStock
// membaca tabel stok per gudang langsung, bukan cache storefront).
async function pickVerifiedWarehouse(
  warehouseId: string | undefined,
  requirements: StockRequirement[],
): Promise<Warehouse | null> {
  if (!warehouseId) return null
  const warehouse = await getWarehouseById(warehouseId)
  if (!warehouse || !warehouse.isActive) return null

  // Kebutuhan produk/varian yang sama DIJUMLAHKAN dulu. Satu produk kini sah muncul di beberapa
  // baris (A di dalam paket + A satuan); diperiksa per baris, stok 2 tampak cukup untuk dua baris
  // yang masing-masing butuh 2 padahal totalnya 4. Perbandingan ongkir (warehouse-shipping) sudah
  // lama menjumlahkan — pemeriksaan ulang di sini ikut aturan yang sama.
  //
  // Produk paket (bundle) diganti komponennya lebih dulu: RPC memotong stok KOMPONEN, dan stok
  // baris milik paket sendiri tak pernah ada.
  const needs = mergeRequirements(await expandRequirementsWithPaket(requirements))

  // Stok tiap kebutuhan diperiksa BERSAMAAN, bukan bergiliran. Dulu satu putaran `for await`:
  // keranjang 5 item = 5 perjalanan berurutan ke database, dan fungsi ini sendiri bisa dipanggil
  // beberapa kali (gudang yang diminta, lalu kandidat lain). Semuanya pembacaan murni tanpa efek
  // samping, jadi menjalankannya serempak tak mengubah hasil — hanya menghilangkan antreannya.
  //
  // Konsekuensi yang disengaja: tak ada lagi keluar lebih awal saat kebutuhan pertama sudah gagal.
  // Menjalankan sisa pembacaan yang hasilnya tak terpakai jauh lebih murah daripada menunggu
  // giliran satu per satu.
  const stocks = await Promise.all(
    needs.map((need) =>
      getEffectiveStock(need.productId, { variantId: need.variantId, warehouseId }),
    ),
  )
  // Tanpa baris stok gudang = stok 0 (audit U6) — gudangnya tak dipilih, sehingga RPC tak pernah
  // sampai ke jalur cadangan kolom stok lama. Alasannya di warehouseHasEnoughStock.
  return warehouseHasEnoughStock(stocks, needs) ? warehouse : null
}

// Kandidat pertama yang aktif & stoknya cukup, BESERTA tarifnya. `candidates` sudah diurutkan &
// disaring aturan murni replacementQuoteCandidates (lib/order-fulfillment.ts) — termurah dulu, jadi
// yang pertama lolos pasti yang termurah.
async function pickQuotedWarehouseWithStock(
  candidates: WarehouseShippingOption[],
  requirements: StockRequirement[],
): Promise<{ warehouse: Warehouse; price: number } | null> {
  for (const option of candidates) {
    const warehouse = await pickVerifiedWarehouse(option.warehouseId, requirements)
    if (warehouse) return { warehouse, price: Math.round(option.price) }
  }
  return null
}

// 409 PROMO_QUOTA_EXHAUSTED: kuota promo yang diharapkan pembeli habis. Checkout memuat ulang promo
// (yang kuotanya habis tak lagi ditawarkan) dan menampilkan pesan menetap di atas ringkasan.
function promoQuotaResponse(names: string[]) {
  console.warn(`${LOG} kuota promo habis: ${names.join(', ')}`)
  return NextResponse.json(
    { error: promoQuotaMessage(names), code: 'PROMO_QUOTA_EXHAUSTED', promoNames: names },
    { status: 409 },
  )
}

// 409 SHIPPING_CHANGED: gudang pilihan pembeli tak bisa lagi memenuhi pesanan, dan ongkir dari
// gudang penggantinya belum ia setujui. Checkout memuat ulang ongkir dan menampilkan pesan menetap.
//
// Pesannya sengaja TIDAK menyebut nama gudang — pembeli tak pernah memilih gudang, ia memilih
// kurir & harga. `newShippingCost` hanya perkiraan server; angka yang ditampilkan ke pembeli tetap
// hasil muat ulang opsi ongkir di checkout.
function shippingChangedResponse(previousShippingCost: number, newShippingCost?: number) {
  console.warn(
    `${LOG} ongkir berubah karena stok gudang pilihan habis: ` +
      `Rp${previousShippingCost} → ${newShippingCost !== undefined ? `Rp${newShippingCost}` : '(belum dikutip)'}`,
  )
  return NextResponse.json(
    {
      error:
        'Stok dari lokasi pengiriman terdekat baru saja habis, sehingga ongkos kirim berubah. ' +
        'Periksa kembali ongkos kirim dan total pembayaran, lalu coba lagi.',
      code: 'SHIPPING_CHANGED',
      previousShippingCost,
      ...(newShippingCost !== undefined ? { newShippingCost } : {}),
    },
    { status: 409 },
  )
}

// 409 PRICE_CHANGED: harga satuan atau total yang dihitung server berbeda dari yang dilihat pembeli
// (mis. admin mengubah harga selagi halaman produk/checkout terbuka). Server tetap otoritatif — ia
// tak menagih angka lama — tapi juga tak menagih angka baru diam-diam: checkout memuat ulang harga,
// menampilkan "lama → baru" dan total barunya, lalu pembeli menekan bayar lagi. Dasar
// perbandingannya di lib/price-change.ts.
function priceChangedResponse(items: PriceChangedItem[], clientTotal: number, newTotal: number) {
  const rincian =
    items.length > 0
      ? items
          .map(
            (it) =>
              `${it.productId}${it.variantId ? `/${it.variantId}` : ''}: Rp${it.oldPrice} → Rp${it.newPrice}`,
          )
          .join(', ')
      : 'harga satuan sama — selisih dari promo/diskon'
  console.warn(
    `${LOG} harga berubah sejak halaman dibuka: total client=Rp${Math.round(clientTotal)} → ` +
      `server=Rp${newTotal} [${rincian}]`,
  )
  return NextResponse.json(
    { error: priceChangedMessage(items.length > 0), code: 'PRICE_CHANGED', items, newTotal },
    { status: 409 },
  )
}

// Menyimpan pesanan baru dari checkout
export async function POST(request: Request) {
  // Rate limit per-IP: cegah bot membanjiri pembuatan order (dicek sebelum pekerjaan DB apa pun)
  const limited = enforceRateLimit(
    `orders-create:ip:${getClientIp(request)}`,
    RATE_LIMITS.ORDER_CREATE_IP,
  )
  if (limited) return limited

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  if (!isValidPayload(body)) {
    return NextResponse.json(
      { error: 'Data pesanan tidak lengkap atau tipe data salah.' },
      { status: 422 },
    )
  }
  // Batas angka & panjang (audit U8) — jumlah pecahan/raksasa dan teks raksasa ditolak di sini
  // dengan pesan jelas, bukan 500 dari fungsi database.
  const melewatiBatas = orderPayloadLimitError(body)
  if (melewatiBatas) {
    return NextResponse.json({ error: melewatiBatas, code: 'PAYLOAD_LIMIT' }, { status: 422 })
  }

  // === Kunci idempotensi (audit U3) ===
  //
  // Respons yang hilang di jalan (sinyal putus, gateway timeout) padahal pesanannya sudah tersimpan
  // dulu berakhir dengan pesanan KEDUA saat pembeli menekan bayar lagi. Checkout kini mengirim kunci
  // acak per isi pesanan; permintaan ulang dengan kunci & isi yang sama dijawab invoice yang sama.
  // Diperiksa SEBELUM pekerjaan mahal (cek ongkir Mengantar, baca stok) supaya ulangan tak
  // mengulang semuanya. Klien lama tanpa kunci → perilaku lama.
  const kunci = orderKeyContext(body as unknown as Record<string, unknown>)
  if ('response' in kunci) return kunci.response
  const orderKey = kunci.context
  const replay = await replayIfKnown(orderKey)
  if (replay) return replay

  // === Identitas pembeli divalidasi BENTUKNYA di server (menutup SEC-022) ===
  //
  // isValidPayload hanya memastikan kedua field ini bertipe string. Client memang memblokir format
  // yang salah, tetapi endpoint ini publik dan bisa dipanggil langsung dengan string apa pun.
  //
  // Kenapa ini bukan sekadar kebersihan data: no_telepon dan email adalah SATU-SATUNYA pegangan
  // pembeli tamu atas pesanannya. Kelima endpoint by-phone/by-email menuntut format yang sah
  // sebelum mencari, jadi pesanan yang tersimpan dengan nilai malformed tidak akan pernah bisa
  // dilacak, dibatalkan, maupun diulas oleh pemiliknya sendiri. Itu bug diam yang baru ketahuan
  // saat pelanggan mengeluh, dan pada saat itu pesanannya sudah telanjur memotong stok.
  //
  // Sejak audit U9 (13 Nov 2026) keduanya WAJIB, bukan lagi opsional: form sudah mewajibkannya sejak
  // 31 Agt, tapi permintaan langsung ke endpoint ini masih bisa membuat pesanan tanpa email — pesanan
  // yang tak pernah bisa ditemukan pemiliknya di /pesanan-saya. Aturannya di
  // lib/buyer-contact-validation.ts. 422 dipilih agar seragam dengan penolakan payload di atas.
  const kontakSalah = validateBuyerContact(body.customerPhone, body.customerEmail)
  if (kontakSalah) {
    return NextResponse.json(kontakSalah, { status: 422 })
  }
  const emailInput = (body.customerEmail ?? '').trim()
  // Domain yang PASTI tak bisa menerima email ditolak sebelum pesanan memotong stok: tagihan
  // Xendit akan terkirim ke kotak surat yang tak ada, dan pembelinya tak bisa menemukan
  // pesanannya lagi (lacak/batalkan/ulasan mencari berdasarkan email). DNS ragu-ragu atau lambat
  // = diloloskan — lihat prinsipnya di lib/email-domain.ts. Kode khusus supaya checkout bisa
  // memfokuskan field email, bukan sekadar menampilkan toast.
  if ((await checkEmailDomain(emailInput)) === 'no-mail') {
    return NextResponse.json(
      { error: EMAIL_DOMAIN_NOT_FOUND_MESSAGE, code: 'EMAIL_DOMAIN_NOT_FOUND' },
      { status: 422 },
    )
  }

  // === Diskon: TIDAK PERNAH diterima dari client (menutup SEC-013) ===
  //
  // Berkas ini dulu menerima `discount` mentah dari body dan hanya melakukan clamp
  // Math.min(Math.round(discount), subtotal) — tanpa sekali pun menyentuh tabel promotions untuk
  // memastikan promonya is_active, belum melewati end_at, sudah melewati start_at, subtotal
  // mencapai min_purchase, atau nilai yang diklaim benar-benar sama dengan discount_value yang
  // tersimpan. UI checkout memang tak pernah mengirim field ini, jadi lewat browser normal ia tak
  // ter-eksploitasi; tetapi endpoint ini publik, dan satu permintaan curl berisi
  // `discount: <subtotal>` sudah cukup untuk membayar nyaris nol tanpa promo apa pun tercapai.
  //
  // Sikap yang diambil: nilai nominal dari client DITOLAK, bukan diperbaiki diam-diam. Diam-diam
  // menolnya membuat pemanggil mengira diskonnya masuk; menolak terang-terangan memberi tahu
  // pemanggil bahwa angka uang bukan miliknya untuk ditentukan. Sikapnya sama dengan `shippingCost`
  // dan harga item di bawah: setiap angka berdampak-uang berasal dari server.
  //
  // DITARUH DI SINI, bukan di dekat perhitungan totalnya, dengan sengaja: di bawah sana ia berada
  // SESUDAH verifikasi ongkir, yang memanggil API Mengantar (allEstimatePublic — gratis, tapi
  // lambat sampai 2 × 8 dtk dan dibatasi laju). Permintaan yang sudah pasti ditolak tak perlu
  // menunggu panggilan itu lebih dulu — dan sebagai efeknya, penolakan ini bisa diuji tanpa
  // memanggil Mengantar sama sekali.
  //
  // Kenapa tidak sekalian menghitung diskonnya dari tabel promotions: promo bertipe
  // discount_nominal / discount_percent memang BELUM di-wire ke pesanan sama sekali (lihat
  // computePromoRewards di @/lib/promo-cart yang saat ini hanya dipakai untuk TAMPILAN keranjang).
  // Menyalakannya sebagai efek samping penutupan temuan keamanan berarti mengubah jumlah yang
  // benar-benar ditagih ke pembeli — keputusan bisnis, bukan perbaikan keamanan. Yang wajib
  // sekarang adalah menutup jalur kepercayaannya; perhitungan otoritatifnya menyusul bersama
  // wiring promonya, dan tempatnya adalah di dekat perhitungan total di bawah.
  const claimedDiscount = (body as { discount?: unknown }).discount
  if (typeof claimedDiscount === 'number' && claimedDiscount > 0) {
    console.warn(
      `${LOG} Permintaan menyertakan discount=${claimedDiscount} — ditolak (SEC-013): nilai diskon ` +
        `hanya boleh ditentukan server dari tabel promotions.`,
    )
    return NextResponse.json(
      { error: 'Diskon tidak dapat ditentukan dari sisi klien.', code: 'DISCOUNT_NOT_ACCEPTED' },
      { status: 422 },
    )
  }

  // === Bentuk destination_id diperiksa SEBELUM menyentuh apa pun ===
  //
  // `isValidPayload` hanya memastikan field ini string tak kosong, jadi teks sembarang lolos dan
  // baru ketahuan jauh di bawah — itu pun HANYA bila Mengantar sempat menjawab. Penjaga
  // DESTINATION_UNSERVICEABLE bergantung pada `warehousesResponded > 0`; saat panggilan cek ongkir
  // habis waktu (2 × 8 dtk/origin, lib/warehouse-shipping) kita tak bisa membedakan "tujuan ngawur" dari "Mengantar sedang
  // down", lalu memilih meneruskan supaya checkout tak mati total. Akibatnya nyata dan sudah
  // terjadi: pesanan INV-20260827-PR6TP0T6 tersimpan dengan destination_id
  // "invalid-destination-xyz" dan stok terpotong 67 unit.
  //
  // Pemeriksaan bentuk menutup lubang itu tanpa bergantung pada jaringan sama sekali. Id Mengantar
  // selalu ObjectId 24 hex — pola yang sama dengan origin id gudang, karena keduanya memang jenis
  // id yang sama di sisi mereka.
  //
  // Yang TIDAK ditangkap di sini: id berbentuk benar tapi tak ada di indeks Mengantar. Itu tetap
  // urusan penjaga DESTINATION_UNSERVICEABLE di bawah.
  if (!MENGANTAR_ORIGIN_ID_REGEX.test(body.address.destinationId)) {
    console.warn(
      `${LOG} destination_id ditolak (bentuk tak sah): ${JSON.stringify(body.address.destinationId).slice(0, 80)}`,
    )
    return NextResponse.json(
      {
        error: 'Alamat pengiriman tidak valid. Silakan pilih ulang alamat dari hasil pencarian.',
        code: 'DESTINATION_INVALID',
      },
      { status: 422 },
    )
  }

  // === K-3: harga OTORITATIF dari server (jangan percaya harga/total dari client) ===
  // Ambil ulang harga tiap produk dari DB (promo_price), hitung subtotal & total di server.
  // Harga & totalAmount yang dikirim client TIDAK PERNAH ditagihkan → cegah manipulasi (mis. bayar
  // Rp1). Keduanya hanya dibandingkan: bila berbeda dari hitungan server, pesanan ditolak 409
  // PRICE_CHANGED supaya pembeli melihat angka barunya dulu (lib/price-change.ts).
  // warehouseId datang dari hasil perbandingan ongkir di checkout dan diverifikasi ulang di
  // server (lihat pickVerifiedWarehouse), tidak dipercaya mentah.
  // Field `weight` masih diterima demi kompatibilitas klien lama, tapi SENGAJA DIABAIKAN — berat
  // kirim dihitung ulang dari berat produk di DB (lihat serverWeight di bawah).
  const extra = body as CreateOrderInput & {
    shippingCost?: unknown
    discount?: unknown
    warehouseId?: unknown
    // Kode kurir pilihan pembeli ('JT', 'spx'). Ikut dicocokkan dengan tarif sah — lihat `chosen`.
    courierId?: unknown
    weight?: unknown
    gaClientId?: unknown
    gaSessionId?: unknown
    metaFbp?: unknown
    metaFbc?: unknown
    // Promo yang ditampilkan checkout ke pembeli (lihat lib/promo-quota.ts)
    expectedPromoIds?: unknown
  }

  // Penanda GA4 titipan checkout. Dipakai HANYA untuk pelaporan (lihat analytics-server.ts) —
  // tak pernah menyentuh harga, stok, atau status pesanan, jadi field publik ini tak menambah
  // permukaan serang yang berarti.
  //
  // Tetap disaring bentuknya, persis seperti yang ditulis GA4: client_id = dua angka dipisah
  // titik, session_id = satu angka (stempel waktu unix). Nilai lain dibuang diam-diam. Tanpa
  // penyaringan ini kedua kolom jadi tempat menitipkan teks sembarang dari internet, dan isinya
  // kelak ikut terkirim ke Google atas nama toko ini.
  const gaClientId =
    typeof extra.gaClientId === 'string' && /^\d+\.\d+$/.test(extra.gaClientId)
      ? extra.gaClientId
      : undefined
  const gaSessionId =
    typeof extra.gaSessionId === 'string' && /^\d{1,20}$/.test(extra.gaSessionId)
      ? extra.gaSessionId
      : undefined
  // Penanda Meta Pixel, alasan penyaringan yang sama: isinya kelak terkirim ke Meta atas nama
  // toko ini. Aturan bentuknya SATU — parseMetaCookie — dipakai klien dan server.
  const metaFbp = typeof extra.metaFbp === 'string' ? parseMetaCookie(extra.metaFbp) : undefined
  const metaFbc = typeof extra.metaFbc === 'string' ? parseMetaCookie(extra.metaFbc) : undefined
  // Varian yang dipilih (fresh, bukan cache) — untuk harga & validasi otoritatif produk bervarian.
  const variantIds = body.items
    .map((it) => (it as OrderItem).variantId)
    .filter((v): v is string => typeof v === 'string' && v.length > 0)

  const claimedComboIds = [...new Set(body.items.map(comboIdOf).filter((v) => v !== undefined))]

  // === SATU GELOMBANG PEMBACAAN, bukan enam giliran ===
  //
  // Keenam pembacaan di bawah hanya bergantung pada `body` — tak satu pun menunggu hasil yang lain.
  // Dulu dipanggil berurutan di sepanjang berkas ini, jadi ongkosnya dijumlahkan: pada fungsi yang
  // berjarak dari database, sepuluh giliran berurutan ≈ dua detik hanya untuk perjalanan pulang
  // pergi, sebelum satu baris pun ditulis (diukur 2026-09-21; lihat catatan region di CLAUDE.md).
  //
  // ⚠️ Yang berubah hanya KAPAN data diambil. URUTAN PEMERIKSAAN di bawah tidak boleh bergeser:
  // minimal belanja tetap diperiksa sebelum ongkir, paket sebelum harga, dan seterusnya. Menarik
  // pembacaan ke depan aman karena semuanya BACA; memindahkan pemeriksaannya tidak.
  const [products, variantMap, claimedCombos, minOrderAmount, promotions, maxDiscountPercent] =
    await Promise.all([
      // Hanya produk yang ada di keranjang — bukan seluruh tabel. Produk hadiah promo (yang
      // mungkin tak ada di keranjang) diambil menyusul, lihat blok di bawah.
      readProductsByIds(body.items.map((it) => it.productId)),
      getVariantsByIds(variantIds),
      Promise.all(claimedComboIds.map((id) => getComboById(id))),
      getMinOrderAmount(),
      readPromotions(),
      getMaxDiscountPercent(),
    ])

  const byId = new Map(products.map((p) => [p.id, p]))

  // Produk HADIAH promo belum tentu ada di keranjang, jadi belum tentu ikut terambil di atas.
  // Diambil menyusul dalam SATU pembacaan tambahan, dan hanya bila memang ada promo hadiah yang
  // produknya belum dikenal — bukan dengan menarik seluruh katalog seperti sebelumnya.
  const freeProductIds = promotions
    .filter((p) => p.type === 'free_product' && p.isActive && p.freeProductId)
    .map((p) => p.freeProductId as string)
    .filter((id) => !byId.has(id))
  if (freeProductIds.length > 0) {
    for (const prod of await readProductsByIds(freeProductIds)) byId.set(prod.id, prod)
  }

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
  const comboRejected = (nama: string) =>
    NextResponse.json(
      {
        error: `Paket ${nama} sudah berubah atau tidak lengkap. Muat ulang keranjang lalu coba lagi.`,
        code: 'COMBO_INVALID',
      },
      { status: 422 },
    )

  for (const [index, comboId] of claimedComboIds.entries()) {
    // Sudah diambil bersama pembacaan lain di atas; urutannya sama dengan claimedComboIds.
    const combo = claimedCombos[index]
    if (!combo || !combo.isActive) return comboRejected('yang dipilih') // dihapus/dinonaktifkan

    const lines = body.items.filter((it) => comboIdOf(it) === comboId)

    // Isi paket harus berupa KELIPATAN SERAGAM dari definisinya di DB: paket 1-1-1 boleh 3-3-3
    // (tiga paket) tapi tidak 3-3-2; setiap anggota tepat satu baris, tanpa varian, tanpa produk
    // asing. Aturannya satu fungsi yang juga dipakai keranjang (lib/cart-lines.ts) — keranjang
    // tak bisa lagi menyatakan sah sesuatu yang ditolak di sini.
    //
    // Sebelumnya hanya N = 1 yang diterima, dan pemeriksaannya bolong: paket A-B yang dikirim
    // sebagai [A, A] lolos karena jumlah barisnya kebetulan sama dan setiap A cocok.
    if (comboMultiplier(combo.items, lines) === null) return comboRejected(combo.name)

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
  for (const it of body.items) {
    const prod = byId.get(it.productId)
    // Produk wajib ada, tidak diarsipkan, dan bukan khusus isi paket (tak dijual satuan); harga
    // diambil dari DB, bukan dari payload. RPC create_order_with_items menolak hal yang sama.
    if (!prod || !bisaDibeliSatuan(prod)) {
      return NextResponse.json(
        { error: 'Salah satu produk tidak tersedia. Muat ulang keranjang lalu coba lagi.' },
        { status: 422 },
      )
    }

    // === Minimum pembelian per produk (otoritatif dari DB, bukan dari payload) ===
    // Berlaku PER BARIS keranjang (produk+varian) — konsisten dengan tombol +/− di keranjang.
    const minQty = prod.minOrderQty ?? 1
    if (minQty > 1 && it.quantity < minQty) {
      return NextResponse.json(
        {
          error: `Minimal pembelian ${prod.name} adalah ${minQty} pcs.`,
          code: 'MIN_ORDER_QTY',
          productId: it.productId,
          minOrderQty: minQty,
        },
        { status: 422 },
      )
    }

    // Baris berpaket dihargai dengan alokasi paket. Paket yang TIDAK lolos verifikasi tak pernah
    // sampai ke sini — permintaannya sudah ditolak 422 COMBO_INVALID di atas (dulu jatuh ke harga
    // satuan; sikap itu dicabut karena pembeli ditagih lebih tanpa diberi tahu). Baris tanpa
    // comboId melanjutkan ke harga varian / harga satuan di bawah.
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
      const variant = variantMap.get(it.variantId)
      // Varian wajib ada & benar-benar milik produk ini → cegah manipulasi (harga/varian palsu).
      if (!variant || variant.productId !== it.productId) {
        return NextResponse.json(
          { error: 'Varian produk tidak valid. Muat ulang halaman lalu coba lagi.' },
          { status: 422 },
        )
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

  // Pasangan harga satuan klien ↔ server PER BARIS, untuk deteksi PRICE_CHANGED di bawah. Diambil
  // di sini karena saat ini `pricedItems` masih tepat satu baris per `body.items` dengan urutan sama
  // (hadiah promo baru disisipkan sesudahnya, dan tak pernah dibandingkan).
  const priceCheckLines: PriceCheckLine[] = body.items.map((it, index) => ({
    productId: it.productId,
    ...(it.variantId ? { variantId: it.variantId } : {}),
    ...(comboIdOf(it) ? { comboId: comboIdOf(it) } : {}),
    name: pricedItems[index].name,
    clientPrice: it.price,
    serverPrice: pricedItems[index].price,
  }))

  // === Minimum TOTAL belanja (store_settings.min_order_amount) — OTORITATIF di server ===
  // Dibandingkan dengan `subtotal` hasil hitung server (harga dari DB), BUKAN angka dari client.
  // Dasar perbandingan = subtotal BARANG saja, bukan subtotal+ongkir, karena itulah angka yang
  // dilihat pembeli di keranjang sebelum memilih alamat/kurir — pesan "kurang Rp X lagi" jadi
  // konsisten antara keranjang, checkout, dan penolakan di server ini.
  // Dicek SEBELUM pembuatan invoice payment gateway agar tak membuang API call untuk transaksi
  // yang pasti ditolak (batas minimum Xendit ±Rp10.000).
  if (subtotal < minOrderAmount) {
    return NextResponse.json(
      {
        error: `Minimal belanja ${formatRupiah(minOrderAmount)}. Tambah ${formatRupiah(minOrderAmount - subtotal)} lagi untuk checkout.`,
        code: 'MIN_ORDER_AMOUNT',
        minOrderAmount,
        subtotal,
      },
      { status: 422 },
    )
  }

  // === Produk gratis promo (type='free_product') — OTORITATIF di server ===
  // Client TIDAK dipercaya soal produk gratis. Server evaluasi ulang promo aktif berdasar `subtotal`
  // hasil hitung sendiri (harga DB). Hanya promo yang benar-benar memenuhi syarat yang menambahkan
  // produk gratis → cegah manipulasi dapat barang gratis tanpa memenuhi min_purchase.
  // subtotal dihitung SEBELUM blok ini (item gratis harga 0 → tak mengubah subtotal).
  const nowMs = Date.now()

  // === Kuota promo (migration 20260928120000) ===
  // Promo yang kuotanya penuh tak diterapkan. Bila pembeli masih MENGIRA promo itu berlaku (ia
  // melihatnya di checkout), pesanan ditolak dengan pesan jujur alih-alih ditagih lebih mahal
  // diam-diam; checkout memuat ulang promo lalu pembeli menyetujui total barunya.
  const quotaPlan = planPromoQuota(
    promotions,
    subtotal,
    nowMs,
    parseExpectedPromoIds(extra.expectedPromoIds),
  )
  if (quotaPlan.exhaustedExpected.length > 0) {
    return promoQuotaResponse(quotaPlan.exhaustedExpected.map((p) => p.name))
  }
  const availablePromotions = quotaPlan.available
  const addedFreeIds = new Set<string>()
  // Peringatan yang ikut dikirim ke pembeli bersama respons sukses (bukan error — pesanannya tetap
  // dibuat). Lihat blok hadiah tak tersedia di bawah.
  const freeProductWarnings: { code: string; promotionId: string; productName: string }[] = []
  // Promo hadiah yang benar-benar diberikan, untuk orders.promo_terpakai. `value` = harga jual
  // hadiah SAAT pesanan dibuat — biaya promo bagi toko. Dulu hadiah tak tercatat di sana sama sekali
  // (hanya order_items.promotion_id, harga 0), sehingga laporan biaya promo hadiah selalu kosong.
  const freeProductPromos: { id: string; name: string; type: string; value: number }[] = []
  for (const promo of availablePromotions) {
    if (promo.type !== 'free_product' || !promo.isActive || !promo.freeProductId) continue
    if (isPromotionExpired(promo.endAt, nowMs)) continue // sudah kedaluwarsa
    if (promo.startAt && new Date(promo.startAt).getTime() > nowMs) continue // belum mulai
    if (subtotal < promo.minPurchase) continue // syarat belanja belum terpenuhi
    if (addedFreeIds.has(promo.freeProductId)) continue // hindari duplikat produk gratis
    const prod = byId.get(promo.freeProductId)
    // Hadiah tak tersedia. Dulu dilewati DIAM-DIAM: pembeli sudah memenuhi syarat, sudah melihat
    // janji hadiah di keranjang, lalu tak menerimanya tanpa satu pun pesan. Kini dicatat sebagai
    // peringatan yang ikut dikirim di respons dan ditampilkan di halaman sukses.
    //
    // Checkout SENGAJA tidak diblokir: menggagalkan pembelian gara-gara bonus yang kebetulan habis
    // jauh lebih merugikan pembeli daripada memberitahunya dengan jujur.
    if (!prod || !bisaDibeliSatuan(prod) || prod.stock <= 0) {
      freeProductWarnings.push({
        code: 'FREE_PRODUCT_UNAVAILABLE',
        promotionId: promo.id,
        productName: prod?.name ?? promo.freeProductName ?? 'Produk hadiah',
      })
      continue
    }
    addedFreeIds.add(promo.freeProductId)
    freeProductPromos.push({ id: promo.id, name: promo.name, type: promo.type, value: prod.promoPrice })
    pricedItems.push({
      productId: promo.freeProductId,
      name: prod.name,
      quantity: 1, // aturan promo: 1 produk hadiah
      price: 0, // GRATIS — tak menambah subtotal
      isPromoItem: true,
      promotionId: promo.id,
    })
  }

  // === Hadiah yang tak bisa ikut dikirim dari satu gudang bersama barang pesanan ===
  //
  // Aturan yang SAMA dengan /api/mengantar/shipping/options (dropUnshippableGifts): bila tak ada
  // gudang yang punya barang pesanan sekaligus hadiahnya, hadiah itu dilewati — bukan pesanannya
  // yang gagal "stok tidak mencukupi". Checkout sudah memberi tahu pembeli dan meminta ongkir
  // tanpa hadiah itu, jadi kebutuhan stok & berat di bawah tetap cocok dengan tarif pilihannya.
  const giftPlan = await dropUnshippableGifts(
    pricedItems.map((it) => ({
      productId: it.productId,
      quantity: it.quantity,
      ...(it.variantId ? { variantId: it.variantId } : {}),
      ...(it.isPromoItem ? { isGift: true } : {}),
    })),
  )
  for (const giftId of giftPlan.droppedGiftIds) {
    const idx = pricedItems.findIndex((it) => it.isPromoItem && it.productId === giftId)
    if (idx === -1) continue
    const [dropped] = pricedItems.splice(idx, 1)
    const promoIdx = freeProductPromos.findIndex((p) => p.id === dropped.promotionId)
    if (promoIdx !== -1) freeProductPromos.splice(promoIdx, 1)
    freeProductWarnings.push({
      code: 'FREE_PRODUCT_UNAVAILABLE',
      promotionId: dropped.promotionId ?? '',
      productName: dropped.name,
    })
    console.warn(`${LOG} hadiah ${giftId} dilewati: tak ada gudang yang punya barang pesanan + hadiahnya`)
  }

  // === Kebutuhan stok & berat kirim — DIHITUNG DI SINI, sebelum ongkir ===
  //
  // Dulu dua nilai ini dihitung setelah blok ongkir. Dipindah ke atas karena keduanya adalah bahan
  // KUNCI CACHE perbandingan ongkir, dan tanpa keduanya ongkir tak bisa diverifikasi.
  //
  // Berat diambil dari berat produk di DB, BUKAN dari `weight` yang dikirim client: berat palsu
  // yang kecil menghasilkan ongkir murah sementara kurir tetap menagih tarif berat sebenarnya.
  // Item hadiah promo ikut ditimbang — barangnya tetap dikirim fisik.
  const requirements = pricedItems.map((it) => ({
    productId: it.productId,
    variantId: it.variantId ?? undefined,
    quantity: it.quantity,
  }))

  const serverWeight = shippingWeightKg(
    pricedItems.map((it) => ({ quantity: it.quantity, berat: byId.get(it.productId)?.berat })),
  )

  // === Ongkir: DIVERIFIKASI ke tarif Mengantar, bukan diterima apa adanya ===
  //
  // Sebelumnya nilai ini diambil mentah dari body dan hanya di-clamp ≥ 0. Itu satu-satunya angka
  // berdampak-uang yang masih dipercaya dari client: `POST` dengan `shippingCost: 0` membuat
  // `jumlah_total` ikut nol-ongkir, dan karena tagihan Xendit dibaca dari kolom itu, pembeli
  // benar-benar membayar tanpa ongkir. Tarif kurirnya tetap ditagih ke toko.
  //
  // Cara verifikasi: cocokkan dengan daftar tarif yang server sendiri dapat dari Mengantar untuk
  // (tujuan + berat + isi keranjang) yang sama. Client hanya boleh memilih dari daftar itu.
  //
  // Cache dipakai bila ada; kalau tidak, dihitung ulang. Menghitung ulang aman: cek ongkir adalah
  // panggilan BACA yang gratis dan tanpa efek samping (CLAUDE.md → Panggilan API Berbayar).
  // Cache MISS itu hal biasa di Vercel — cache-nya in-memory per instance, dan permintaan cek
  // ongkir tadi bisa mendarat di instance yang berbeda. Jadi miss TIDAK boleh diperlakukan sebagai
  // kecurigaan.
  const clientShipping =
    typeof extra.shippingCost === 'number' && extra.shippingCost > 0
      ? Math.round(extra.shippingCost)
      : 0

  const optionsKey = shippingOptionsKey(body.address.destinationId, serverWeight, requirements)
  let quoted = getCachedShippingOptions(optionsKey)

  if (!quoted) {
    try {
      quoted = await resolveShippingOptions(requirements, body.address.destinationId, serverWeight)
    } catch (err) {
      console.error(`${LOG} gagal menghitung ulang ongkir untuk verifikasi:`, err)
      quoted = null
    }
  }

  // Aturan menerima/menolak daftar tarif ada di lib/order-fulfillment.ts (teruji unit).
  const penilaian = assessShippingQuotes(quoted)

  // ⚠️ "Tak ada tarif" punya DUA sebab yang sama sekali berbeda, dan keduanya tak boleh
  // diperlakukan sama:
  //
  //   (a) Mengantar tak menjawab   → `warehousesResponded === 0` (atau panggilannya melempar).
  //       Kita tak tahu apa-apa tentang tujuannya. Menolak = checkout mati total tiap kali
  //       Mengantar bermasalah.
  //   (b) Mengantar MENJAWAB, tapi nol kurir → tujuannya memang tak terlayani: `destination_id`
  //       ngawur/tak dikenal, atau seluruh kurir tersaring daftar putih. Ini BUKAN gangguan
  //       sementara — pesanan ke alamat itu tak akan pernah bisa dikirim.
  //
  // Dulu keduanya jatuh ke satu cabang "terima saja, catat di log". Akibatnya `destination_id`
  // karangan tetap menghasilkan baris `orders` berstatus Menunggu Pembayaran yang tak mungkin
  // dipenuhi — pesanan hantu yang baru ketahuan saat admin mencoba membooking kurir.
  if (penilaian.kind === 'UNSERVICEABLE') {
    // (b) Tujuan tak terlayani → TOLAK. Jangan buat pesanan yang mustahil dikirim.
    console.warn(
      `${LOG} tujuan tak terlayani: destination=${body.address.destinationId} ` +
        `weight=${serverWeight} gudangMenjawab=${quoted!.warehousesResponded}`,
    )
    return NextResponse.json(
      {
        error:
          'Alamat tujuan belum terjangkau kurir kami. Silakan pilih ulang alamat pengiriman.',
        code: 'DESTINATION_UNSERVICEABLE',
      },
      { status: 422 },
    )
  }

  if (penilaian.kind === 'UNVERIFIED') {
    // (a) Mengantar tak bisa dihubungi DAN cache kosong → tak ada dasar untuk membandingkan.
    //
    // DITOLAK. Sampai 2026-09-01 cabang ini justru MENERIMA nilai client dan hanya mencatatnya ke
    // log, dengan alasan menolak akan mematikan checkout tiap kali Mengantar bermasalah. Alasan itu
    // tak bertahan saat diperiksa ulang, dan inilah lubang terakhir temuan SEC-008:
    //
    //   1. Pembeli sah praktis TAK BISA sampai ke sini saat Mengantar mati. Tanpa tarif, bottom
    //      sheet tak punya kurir untuk dipilih, dan tombol bayar tetap terkunci — sudah terbukti
    //      lewat uji "bayar tanpa kurir terpilih → nol request /api/orders/create".
    //   2. Pembeli yang tarifnya baru saja tampil hampir pasti masih tertolong cache 10 menit, jadi
    //      ia tak jatuh ke cabang ini.
    //   3. Yang tersisa di cabang ini karena itu didominasi permintaan yang disusun langsung —
    //      dan menerima angka berdampak-uang dari sana persis kerentanan yang sedang ditutup.
    //      `shippingCost: 0` membuat tagihan Xendit ikut nol-ongkir sementara tarif kurir tetap
    //      ditagih ke toko: Rp4.000–30.000 per pesanan, tanpa jejak.
    //
    // 503, bukan 4xx: sebabnya memang di hulu (Mengantar tak menjawab), bukan kesalahan pembeli,
    // dan status ini memberi tahu klien bahwa mencoba lagi memang masuk akal.
    console.error(
      `${LOG} ongkir TAK BISA DIVERIFIKASI (Mengantar tak menjawab) — permintaan DITOLAK. ` +
        `client=Rp${clientShipping} destination=${body.address.destinationId} weight=${serverWeight}`,
    )
    return NextResponse.json(
      {
        error:
          'Ongkos kirim sedang tidak bisa dipastikan. Silakan pilih ulang kurir pengiriman lalu coba lagi sebentar.',
        code: 'SHIPPING_UNVERIFIED',
      },
      { status: 503 },
    )
  }

  const tarifSah = penilaian.tarifSah
  const requestedWarehouseId =
    typeof extra.warehouseId === 'string' && extra.warehouseId ? extra.warehouseId : undefined

  // Yang dicocokkan adalah PASANGAN (gudang, harga), bukan harga saja.
  //
  // Sampai MGT-67 (uji lokal 22 Sep 2026) yang diperiksa hanya "harga ini ada di daftar tarif".
  // Sejak tiap gudang dikutip dari origin-nya sendiri, harga Gudang Jakarta (Rp4.080) lolos
  // pemeriksaan itu walau pesanannya berakhir di Gudang Utama (Rp66.720) — pembeli membayar ongkir
  // rute yang tak pernah dipakai, dan selisihnya dipotong dari saldo Mengantar toko.
  //
  // Tanpa `warehouseId` (klien lama) jatuh ke pencocokan harga saja, seperti perilaku sebelumnya.
  // Sejak ada lebih dari satu kurir (Shopee Express, 2026-10-02), KURIR ikut dicocokkan: dua kurir
  // bisa kebetulan bertarif sama di gudang yang sama, dan tanpa kode kurir `find` mengambil yang
  // pertama — pesanan lalu dibooking dengan kurir yang tak dipilih pembeli.
  const requestedCourierId =
    typeof extra.courierId === 'string' && extra.courierId ? extra.courierId : undefined
  const chosen = matchChosenQuote(quoted!.options, {
    clientShipping,
    ...(requestedWarehouseId ? { warehouseId: requestedWarehouseId } : {}),
    ...(requestedCourierId ? { courierId: requestedCourierId } : {}),
  })

  if (!chosen) {
    // Angka yang dikirim client bukan tarif yang benar-benar ditawarkan untuk gudang itu.
    //
    // DITOLAK, bukan diam-diam ditimpa dengan tarif server. Menimpanya berarti pembeli ditagih
    // angka yang berbeda dari yang ia lihat di layar — dan bila tarif server lebih mahal, ia
    // membayar lebih tanpa pernah menyetujuinya. Lebih baik ia menghitung ulang ongkir.
    //
    // Tarif juga bisa berubah wajar antara buyer melihat harga dan menekan bayar (cache 10 menit).
    // Karena itu pesannya diarahkan ke tindakan, bukan ke tuduhan.
    console.warn(
      `${LOG} ongkir ditolak: client=Rp${clientShipping} gudang=${requestedWarehouseId ?? '-'} ` +
        `tak ada di tarif sah [${tarifSah.join(', ')}]`,
    )
    return NextResponse.json(
      {
        error:
          'Ongkos kirim sudah berubah. Silakan periksa kembali ongkos kirim lalu coba lagi.',
        code: 'SHIPPING_MISMATCH',
        previousShippingCost: clientShipping,
      },
      { status: 409 },
    )
  }

  // === Gudang pemenuh pesanan — DITENTUKAN SEBELUM ongkir dibekukan ===
  //
  // Urutan ini inti perbaikan MGT-67. Dulu ongkir dikunci lebih dulu (harga pilihan pembeli), promo
  // & total dihitung darinya, BARU gudang dipilih — dan bila gudang pilihan kehabisan stok, gudang
  // penggantinya dipakai dengan ongkir gudang lama. Sekarang gudang final dipilih dulu, lalu
  // ongkir mengikuti gudang itu:
  //
  //   1. Gudang pilihan pembeli masih aktif & stoknya cukup → pakai, dengan harga pilihannya.
  //   2. Tidak → opsi termurah berikutnya dari daftar tarif yang SAMA (`quoted`) yang stoknya cukup:
  //        tarifnya ≤ yang disetujui pembeli → diterima, dan `shippingCost` = tarif gudang itu,
  //                                           supaya ongkos_kirim tetap tarif Mengantar yang asli;
  //        tarifnya > yang disetujui pembeli → DITOLAK (SHIPPING_CHANGED). Pembeli tak boleh
  //                                           ditagih lebih mahal tanpa melihat angkanya.
  //   3. Tak satu pun gudang di daftar tarif punya stok → resolveWarehouseForOrder. Bila gudang itu
  //      ternyata punya stok, tarifnya belum pernah dikutip (daftar `quoted` basi) — diterima hanya
  //      bila origin kutipannya sama dengan gudang pilihan (tarifnya pasti identik, mis. selama
  //      MENGANTAR_PICKUP_ORIGIN_ID terpasang); selain itu SHIPPING_CHANGED. Bila tak punya stok,
  //      biarkan RPC yang menolak dengan pesan stok per produk.
  //
  // `requirements` & `serverWeight` sengaja TIDAK dihitung lagi di sini — keduanya sudah dibuat di
  // atas untuk memverifikasi ongkir. Menghitungnya dua kali pernah membuat kunci cache di blok ini
  // berbeda tipis dari kunci di blok ongkir, dan fallback gudang jadi selalu meleset tanpa gejala.
  let shippingCost = clientShipping
  let warehouse = await pickVerifiedWarehouse(chosen.warehouseId, requirements)

  if (!warehouse) {
    // Hanya tarif kurir yang SAMA dengan pilihan pembeli: ia memilih kurirnya, bukan sekadar harga.
    const pengganti = await pickQuotedWarehouseWithStock(
      replacementQuoteCandidates(quoted!.options, chosen),
      requirements,
    )
    if (pengganti) {
      if (replacementPriceDecision(pengganti.price, clientShipping) === 'SHIPPING_CHANGED') {
        return shippingChangedResponse(clientShipping, pengganti.price)
      }
      warehouse = pengganti.warehouse
      shippingCost = pengganti.price
    }
  }

  if (!warehouse) {
    const cadangan = await resolveWarehouseForOrder(requirements)
    const cadanganPunyaStok =
      cadangan !== null && (await pickVerifiedWarehouse(cadangan.id, requirements)) !== null
    // Origin hanya perlu dibaca bila gudang cadangan punya stok — selain itu keputusannya sudah pasti.
    const [originCadangan, originPilihan] =
      cadangan && cadanganPunyaStok
        ? await Promise.all([getQuoteOriginId(cadangan.id), getQuoteOriginId(chosen.warehouseId)])
        : [null, null]
    const keputusan = fallbackWarehouseDecision({
      fallbackHasStock: cadanganPunyaStok,
      originFallback: originCadangan,
      originChosen: originPilihan,
    })
    if (keputusan === 'SHIPPING_CHANGED') return shippingChangedResponse(clientShipping)
    warehouse = cadangan
  }

  // === Promo: dihitung SERVER, tak pernah diterima dari client ===
  //
  // Nilai nominal dari client sudah ditolak jauh di atas (blok SEC-013). Di sini nilainya dihitung
  // sendiri dari tabel promotions, memakai fungsi yang SAMA PERSIS dengan yang dipakai keranjang
  // untuk menampilkan angkanya (computeOrderPromos di @/lib/promo-cart). Satu fungsi, dua
  // pemanggil — selama subtotalnya sama, tampilan dan tagihan mustahil berbeda lagi.
  //
  // Sebelum ini `discount` dipaku 0 sementara keranjang sudah mengurangi totalnya sendiri, sehingga
  // pembeli melihat satu angka lalu ditagih angka yang lebih besar.
  const promoResult = computeOrderPromos(availablePromotions, subtotal, shippingCost, nowMs, {
    maxDiscountPercent,
    minTotal: XENDIT_MIN_AMOUNT,
  })

  if (promoResult.clampedByCap) {
    console.warn(
      `${LOG} diskon dipotong plafon ${maxDiscountPercent}% (subtotal=${subtotal}, diskon=${promoResult.discount})`,
    )
  }
  if (promoResult.clampedByMinTotal) {
    // Bukan kesalahan, tapi WAJIB terlihat: pembeli menerima diskon lebih kecil dari yang
    // dijanjikan promo, dan alasannya ada di batas gateway — bukan di kesalahan hitung.
    console.warn(
      `${LOG} diskon dikurangi agar total tak di bawah batas gateway Rp${XENDIT_MIN_AMOUNT} ` +
        `(subtotal=${subtotal}, ongkir=${shippingCost})`,
    )
  }

  const discount = promoResult.discount
  const shippingSubsidy = promoResult.shippingSubsidy
  const totalAmount = Math.max(0, subtotal + shippingCost - discount - shippingSubsidy)

  // === Harga berubah sejak halaman dibuka → 409 PRICE_CHANGED (sebelum apa pun disimpan) ===
  //
  // Total pembanding harus berdasar ONGKIR YANG SAMA dengan yang dipilih pembeli. `shippingCost`
  // bisa sah lebih murah dari pilihannya (gudang pengganti bertarif ≤, lihat blok gudang di atas) —
  // itu bukan perubahan harga, dan sejak dulu diterima tanpa bertanya. Maka totalnya dihitung ulang
  // dengan ongkir pilihan pembeli memakai fungsi promo yang sama (gratis ongkir bergantung ongkir).
  let totalPadaOngkirPembeli = totalAmount
  if (shippingCost !== clientShipping) {
    const promoPadaOngkirPembeli = computeOrderPromos(
      availablePromotions,
      subtotal,
      clientShipping,
      nowMs,
      { maxDiscountPercent, minTotal: XENDIT_MIN_AMOUNT },
    )
    totalPadaOngkirPembeli = Math.max(
      0,
      subtotal +
        clientShipping -
        promoPadaOngkirPembeli.discount -
        promoPadaOngkirPembeli.shippingSubsidy,
    )
  }
  const priceChange = detectPriceChange(priceCheckLines, body.totalAmount, totalPadaOngkirPembeli)
  // Pembeli sudah melihat total resmi ini di pesan PRICE_CHANGED sebelumnya lalu menekan bayar lagi
  // → terima. Pengaman supaya selisih hitung klien yang tak terduga tak pernah mengunci checkout.
  const acceptedTotal = (body as { acceptedTotal?: unknown }).acceptedTotal
  const sudahDisetujui = typeof acceptedTotal === 'number' && Math.round(acceptedTotal) === totalAmount
  if (priceChange.changed && !sudahDisetujui) {
    return priceChangedResponse(priceChange.items, body.totalAmount, totalAmount)
  }

  // Nama ekspedisi diambil dari tarif sah yang terpilih (`chosen`), BUKAN dari teks kiriman klien:
  // kolom ini kini menentukan kurir yang dibooking (lib/mengantar-shipment.ts), jadi tak boleh bisa
  // diisi sembarang. Jenis layanan tetap boleh dari klien — booking menimpanya dengan kode Mengantar.
  const logistikKlien = logistikDariBody((body as { logistics?: unknown }).logistics)
  const logistics = {
    courier: courierDisplayName(chosen.id),
    service: logistikKlien?.service ?? 'Reguler',
  }

  // Klaim kunci tepat sebelum menyimpan: dua permintaan kembar yang sama-sama lolos semua
  // pemeriksaan di atas hanya satu yang boleh sampai ke RPC. Yang kalah mendapat 409 / invoice lama.
  const klaim = await claimOrderKey(orderKey)
  if ('response' in klaim) return klaim.response
  const kunciDiklaim = klaim.claimed && orderKey !== null

  try {
    // Kirim item & total hasil hitung server (bukan dari client)
    // Field EKSPLISIT, bukan `{ ...body }` (SEC-056).
    //
    // Versi lama menyebar seluruh body permintaan ke saveOrder. CreateOrderInput punya
    // `paymentStatus` dan `status`, dan isValidPayload tak memeriksa keduanya — jadi satu permintaan
    // publik berisi `"paymentStatus": "Lunas"` menyimpan pesanan PAID tanpa pembayaran apa pun, dan
    // `"status": "Selesai"` membuatnya langsung layak diulas sebagai pembeli terverifikasi. Status
    // pesanan baru SELALU nilai bawaan saveOrder (Menunggu / Menunggu Pembayaran); hanya webhook
    // Xendit yang terverifikasi dan OMS yang boleh memindahkannya.
    //
    // Menambah field ke pesanan = tambahkan di sini SETELAH divalidasi. Jangan kembali ke penyebaran
    // body: ia diam-diam menerima setiap field yang kelak ditambahkan ke CreateOrderInput.
    const saved = await saveOrder({
      customerName: body.customerName,
      ...(body.customerPhone !== undefined ? { customerPhone: body.customerPhone } : {}),
      ...(body.customerEmail !== undefined ? { customerEmail: body.customerEmail } : {}),
      address: {
        shippingAddress: body.address.shippingAddress,
        provinsi: teksAlamat(body.address.provinsi),
        kota: teksAlamat(body.address.kota),
        kecamatan: teksAlamat(body.address.kecamatan),
        kelurahan: teksAlamat(body.address.kelurahan),
        kodepos: teksAlamat(body.address.kodepos),
        destinationId: body.address.destinationId,
      },
      ...(logistics ? { logistics } : {}),
      items: pricedItems,
      totalAmount,
      // Ongkir yang SUDAH lolos verifikasi ke tarif Mengantar (lihat blok verifikasi di atas),
      // bukan `extra.shippingCost` mentah dari client. Disimpan ke kolomnya sendiri supaya
      // `jumlah_total` tak lagi jadi satu-satunya jejak — tanpa itu, begitu diskon aktif, ongkir
      // tak bisa dipisahkan lagi dari total.
      shippingCost,
      warehouseId: warehouse?.id,
      // Angka promo hasil hitung server. shippingCost di atas SENGAJA tetap tarif asli Mengantar —
      // subsidinya dicatat terpisah supaya tagihan kurir tetap bisa direkonsiliasi.
      discount,
      shippingSubsidy,
      // Promo diskon & gratis ongkir (mengurangi tagihan) + promo hadiah (tak mengurangi tagihan,
      // dicatat untuk laporan biaya). promo_terpakai hanya disimpan, tak dipakai menghitung total.
      appliedPromos: [...promoResult.appliedPromos, ...freeProductPromos],
    })

    // Sejak titik ini kunci menjawab invoice ini. Dicatat SEGERA — sebelum atribusi & estimasi —
    // supaya jendela "pesanan ada tapi kunci belum tahu" sesempit mungkin.
    if (kunciDiklaim) await completeOrderIdempotencyKey(orderKey!.key, saved.orderId)

    // Penanda GA4 & Meta dititipkan ke barisnya SETELAH pesanan tersimpan (UPDATE terpisah, bukan
    // parameter RPC — alasannya di attachAnalyticsIdentifiers). Hasilnya tak diperiksa: pesanannya
    // sudah nyata, dan kegagalan mencatat atribusi tak boleh mengubah apa pun yang dilihat pembeli.
    if (gaClientId || gaSessionId || metaFbp || metaFbc) {
      await attachAnalyticsIdentifiers(saved.orderId, {
        clientId: gaClientId,
        sessionId: gaSessionId,
        metaFbp,
        metaFbc,
      })
    }

    // Estimasi lama pengiriman untuk halaman sukses — diambil dari daftar tarif yang SERVER
    // sendiri terima dari Mengantar (`quoted`), untuk gudang yang BENAR-BENAR memenuhi pesanan
    // dan tarif yang BENAR-BENAR dibayar. Bukan dari kiriman browser, dan bukan dari pilihan awal
    // pembeli: kalau gudangnya berganti (MGT-67), estimasinya harus ikut rute yang baru.
    const tarifTerpakai = quoted?.options.find(
      (o) => o.warehouseId === warehouse?.id && Math.round(o.price) === shippingCost,
    )
    if (tarifTerpakai?.estimatedDate) {
      await attachDeliveryEstimate(saved.orderId, tarifTerpakai.estimatedDate)
    }

    // Stok produk berkurang → segarkan cache storefront agar stok tampil akurat.
    // Revalidasi halaman detail tiap produk yang dipesan + beranda + katalog.
    revalidatePath('/')
    revalidatePath('/products')
    for (const it of pricedItems) revalidatePath(`/produk/${it.productId}`)
    // Invalidasi cache baca storefront: stok (products) & jumlah terjual (sales) berubah
    revalidateTag('products', 'max')
    // Stok varian dibaca dari cache bertanda 'variants' (cached-reads.ts) — ikut disegarkan.
    revalidateTag('variants', 'max')
    revalidateTag('sales', 'max')

    // Hanya nomor invoice yang dikembalikan — checkout cukup memakainya untuk menerbitkan tagihan
    // dan membuka halaman status. Seluruh objek pesanan (alamat, telepon, rincian internal) dulu ikut
    // terkirim tanpa dipakai siapa pun (audit U12); halaman sukses & lacak membaca dari server.
    return NextResponse.json(
      {
        success: true,
        invoice: saved.orderId,
        // Kosong pada alur normal. Terisi bila ada hadiah promo yang tak bisa disertakan —
        // halaman sukses menampilkannya supaya pembeli tak merasa dijanjikan lalu diabaikan.
        ...(freeProductWarnings.length > 0 ? { warnings: freeProductWarnings } : {}),
      },
      { status: 201 },
    )
  } catch (e) {
    // Pesanan tak jadi dibuat → lepaskan klaim supaya pembeli bisa mencoba lagi dengan kunci yang
    // sama. Klaim yang sudah berinvoice tak tersentuh (lihat releaseOrderIdempotencyKey).
    if (kunciDiklaim) await releaseOrderIdempotencyKey(orderKey!.key)
    // Kuota promo terakhir diambil pembeli lain di antara pemeriksaan di atas dan transaksi →
    // transaksi sudah di-rollback DB. Sama dengan kuota yang sudah habis sejak awal.
    if (e instanceof PromoQuotaError) {
      return promoQuotaResponse([e.promoName])
    }
    // Stok tidak cukup → transaksi sudah di-rollback DB; beri tahu buyer produk mana
    if (e instanceof OrderStockError) {
      // Kalah balapan di RPC: pemeriksaan stok di atas lolos, tapi pembeli lain mengunci & menghabiskan
      // stok gudang ini lebih dulu. Bila gudang LAIN masih sanggup memenuhi pesanan, pembeli tak perlu
      // disuruh menyerah — ongkirnya saja yang harus dihitung ulang dari gudang itu.
      const lain = quoted
        ? await pickQuotedWarehouseWithStock(otherWarehouseQuotes(quoted.options, warehouse?.id), requirements)
        : null
      if (lain) return shippingChangedResponse(clientShipping, lain.price)
      return NextResponse.json({ error: `Stok produk ${e.productName} tidak mencukupi` }, { status: 409 })
    }
    console.error('Gagal membuat pesanan:', e)
    return NextResponse.json({ error: 'Gagal memproses pesanan. Silakan coba lagi.' }, { status: 500 })
  }
}
