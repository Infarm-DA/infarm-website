// src/lib/data/partner-gallery.ts
// Isi slider "Cerita Mitra" di halaman Business & Partnership: testimoni reseller dan dokumentasi
// (bongkar muat, pengiriman partai besar). Satu sumber — mengganti foto/video cukup di sini.
//
// Aturan berkas (dijaga demi kecepatan halaman):
// - Foto  : public/images/mitra/<nama>.webp, lebar ±1200px, ±100–200 KB.
// - Video : public/videos/mitra/<nama>.mp4, H.264 720p, TANPA suara, ±15 dtk, ±2–3 MB,
//           WAJIB punya `poster` (.webp) — slide yang tak aktif hanya menampilkan poster,
//           videonya baru diunduh saat slidenya aktif & terlihat di layar. Tanpa poster, slide
//           tak aktif memuat potongan awal video sebagai gambar (lebih boros) — hanya untuk contoh.
//
// LOKASI VIDEO (uji 4 Des 2026): Supabase Storage, bucket publik 'product-images', folder mitra/.
// URL disusun dari NEXT_PUBLIC_SUPABASE_URL lewat mitraMediaUrl(), jadi tiap lingkungan membaca
// Storage-nya SENDIRI: localhost & preview → project preview; production → project production.
// ⚠️ Berkas yang diunggah ke preview TIDAK otomatis ada di production — unggah ulang ke sana
// sebelum merge, atau video production akan 404. Lokasi final (Storage vs public/) belum diputuskan.
//
// Menambah video: unggah ke product-images/mitra/<nama>.mp4 (nama tanpa spasi), lalu entri
//   { type: 'video', src: mitraMediaUrl('<nama>.mp4'), title: '…', subtitle: '…' }
// Jangan unggah video mentah dari HP (30–80 MB per 15 dtk) — kompres dulu.

// URL publik berkas di Storage folder mitra/ untuk lingkungan yang sedang berjalan
export function mitraMediaUrl(file: string): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/product-images/mitra/${file}`
}

export type PartnerGalleryItem =
  | {
      type: 'image'
      src: string
      title: string // judul besar di slide, mis. nama toko reseller
      subtitle?: string // baris kecil, mis. kota / jenis kemitraan
      quote?: string // testimoni singkat (≤ 140 karakter agar muat di HP)
    }
  | {
      type: 'video'
      src: string
      poster?: string // sampul .webp — WAJIB untuk video asli; boleh kosong untuk video CONTOH
      title: string
      subtitle?: string
      quote?: string
    }

// Foto & video asli; urutan ditentukan pemilik (7 Des 2026). Video di Storage folder mitra/.
export const PARTNER_GALLERY: PartnerGalleryItem[] = [
  {
    type: 'image',
    src: '/images/mitra/mitra-06-v2.webp',
    title: 'Pengiriman media tanam dengan packing jumbo bag',
  },
  {
    type: 'image',
    src: '/images/mitra/mitra-04.webp',
    title: 'Pengiriman media tanam dengan packing jumbo bag',
  },
  {
    type: 'video',
    src: mitraMediaUrl('mitra-03-potong.mp4'),
    poster: '/images/mitra/mitra-03-potong-poster.webp',
    title: 'Menyediakan media tanam dan kohe',
  },
  {
    type: 'video',
    src: mitraMediaUrl('mitra-07-bisu.mp4'),
    poster: '/images/mitra/mitra-07-bisu-poster.webp',
    title: 'Proses bongkar muat di pelabuhan',
  },
]
