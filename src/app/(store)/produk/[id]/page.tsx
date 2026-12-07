// src/app/(store)/produk/[id]/page.tsx
// Halaman Detail Produk dinamis. Header (AppBar) sudah disediakan oleh layout (store).
// Merakit: slider foto, info utama, isi paket (khusus produk paket), kombo hemat, deskripsi, "baru dilihat", ulasan, dan bilah aksi bawah.
// Server Component — produk OMS dibaca dari Supabase; produk dummy lama dipakai sebagai fallback.

import type { Metadata } from 'next'
import { notFound, permanentRedirect } from 'next/navigation'

// Halaman detail di-cache (ISR) dengan cadangan 1 jam. Baca data lewat wrapper BER-CACHE
// (cached-reads) agar query Supabase tak memaksa halaman jadi dynamic. Update produk/ulasan/
// combo/varian/stok/pesanan memicu revalidateTag(...) → cache langsung diperbarui.
// Masa ISR efektif = nilai terkecil di antara angka ini dan cache data yang dibaca halaman
// (STOREFRONT_REVALIDATE di cached-reads.ts) — keduanya 1 jam sejak 29 Okt 2026.
export const revalidate = 3600
// Aktifkan ISR untuk route dinamis: tanpa ini Next 16 menandai [id] sebagai fully dynamic.
// Return [] = tidak ada halaman di-prebuild saat build; tiap id di-render on-demand lalu
// di-cache (ISR blocking) sesuai `revalidate`/`revalidateTag`.
export const dynamicParams = true
export function generateStaticParams(): { id: string }[] {
  return []
}
import { getProductDetail } from '@/lib/data/dummy-product-details'
import {
  getCachedProductById,
  getCachedProducts,
  getCachedCombos,
  getCachedReviewsByProduct,
  getCachedRatingSummary,
  getCachedDisplaySoldCounts,
  getCachedVariantsByProduct,
  getCachedVariantsByIds,
} from '@/lib/mock-db/cached-reads'
import { susunIsiPaket } from '@/lib/paket'
import { absoluteUrl, metaDescription, productJsonLd, serializeJsonLd } from '@/lib/seo'
import type { StoredProduct, ProductDetail, ProductReview } from '@/types/product'
import { comboShowsOnProduct } from '@/types/combo'
import ProductImageSlider from '@/components/product/ProductImageSlider'
import { MAX_PRODUCT_IMAGES } from '@/lib/product-validation'
import ProductInfo from '@/components/product/ProductInfo'
import VariantSelector from '@/components/product/VariantSelector'
import BundleOffer from '@/components/product/BundleOffer'
import IsiPaket from '@/components/product/IsiPaket'
import ProductDescription from '@/components/product/ProductDescription'
import RecentlyViewed from '@/components/product/RecentlyViewed'
import ProductReviews from '@/components/product/ProductReviews'
import StickyBuyBar from '@/components/product/StickyBuyBar'
import CartToast from '@/components/product/CartToast'
import TrackProductView from '@/components/product/TrackProductView'
import ProductAnalytics from '@/components/product/ProductAnalytics'
import { tampilDiToko } from '@/lib/khusus-paket'
import { productIdFromSegment, productPath } from '@/lib/product-url'

// Membangun ProductDetail dari produk Supabase (StoredProduct) + ulasan & rating real.
// Galeri memakai kolom images (maks MAX_PRODUCT_IMAGES); fallback ke foto utama bila galeri kosong.
function toProductDetail(
  p: StoredProduct,
  reviews: ProductReview[],
  summary: { rating: number; reviewCount: number },
): ProductDetail {
  return {
    id: p.id,
    name: p.name,
    minOrderQty: p.minOrderQty ?? 1,
    sku: p.sku,
    originalPrice: p.originalPrice,
    promoPrice: p.promoPrice,
    imageUrl: p.imageUrl,
    category: p.category,
    badge: p.badge,
    images: p.images.length > 0 ? p.images.slice(0, MAX_PRODUCT_IMAGES) : [p.imageUrl],
    rating: summary.rating,
    reviewCount: summary.reviewCount,
    description: p.description?.trim() || 'Belum ada deskripsi untuk produk ini.',
    reviews,
  }
}

