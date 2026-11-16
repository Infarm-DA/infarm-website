// src/lib/home-images.ts
// Daftar foto tetap beranda (hero & latar kategori). Murni — tanpa akses filesystem.
//
// ── Kenapa daftar, bukan memeriksa folder public/ ──
// HeroSection dan CategoryGrid dulu memanggil `existsSync(process.cwd() + '/public/…')` saat
// render. Itu bergantung pada letak berkas di server: di Vercel kebetulan jalan, tapi di hosting
// lain (Docker standalone, edge) `public/` tak selalu ada di cwd — foto diam-diam hilang tanpa
// galat. Daftar ini dijaga unit test tests/unit/home-images.test.ts: setiap path wajib ada di
// public/, dan setiap foto di public/images/categories/ wajib terdaftar. Menambah/mengganti foto =
// taruh berkasnya lalu perbarui daftar ini; test akan gagal bila salah satunya terlupa.

import type { ProductCategory } from '@/types/product'

// Foto hero beranda. `mobile` null → foto desktop dipakai juga di HP (art-direction opsional).
// Sejak 29 Okt 2026 hero = hero-background.webp (1068×1600, q72, 40 KB; dulu JPG 167 KB) karena
// banner ini elemen terbesar (LCP) beranda di HP.
export const HERO_IMAGES: { desktop: string | null; mobile: string | null } = {
  desktop: '/images/hero-background.webp',
  mobile: null,
}

// Foto latar tombol kategori beranda per slug. Slug tanpa entri → latar hijau polos.
export const CATEGORY_IMAGES: Partial<Record<ProductCategory, string>> = {
  paket: '/images/categories/paket.webp',
  'media-tanam': '/images/categories/media-tanam.webp',
  fertilizer: '/images/categories/fertilizer.webp',
  'garden-tools': '/images/categories/garden-tools.webp',
  hidroponik: '/images/categories/hidroponik.webp',
  bag: '/images/categories/bag.webp',
  'benih-bca': '/images/categories/benih-bca.webp',
  pot: '/images/categories/pot.webp',
}
