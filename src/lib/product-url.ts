// src/lib/product-url.ts
// SATU PINTU alamat halaman produk: /produk/<nama-produk>-<id>. Murni — aman dari server & client.
//
// Hanya ID di ujung yang dipakai mencari produk; bagian nama sekadar untuk dibaca manusia & Google,
// jadi produk yang berganti nama tidak mematikan link yang sudah tersebar. Alamat lama /produk/<id>
// dialihkan 301 oleh src/proxy.ts; bagian nama yang keliru dialihkan 308 oleh halaman produk.

// Batas panjang bagian nama; nama produk di toko bisa lebih dari 90 karakter.
export const PRODUCT_SLUG_MAX = 60

const UUID_SOURCE = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_ONLY = new RegExp(`^${UUID_SOURCE}$`, 'i')
const UUID_AT_END = new RegExp(`(?:^|-)(${UUID_SOURCE})$`, 'i')

// Membuang kata yang sudah muncul ("bayam merah … bayam merah"). Ukuran dibiarkan utuh: angka, kata
// pendek ("20 x 20 cm"), dan satuan tepat setelah angka ("100 gram 300 gram").
function dropRepeatedWords(words: string[]): string[] {
  const seen = new Set<string>()
  return words.filter((word, i) => {
    const bagianUkuran = /\d/.test(word) || word.length < 3 || /^\d+$/.test(words[i - 1] ?? '')
    if (bagianUkuran) return true
    if (seen.has(word)) return false
    seen.add(word)
    return true
  })
}

// Nama produk → potongan URL: huruf kecil, angka, dan tanda hubung; tanpa awalan "infarm" (sudah ada
// di domain) dan tanpa kata berulang; dipotong di batas kata.
export function productSlug(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  const isi = words.findIndex((w) => w !== 'infarm')
  const slug = dropRepeatedWords(isi > 0 ? words.slice(isi) : words).join('-')
  if (slug.length <= PRODUCT_SLUG_MAX) return slug
  // +1: batas kata yang jatuh tepat di ujung tak ikut membuang kata terakhir
  const cut = slug.slice(0, PRODUCT_SLUG_MAX + 1)
  const lastDash = cut.lastIndexOf('-')
  return lastDash > 0 ? cut.slice(0, lastDash) : cut.slice(0, PRODUCT_SLUG_MAX)
}

// Alamat resmi halaman produk. ID selain UUID (produk contoh lama) dan nama tanpa huruf/angka →
// ID saja.
export function productPath(id: string, name: string): string {
  const slug = UUID_ONLY.test(id) ? productSlug(name) : ''
  return slug ? `/produk/${slug}-${id}` : `/produk/${id}`
}

// ID produk dari segmen URL: UUID di ujung, atau segmen apa adanya bila tak ber-UUID (produk contoh
// lama / alamat ngawur — pencariannya gagal lalu 404).
export function productIdFromSegment(segment: string): string {
  return UUID_AT_END.exec(segment)?.[1].toLowerCase() ?? segment
}
