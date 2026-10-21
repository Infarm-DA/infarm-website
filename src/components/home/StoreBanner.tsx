// src/components/home/StoreBanner.tsx
// Banner "Kini hadir lebih dekat dengan kamu" — produk Infarm tersedia di toko AZKO & Trubus.
// Ganti gambar = ganti NAMA FILE (-v2, -v3, …): optimasi gambar Vercel meng-cache per URL, jadi file
// baru dengan nama lama bisa tetap tampil versi lama.
// Dipasang di beranda di antara "Kategori Produk" dan "Katalog Terlaris". Server Component, lebar
// mengikuti kontainer section lain (max-w-6xl) dan rasio gambar asli 1080×400 supaya tak ada bagian
// yang terpotong. Tanpa padding vertikal: jarak atas-bawah sudah dari py-8 kedua section tetangga.
//
// Belum bisa diklik: tombol "Kunjungi Store Terdekat" di gambar belum punya tujuan (daftar cabang
// AZKO/Trubus belum ditentukan). Bila tujuannya sudah ada, bungkus <Image> dengan <Link>.

import Image from 'next/image'

export default function StoreBanner() {
  return (
    <section className="w-full">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="relative aspect-[1080/400] w-full overflow-hidden rounded-xl shadow-sm">
          <Image
            src="/images/banners/toko-mitra-azko-trubus-v2.png"
            alt="Infarm kini hadir lebih dekat dengan kamu —dapatkan produk Infarm di seluruh cabang AZKO dan Trubus"
            fill
            sizes="(max-width: 1152px) 100vw, 1152px"
            className="object-cover"
          />
        </div>
      </div>
    </section>
  )
}
