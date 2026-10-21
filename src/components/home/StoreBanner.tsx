// src/components/home/StoreBanner.tsx
// Banner "Kini hadir lebih dekat dengan Anda" — produk Infarm tersedia di toko AZKO & Trubus.
// Dipasang di beranda tepat di atas "Kategori Produk". Server Component, lebar mengikuti kontainer
// section lain (max-w-6xl) dan rasio gambar asli 1080×400 supaya tak ada bagian yang terpotong.
//
// Belum bisa diklik: tombol "Kunjungi Store Terdekat" di gambar belum punya tujuan (daftar cabang
// AZKO/Trubus belum ditentukan). Bila tujuannya sudah ada, bungkus <Image> dengan <Link>.

import Image from 'next/image'

export default function StoreBanner() {
  return (
    <section className="w-full">
      <div className="mx-auto w-full max-w-6xl px-4 pt-8 sm:px-6 lg:px-8">
        <div className="relative aspect-[1080/400] w-full overflow-hidden rounded-xl shadow-sm">
          <Image
            src="/images/banners/toko-mitra-azko-trubus.png"
            alt="Infarm kini hadir lebih dekat dengan Anda — dapatkan produk Infarm di seluruh cabang AZKO dan Trubus"
            fill
            sizes="(max-width: 1152px) 100vw, 1152px"
            className="object-cover"
          />
        </div>
      </div>
    </section>
  )
}