// Judul halaman dinamis = nama produk, supaya laporan GA4 "Pages and screens"
// mengelompokkan per NAMA produk (bukan UUID di URL yang tak terbaca).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const id = productIdFromSegment((await params).id)
  const stored = await getCachedProductById(id)
  const name = stored && tampilDiToko(stored) ? stored.name : getProductDetail(id)?.name
  if (!name) return { title: 'Produk — infarm.id' }
  // Deskripsi asli produk (bukan kalimat seragam) supaya teks di bawah judul hasil Google berbeda
  // per produk; canonical & og:image hanya untuk produk OMS — produk dummy lama tak perlu diindeks.
  const live = stored && tampilDiToko(stored) ? stored : null
  const description = metaDescription(name, live?.description)
  const image = live ? (live.images[0] ?? live.imageUrl) : undefined
  return {
    title: `${name} — infarm.id`,
    description,
    ...(live
      ? {
          alternates: { canonical: productPath(live.id, live.name) },
          openGraph: {
            type: 'website',
            title: name,
            description,
            url: productPath(live.id, live.name),
            siteName: 'infarm',
            locale: 'id_ID',
            ...(image ? { images: [{ url: absoluteUrl(image) }] } : {}),
          },
        }
      : {}),
  }
}

// Halaman detail satu produk. Segmen URL = nama + id (lib/product-url.ts); hanya id yang dipakai mencari.
// Di Next.js 16, `params` berupa Promise sehingga perlu di-await.
export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const segment = (await params).id
  const id = productIdFromSegment(segment)

  // Sumber utama: produk OMS dari Supabase (sembunyikan yang diarsipkan dari storefront).
  // Fallback: produk dummy lama agar halaman contoh tetap bisa dibuka.
  const stored = await getCachedProductById(id)
  let product: ProductDetail | null
  if (stored && tampilDiToko(stored)) {
    // Nama di URL keliru atau sudah berganti → satu alamat resmi. Query string tak ikut (halaman ISR
    // tak melihatnya); alamat lama berisi id saja sudah dialihkan proxy.ts beserta query-nya.
    const resmi = productPath(stored.id, stored.name)
    if (`/produk/${segment}` !== resmi) permanentRedirect(resmi)
    // Ambil ulasan tampil & rating agregat untuk produk ini
    const [reviews, summary] = await Promise.all([
      getCachedReviewsByProduct(stored.id),
      getCachedRatingSummary(stored.id),
    ])
    product = toProductDetail(stored, reviews, summary)
  } else {
    product = getProductDetail(id)
  }
  if (!product) notFound()

  // Paket combo REAL (Supabase) yang aktif, BER-PRODUK UTAMA produk ini, & semua produknya masih
  // ada stok. Cross-sell sengaja satu arah (lihat comboShowsOnProduct): paket "A + B" tayang di
  // halaman A saja, sehingga B bebas disandingkan produk lain di paket tersendiri.
  // Varian produk (opsional): kosong bila produk tak bervarian → tampil seperti biasa.
  // Produk PAKET: isinya (dari applyEffectiveStock) dilengkapi nama/foto/harga. Produk isi diambil
  // dari daftar produk yang memang sudah dibaca di bawah (termasuk yang diarsipkan); varian isi
  // dibaca SEKALI untuk semua id varian. Produk biasa → tak ada query tambahan.
  const paketItems = stored && tampilDiToko(stored) && stored.isPaket ? (stored.paketItems ?? []) : []
  const paketVariantIds = paketItems.map((i) => i.variantId).filter((v): v is string => Boolean(v))
  const [allCombos, allProducts, salesCounts, variants, paketVariants] = await Promise.all([
    getCachedCombos(),
    getCachedProducts(),
    getCachedDisplaySoldCounts(),
    getCachedVariantsByProduct(product.id),
    getCachedVariantsByIds(paketVariantIds),
  ])
  const hasVariants = variants.length > 0
  const soldCount = salesCounts[product.id] ?? 0
  const stockById: Record<string, number> = {}
  const imageById: Record<string, string> = {}
  for (const p of allProducts) {
    stockById[p.id] = p.stock
    imageById[p.id] = p.imageUrl
  }
  const isiPaket =
    paketItems.length === 0
      ? []
      : (() => {
          const productById = new Map(allProducts.map((p) => [p.id, p]))
          const variantById = new Map(paketVariants.map((v) => [v.id, v]))
          return susunIsiPaket(
            paketItems,
            (pid) => {
              const p = productById.get(pid)
              return p && { name: p.name, imageUrl: p.imageUrl, price: p.promoPrice, archived: Boolean(p.archived), khususPaket: Boolean(p.khususPaket) }
            },
            (vid) => variantById.get(vid),
          )
        })()
  const productCombos = allCombos.filter(
    (c) =>
      c.isActive &&
      comboShowsOnProduct(c, product.id) &&
      c.items.every((it) => (stockById[it.productId] ?? 0) > 0),
  )
  // Stok anggota paket saja — dasar batas tombol "+" jumlah paket di BundleOffer. Sengaja bukan
  // seluruh `stockById`: peta itu memuat semua produk katalog dan ikut terkirim ke browser.
  const comboStockById: Record<string, number> = {}
  for (const c of productCombos) {
    for (const it of c.items) comboStockById[it.productId] = stockById[it.productId] ?? 0
  }

  return (
    // pt-14: ruang untuk AppBar fixed (h-14). pb-24: ruang agar konten tak tertutup bilah aksi
    // mengambang — hanya perlu di mobile; di desktop (lg+) bilah itu statis, jadi padding dikecilkan.
    <main className="flex flex-1 flex-col bg-brand-surface pt-14 pb-24 lg:pb-8">
      {/* Data terstruktur schema.org Product (lib/seo.ts): harga, stok, rating di hasil Google.
          Hanya produk OMS; produk bervarian memakai harga varian termurah. */}
      {stored && tampilDiToko(stored) && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd(
              productJsonLd({
                id: product.id,
                name: product.name,
                description: stored.description,
                sku: product.sku,
                images: product.images,
                price: hasVariants ? Math.min(...variants.map((v) => v.price)) : product.promoPrice,
                inStock: hasVariants ? variants.some((v) => v.stock > 0) : stored.stock > 0,
                rating: product.rating,
                reviewCount: product.reviewCount,
              }),
            ),
          }}
        />
      )}
      {/* Container terpusat: full-bleed di mobile, dibatasi lebar di desktop */}
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 lg:gap-4 lg:px-6 lg:py-4">
        {/* Bagian atas: 2 kolom sejajar di desktop (foto kiri, info kanan),
            stack vertikal di mobile (foto+thumbnail di atas, info di bawah) */}
        <div className="flex flex-col gap-2 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
          {/* 2 — Slider foto produk (maks MAX_PRODUCT_IMAGES) + thumbnail + dots */}
          <div className="lg:sticky lg:top-16 lg:overflow-hidden lg:rounded-xl">
            <ProductImageSlider images={product.images} alt={product.name} />
          </div>

          {/* 3 — Informasi utama + deskripsi: mengisi kolom kanan di desktop */}
          <div className="flex flex-col gap-2">
            <div className="lg:overflow-hidden lg:rounded-xl">
              {/* Produk bervarian → harga disembunyikan di ProductInfo, ditampilkan VariantSelector */}
              <ProductInfo product={product} soldCount={soldCount} showPrice={!hasVariants} />
              {hasVariants && <VariantSelector productId={product.id} variants={variants} />}
            </div>

            {/* 4a — Isi paket (hanya produk paket): daftar isi + hemat dibanding beli satuan */}
            {isiPaket.length > 0 && (
              <div className="lg:overflow-hidden lg:rounded-xl">
                <IsiPaket isi={isiPaket} paketPrice={product.promoPrice} />
              </div>
            )}

            {/* 5 — Deskripsi / spesifikasi produk (di bawah info, kolom kanan desktop) */}
            <div className="lg:overflow-hidden lg:rounded-xl">
              <ProductDescription description={product.description} />
            </div>

            {/* 8 + 9 — Tombol aksi + logika simpan ke cookie keranjang.
                Ditempatkan DI SINI (bukan di akhir halaman) supaya di desktop tombolnya tampil statis
                tepat di bawah section Deskripsi Produk. Di mobile komponennya `fixed` sehingga keluar
                dari alur dan tetap menempel di dasar layar — posisinya di markup tidak berpengaruh. */}
            <StickyBuyBar
              productId={product.id}
              price={product.promoPrice}
              name={product.name}
              category={product.category}
              sku={product.sku}
              minOrderQty={product.minOrderQty ?? 1}
              variants={variants}
            />
          </div>
        </div>

        {/* Bagian bawah: tetap tumpuk vertikal di semua ukuran layar */}
        <div className="flex flex-col gap-2 lg:gap-4">
          {/* 4 — Rekomendasi paket kombo hemat (real dari Supabase, clickable) */}
          <BundleOffer combos={productCombos} imageById={imageById} stockById={comboStockById} />

          {/* 6 — "Produk yang Pernah Anda Lihat" (dari localStorage real-time) */}
          <RecentlyViewed currentProductId={id} />

          {/* 7 — Ulasan pembeli: skor ringkas, filter, daftar komentar */}
          <ProductReviews
            rating={product.rating}
            reviewCount={product.reviewCount}
            reviews={product.reviews}
          />
        </div>
      </div>

      {/* Catat produk ini ke riwayat "pernah dilihat" (localStorage, sisi-klien) */}
      <TrackProductView productId={product.id} />

      {/* GA4 view_item (sekali per tampilan produk) */}
      <ProductAnalytics
        product={{
          id: product.id,
          sku: product.sku,
          name: product.name,
          category: product.category,
          price: product.promoPrice,
        }}
      />

      {/* Toast notifikasi sukses (dipicu via event dari StickyBuyBar & BundleOffer) */}
      <CartToast />
    </main>
  )
}
