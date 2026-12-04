// src/lib/data/partner-gallery.ts
// Isi slider "Cerita Mitra" di halaman Business & Partnership: testimoni reseller dan dokumentasi
// (bongkar muat, pengiriman partai besar). Satu sumber — mengganti foto/video cukup di sini.
//
// ⚠️ ISI SEKARANG = CONTOH SEMENTARA (foto kategori) untuk menilai model slide. Ganti dengan foto
// & video asli dari tim sales sebelum halaman di-merge.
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

// Video vidio-testing-1..3.mp4 = CONTOH dari pemilik (4 Des 2026, 1,5–1,8 MB, tanpa poster), baru
// diunggah ke Storage PREVIEW. Video ke-4 (±9 MB) sengaja tak dipakai.
export const PARTNER_GALLERY: PartnerGalleryItem[] = [
  {
    type: 'image',
    src: '/images/categories/fertilizer.webp',
    title: 'Toko Tani Makmur',
    subtitle: 'Reseller · Contoh',
    quote: 'Contoh testimoni reseller — ganti dengan kutipan asli dari tim sales.',
  },
  {
    type: 'video',
    src: mitraMediaUrl('vidio-testing-1.mp4'),
    title: 'Bongkar Muat Gudang',
    subtitle: 'Pembelian partai besar · Contoh',
  },
  {
    type: 'image',
    src: '/images/categories/benih-bca.webp',
    title: 'Kios Benih Sejahtera',
    subtitle: 'Reseller · Contoh',
    quote: 'Contoh testimoni kedua — produk cepat laku, pengiriman tepat waktu.',
  },
  {
    type: 'video',
    src: mitraMediaUrl('vidio-testing-2.mp4'),
    title: 'Pengiriman Corporate',
    subtitle: 'Corporate · Contoh',
  },
  {
    type: 'image',
    src: '/images/categories/hidroponik.webp',
    title: 'Komunitas Hidroponik',
    subtitle: 'Reseller · Contoh',
    quote: 'Contoh testimoni ketiga.',
  },
  {
    type: 'video',
    src: mitraMediaUrl('vidio-testing-3.mp4'),
    title: 'Muat Truk Partai Besar',
    subtitle: 'Pembelian partai besar · Contoh',
  },
  {
    type: 'image',
    src: '/images/categories/pot.webp',
    title: 'Garden Center Mitra',
    subtitle: 'Reseller · Contoh',
  },
]
