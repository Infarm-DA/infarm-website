// src/app/layout.tsx
// Root layout aplikasi infarm — memuat font global, globals.css, dan metadata default situs.

import type { Metadata } from "next";
import { Geist, Geist_Mono, Montserrat } from "next/font/google";
import GoogleAnalyticsGate from "@/components/analytics/GoogleAnalyticsGate";
import MetaPixelGate from "@/components/analytics/MetaPixelGate";
import SpeedInsightsGate from "@/components/analytics/SpeedInsightsGate";
import { buildReferrerOverrideScript } from "@/lib/ga-referrer-override";
import { isValidMetaPixelId } from "@/lib/meta-pixel";
import { GOOGLE_SITE_VERIFICATION, siteUrl } from "@/lib/seo";
import "./globals.css";

// Font identitas merek: dipakai untuk judul & tombol utama (class `font-heading`), BUKAN teks isi —
// Montserrat lebih lebar dari sans netral, sehingga paragraf panjang (deskripsi produk, halaman
// legal) jadi terlalu memanjang bila memakainya. Variable font: 100–900 dalam satu file, jadi
// font-bold/font-extrabold tak menambah request.
const montserrat = Montserrat({
  variable: "--font-montserrat",
  subsets: ["latin"],
  display: "swap", // teks langsung tampil dengan fallback, tak ada jeda kosong
});

// Font teks isi (paragraf, label, tabel) — netral & padat.
const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Metadata default situs (di-override per route group bila perlu, mis. (store)/layout.tsx)
// metadataBase = asal URL absolut untuk canonical & Open Graph (lib/seo.ts). verification =
// tag Google Search Console, hanya dipasang bila kodenya sudah diisi.
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: "infarm.id — Berkebun Jadi Mudah, Pasti Panen",
  description:
    "Belanja benih, pupuk, media tanam, dan peralatan berkebun original di infarm.id.",
  ...(GOOGLE_SITE_VERIFICATION ? { verification: { google: GOOGLE_SITE_VERIFICATION } } : {}),
};

// Root layout: membungkus seluruh halaman dengan struktur HTML, font, dan tema dasar
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Measurement ID dari env (jangan hardcode). GA4 hanya dipasang bila ID terisi,
  // supaya placeholder tidak ikut jalan di lokal/dev. Gate membatasi GA hanya di
  // routing e-commerce (buyer), bukan di OMS/admin.
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  // Meta Pixel (iklan FB/IG) dengan pola yang sama: dari env, dipasang hanya bila terisi. ID yang
  // bukan angka diperlakukan sebagai kosong — nilainya masuk ke <script> inline, jadi lebih baik
  // pixel tak terpasang daripada menyisipkan teks sembarang (lihat lib/meta-pixel.ts).
  const rawPixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID;
  const metaPixelId = isValidMetaPixelId(rawPixelId) ? rawPixelId : undefined;
  // Speed Insights (Core Web Vitals dari browser pembeli) memakai gate yang sama: hanya halaman
  // toko, bukan OMS/maintenance. Tanpa ID — skripnya dilayani Vercel di /_vercel/speed-insights/.

  return (
    <html
      lang="id"
      className={`${geistSans.variable} ${geistMono.variable} ${montserrat.variable} h-full antialiased`}
    >
      {gaId && (
        <head>
          {/* Harus berjalan SEBELUM skrip GA (afterInteractive): pembeli yang dipulangkan Xendit
              diberi perujuk halaman checkout toko sendiri, supaya laporan GA4 tidak mencatat
              xendit.co sebagai sumber sesi. Lihat lib/ga-referrer-override.ts. */}
          <script
            id="ga-referrer-override"
            dangerouslySetInnerHTML={{ __html: buildReferrerOverrideScript() }}
          />
        </head>
      )}
      <body className="min-h-full flex flex-col">
        {children}
        {gaId && <GoogleAnalyticsGate gaId={gaId} />}
        {metaPixelId && <MetaPixelGate pixelId={metaPixelId} />}
        <SpeedInsightsGate />
      </body>
    </html>
  );
}
