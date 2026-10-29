// src/app/robots.ts
// /robots.txt — mempersilakan mesin pencari mengindeks toko, menunjuk lokasi sitemap, dan
// menjauhkan halaman yang tak berguna di hasil pencarian (OMS, keranjang, checkout, pesanan).
//
// /api SENGAJA tidak diblokir: Googlebot merender JavaScript halaman, dan katalog/keranjang
// mengambil data dari /api/* — memblokirnya membuat Google melihat halaman setengah kosong.
// robots.txt bukan pengaman: halaman OMS tetap dijaga login (proxy.ts), ini hanya sopan santun crawler.

import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/seo'

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/oms',
        '/keranjang',
        '/checkout',
        '/pesanan-saya',
        '/track',
        '/order-cancellation',
        '/maintenance',
        '/dev',
        '/test-xendit',
      ],
    },
    sitemap: `${siteUrl()}/sitemap.xml`,
  }
}
