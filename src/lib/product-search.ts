// src/lib/product-search.ts
// Pencocokan & pengurutan hasil pencarian produk toko. Fungsi MURNI, dipakai bersama oleh saran di
// header (/api/products/search) dan halaman hasil (/products?q=…) supaya keduanya selalu sepakat:
// saran teratas = kartu pertama di halaman hasil.

import { getCategoryLabel } from '@/lib/data/categories'

type SearchableProduct = { name: string; category: string }

// Batas panjang kata kunci dari URL — cukup untuk nama produk, mencegah URL aneh memenuhi judul.
const MAX_TERM_LENGTH = 80

// Kata kunci siap pakai untuk ditampilkan: spasi dirapikan, huruf besar/kecil dipertahankan.
export function cleanSearchTerm(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TERM_LENGTH).trim()
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch)

// Tingkat kecocokan, kecil = lebih cocok. null = tidak cocok.
// 0 nama diawali kata itu · 1 kata utuh di dalam nama · 2 awal sebuah kata · 3 hanya potongan di
// tengah kata ("tomat" di "Otomatis") · 4 hanya kategorinya yang cocok.
function matchRank(product: SearchableProduct, term: string): { tier: number; position: number } | null {
  const name = product.name.toLowerCase()
  let best: { tier: number; position: number } | null = null
  for (let at = name.indexOf(term); at !== -1; at = name.indexOf(term, at + 1)) {
    const startsWord = !isWordChar(name[at - 1])
    const endsWord = !isWordChar(name[at + term.length])
    const tier = startsWord && endsWord ? (at === 0 ? 0 : 1) : startsWord ? 2 : 3
    if (!best || tier < best.tier) best = { tier, position: at }
  }
  if (best) return best

  // Slug ("garden-tools" → "garden tools") DAN nama tampilan ("Alat Berkebun") — slug tak lagi sama
  // dengan nama yang dilihat pembeli sejak 2026-12-03.
  const slug = product.category.toLowerCase()
  const label = (getCategoryLabel(product.category) ?? '').toLowerCase()
  const inCategory = slug.includes(term) || slug.replace(/-/g, ' ').includes(term) || label.includes(term)
  return inCategory ? { tier: 4, position: 0 } : null
}

// Produk yang cocok dengan kata kunci, paling sesuai lebih dulu. Dalam tingkat yang sama, kata yang
// muncul lebih awal di nama didahulukan; sisanya mengikuti urutan asal. Kata kosong = tanpa hasil.
export function searchProducts<T extends SearchableProduct>(products: readonly T[], rawTerm: string): T[] {
  const term = cleanSearchTerm(rawTerm).toLowerCase()
  if (!term) return []
  return products
    .flatMap((product) => {
      const rank = matchRank(product, term)
      return rank ? [{ product, rank }] : []
    })
    .sort((a, b) => a.rank.tier - b.rank.tier || a.rank.position - b.rank.position)
    .map(({ product }) => product)
}

// Alamat halaman katalog dengan kata kunci dan/atau kategori aktif. Koma antar kategori dibiarkan
// apa adanya supaya bentuk URL kategori yang sudah dibagikan tetap sama.
export function catalogPath({ term = '', categories = [] }: { term?: string; categories?: readonly string[] }): string {
  const params: string[] = []
  const q = cleanSearchTerm(term)
  if (q) params.push(`q=${encodeURIComponent(q)}`)
  if (categories.length) params.push(`category=${categories.join(',')}`)
  return params.length ? `/products?${params.join('&')}` : '/products'
}
