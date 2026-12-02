// src/lib/home-catalog.ts
// Ukuran "Katalog Terlaris" beranda — dipakai server (page.tsx, halaman pertama) DAN client
// (BestSellingProducts, tombol "Tampilkan Lebih Banyak"). Modul murni tanpa 'use client' supaya
// angka yang sama terbaca di kedua sisi.

// Kartu yang tampil per langkah di layar < xl (mobile 2 kolom → 8 baris).
export const HOME_CATALOG_STEP_MOBILE = 16

// Kartu yang tampil per langkah di layar xl+ (desktop 5 kolom → 4 baris). Sekaligus ukuran satu
// halaman fetch: halaman pertama di-render server, tiap klik tombol mengambil satu halaman lagi.
// Karena >= langkah mobile, satu fetch selalu cukup untuk satu klik di ukuran layar mana pun.
export const HOME_CATALOG_STEP_DESKTOP = 20

// Ukuran halaman fetch API best-selling-catalog (offset halaman bergantung padanya — server dan
// client WAJIB memakai angka yang sama, kalau tidak ada produk terlewat/terulang).
export const HOME_CATALOG_PAGE_SIZE = HOME_CATALOG_STEP_DESKTOP
