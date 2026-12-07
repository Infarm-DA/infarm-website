// src/lib/product-url.ts
// SATU PINTU alamat halaman produk: /produk/<nama-produk>-<id>. Murni — aman dari server & client.
//
// Hanya ID di ujung yang dipakai mencari produk; bagian nama sekadar untuk dibaca manusia & Google,
// jadi produk yang berganti nama tidak mematikan link yang sudah tersebar. next.config.ts (rewrites)
// meneruskan alamat ini ke route /produk/[id], sehingga cache ISR dan revalidatePath(`/produk/${id}`)
// tetap per ID. Link lama /produk/<id> dialihkan 301 oleh src/proxy.ts.

// Batas panjang bagian nama; nama produk di toko bisa lebih dari 90 karakter.
export const PRODUCT_SLUG_MAX = 60

// Nama produk → potongan URL: huruf kecil, angka, dan tanda hubung; dipotong di batas kata.
export function productSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (slug.length <= PRODUCT_SLUG_MAX) return slug
  // +1: batas kata yang jatuh tepat di ujung tak ikut membuang kata terakhir
  const cut = slug.slice(0, PRODUCT_SLUG_MAX + 1)
  const lastDash = cut.lastIndexOf('-')
  return lastDash > 0 ? cut.slice(0, lastDash) : cut.slice(0, PRODUCT_SLUG_MAX)
}

// Bentuk id produk OMS (products.id).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Alamat halaman produk. ID selain UUID (produk contoh lama) tetap tanpa nama karena rewrite di
// next.config.ts hanya mengenali UUID. Nama tanpa huruf/angka → ID saja.
export function productPath(id: string, name: string): string {
  const slug = UUID.test(id) ? productSlug(name) : ''
  return slug ? `/produk/${slug}-${id}` : `/produk/${id}`
}
