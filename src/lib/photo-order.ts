// src/lib/photo-order.ts
// Urutan foto produk di OMS — fungsi MURNI, teruji unit.
//
// Urutan `products.images` = urutan slide di halaman produk toko, dan foto pertama = foto utama
// (kartu katalog, keranjang, feed Meta/GA). Permintaan tim sales 29 Okt 2026: KV baru selalu
// masuk di posisi terakhir, padahal seharusnya di slide 5 — jadi foto perlu bisa dipindah.

// Memindahkan elemen dari indeks `from` ke indeks `to` (posisi akhirnya). Indeks di luar
// jangkauan atau sama → salinan apa adanya. Tak pernah mengubah array asal.
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const copy = [...list]
  if (from === to || from < 0 || to < 0 || from >= copy.length || to >= copy.length) return copy
  const [item] = copy.splice(from, 1)
  copy.splice(to, 0, item)
  return copy
}

// true bila `after` berisi foto yang sama persis dengan `before` (jumlah tiap URL sama) tetapi
// urutannya berbeda — untuk log aktivitas admin, yang tanpa ini mencatat "5 → 5" saja.
export function isReorderOnly(before: readonly string[], after: readonly string[]): boolean {
  if (before.length !== after.length) return false
  if (before.every((src, i) => src === after[i])) return false
  const count = new Map<string, number>()
  for (const src of before) count.set(src, (count.get(src) ?? 0) + 1)
  for (const src of after) {
    const n = count.get(src)
    if (!n) return false
    count.set(src, n - 1)
  }
  return true
}
