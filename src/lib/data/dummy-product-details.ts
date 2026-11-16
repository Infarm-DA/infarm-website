// src/lib/data/dummy-product-details.ts
// Dummy data & helper untuk Halaman Detail Produk (galeri foto, rating, deskripsi, ulasan,
// rekomendasi kombo, dan produk "baru dilihat"). Sementara, sampai OMS + Supabase siap.
// TODO: ganti seluruh fungsi di file ini dengan query Supabase setelah OMS selesai.

import type { Product, ProductDetail, ProductReview } from '@/types/product'
import { dummyProducts } from '@/lib/data/dummy-products'

const PLACEHOLDER_IMAGE = '/images/product-placeholder.png'

// === Galeri Foto ===

// Membuat array foto produk tiruan (maks 12). Sementara memakai placeholder yang sama.
// TODO: ganti dengan daftar foto asli dari Supabase Storage.
function buildGallery(count = 5): string[] {
  const total = Math.min(Math.max(count, 1), 9)
  return Array.from({ length: total }, () => PLACEHOLDER_IMAGE)
}

// === Ulasan ===

// Daftar ulasan tiruan dengan variasi rating, kategori filter, tanggal, dan foto ulasan.
const DUMMY_REVIEWS: ProductReview[] = [
  {
    id: 'rev-001',
    authorName: 'Siti Rahmawati',
    rating: 5,
    date: '2026-05-28',
    comment:
      'Tanaman cabai saya jadi lebih subur dan daunnya hijau merata. Pengiriman cepat, packing rapi. Pasti repeat order!',
    category: 'Kualitas',
    imageUrls: [PLACEHOLDER_IMAGE, PLACEHOLDER_IMAGE],
  },
  {
    id: 'rev-002',
    authorName: 'Budi Santoso',
    rating: 5,
    date: '2026-05-20',
    comment: 'Barang sesuai deskripsi, harga jauh lebih murah dari toko sebelah. Recommended.',
    category: 'Harga',
  },
  {
    id: 'rev-003',
    authorName: 'Dewi Lestari',
    rating: 4,
    date: '2026-05-12',
    comment:
      'Produk bagus, hasil terlihat setelah 2 minggu pemakaian. Bintang 4 karena kurir agak lama sampai.',
    category: 'Pengiriman',
    imageUrls: [PLACEHOLDER_IMAGE],
  },
  {
    id: 'rev-004',
    authorName: 'Agus Pratama',
    rating: 5,
    date: '2026-04-30',
    comment: 'Sudah langganan dari dulu, kualitas konsisten. Tanah jadi gembur.',
    category: 'Kualitas',
  },
  {
    id: 'rev-005',
    authorName: 'Maya Anggraini',
    rating: 5,
    date: '2026-04-18',
    comment: 'Packing aman pakai bubble wrap, tidak ada yang bocor. Mantap!',
    category: 'Pengiriman',
  },
]

// === Detail Produk ===

// Mengambil detail lengkap satu produk berdasarkan id, atau null bila tidak ditemukan.
// TODO: ganti dengan query Supabase (join foto, rating agregat, ulasan) setelah OMS selesai.
export function getProductDetail(id: string): ProductDetail | null {
  const base = dummyProducts.find((p) => p.id === id)
  if (!base) return null

  return {
    ...base,
    images: buildGallery(5),
    rating: 5.0,
    reviewCount: 145,
    description:
      'Produk original infarm yang diformulasikan khusus untuk hasil maksimal. ' +
      'Aman digunakan untuk berbagai jenis tanaman, baik di pot maupun lahan terbuka. ' +
      'Membantu menyuburkan tanah, memperkuat akar, dan mempercepat pertumbuhan tanaman.\n\n' +
      'Spesifikasi:\n' +
      '• Berat bersih: 500 gram\n' +
      '• Komposisi: bahan organik pilihan, ramah lingkungan\n' +
      '• Cara pakai: larutkan sesuai dosis pada kemasan, aplikasikan 1–2 minggu sekali\n' +
      '• Penyimpanan: simpan di tempat sejuk dan kering, jauh dari sinar matahari langsung',
    reviews: DUMMY_REVIEWS,
  }
}

// === Rekomendasi Kombo ===

// Hasil rekomendasi paket kombo "Produk A + Produk B" beserta perhitungan hematnya.
export type BundleSuggestion = {
  primary: Product
  partner: Product
  bundlePrice: number // harga paket setelah hemat
  savings: number // total rupiah yang dihemat dibanding beli terpisah
}


// === Produk "Baru Dilihat" ===

