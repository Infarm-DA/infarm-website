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
// Menambah video: taruh berkas di public/videos/mitra/, lalu tambahkan entri
//   { type: 'video', src: '/videos/mitra/<nama>.mp4', title: '…', subtitle: '…' }
// Jangan unggah video mentah dari HP (30–80 MB per 15 dtk) — kompres dulu.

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

export const PARTNER_GALLERY: PartnerGalleryItem[] = [
  {
    type: 'image',
    src: '/images/categories/fertilizer.webp',
    title: 'Toko Tani Makmur',
    subtitle: 'Reseller · Contoh',
    quote: 'Contoh testimoni reseller — ganti dengan kutipan asli dari tim sales.',
  },
  {
    type: 'image',
    src: '/images/categories/media-tanam.webp',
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
    type: 'image',
    src: '/images/categories/paket.webp',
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
    type: 'image',
    src: '/images/categories/bag.webp',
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
