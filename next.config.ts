// next.config.ts
// Konfigurasi Next.js. Saat ini isinya HANYA HTTP security header — lihat catatan di bawah.

import type { NextConfig } from "next";

// === HTTP Security Header (menutup SEC-012) ===
//
// Sebelumnya berkas ini kosong, jadi tidak satu pun header keamanan terkirim. Yang paling konkret
// merugikan: /oms/login dan /oms/dashboard bisa di-iframe situs lain, sehingga admin rawan
// clickjacking lewat overlay transparan di atas form login atau tombol aksi.
//
// Referrer-Policy dapat perhatian khusus di project ini: tautan pembatalan pesanan membawa token
// HMAC DI QUERY STRING (/order-cancellation?id=&token=). Dengan kebijakan default browser, token
// itu ikut terkirim di header Referer ke setiap domain pihak ketiga yang di-load halaman tersebut.
// strict-origin-when-cross-origin memotong path & query saat menyeberang origin, jadi yang terkirim
// tinggal origin-nya saja.
const securityHeaders = [
  // Larang situs lain mem-frame halaman kita sama sekali (anti clickjacking).
  // frame-ancestors di CSP adalah penerusnya, tapi X-Frame-Options masih dipatuhi browser lama.
  { key: 'X-Frame-Options', value: 'DENY' },

  // Jangan biarkan browser menebak-nebak tipe konten (MIME sniffing). Relevan karena foto produk
  // disajikan dari Supabase Storage publik dengan contentType yang berasal dari data-URL.
  { key: 'X-Content-Type-Options', value: 'nosniff' },

  // Jangan bocorkan path & query ke origin lain — lihat catatan token pembatalan di atas.
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },

  // Matikan API perangkat yang tidak dipakai sama sekali oleh storefront maupun OMS.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },

  // HSTS. Aman dipasang: Vercel sudah HTTPS-only dan header ini diabaikan browser di http://localhost,
  // jadi dev lokal tidak terkunci. preload SENGAJA tidak dipasang — mendaftarkannya ke daftar preload
  // browser sulit dibatalkan dan itu keputusan pemilik domain, bukan efek samping sebuah commit.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },

  // CSP mode REPORT-ONLY dulu, sesuai rekomendasi temuan.
  //
  // Kenapa belum ditegakkan: Next.js menyuntikkan inline <script> untuk data hidrasi, dan Turbopack
  // dev memakai eval. Menegakkan CSP tanpa nonce per-request akan mematikan halaman. Menaikkannya
  // ke Content-Security-Policy yang mengikat menuntut pipeline nonce di proxy.ts — pekerjaan
  // tersendiri, bukan bagian penutupan temuan ini. Sampai itu ada, mode report-only memberi
  // pembatas frame-ancestors yang nyata plus visibilitas pelanggaran, tanpa risiko merusak.
  {
    key: 'Content-Security-Policy-Report-Only',
    value: [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      // Supabase Storage (foto produk) + data: untuk pratinjau gambar sebelum diunggah.
      // www.facebook.com: Meta Pixel mengirim event sebagai beacon gambar ke /tr (juga <noscript>).
      // *.jntexpress.id: foto bukti pengiriman J&T di modal Detail Pesanan OMS (jmsfile.jntexpress.id).
      "img-src 'self' data: blob: https://*.supabase.co https://www.facebook.com https://*.jntexpress.id",
      "font-src 'self' data:",
      // 'unsafe-inline' & 'unsafe-eval': lihat alasan di atas (hidrasi Next + Turbopack dev).
      // connect.facebook.net: fbevents.js milik Meta Pixel (MetaPixelGate).
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://connect.facebook.net",
      "style-src 'self' 'unsafe-inline'",
      "connect-src 'self' https://*.supabase.co https://www.facebook.com https://connect.facebook.net",
    ].join('; '),
  },
]

const nextConfig: NextConfig = {
  // Berlaku untuk SEMUA path, termasuk /api/* dan aset statis.
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },

  // === Halaman layanan pesanan yang dilebur ke /pesanan-saya (2026-10-09) ===
  // /track-order, /cancel-order, dan /review dulu tiga halaman terpisah; kini satu halaman dengan
  // aksi di dalam kartu pesanan. Tautan lama masih beredar (bookmark, email, chat CS), jadi
  // diarahkan ke halaman baru — /review ke tab Selesai, tempat tombol ulasan berada.
  // `permanent: false` (307): tautan lama tak perlu di-cache browser sebagai pindah selamanya.
  // Alamat produk ber-nama (/produk/<nama>-<id>, lib/product-url.ts) dilayani route /produk/[id].
  // Rewrite, bukan mengurai nama di halaman: satu produk tetap satu entri cache apa pun namanya,
  // dan revalidatePath(`/produk/${id}`) di API tulis tetap mengenai halaman yang benar.
  async rewrites() {
    return [
      {
        source: '/produk/:nama([^/]+)-:id([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})',
        destination: '/produk/:id',
      },
    ]
  },
  async redirects() {
    return [
      { source: '/track-order', destination: '/pesanan-saya', permanent: false },
      { source: '/cancel-order', destination: '/pesanan-saya', permanent: false },
      { source: '/review', destination: '/pesanan-saya?tab=selesai', permanent: false },
      { source: '/review/submitted', destination: '/pesanan-saya?tab=selesai', permanent: false },
    ]
  },
};

export default nextConfig;
