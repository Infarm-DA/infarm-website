# Project: Ecommerce & OMS – infarm.id

## Overview
Platform ecommerce dan Order Management System (OMS) untuk infarm.id.
Terdiri dari dua aplikasi yang saling terhubung dalam satu codebase Next.js:

1. **OMS (Back Office)** — sistem input & manajemen produk, order, review oleh admin (`/oms/*`)
2. **Ecommerce (Storefront)** — tampilan publik yang menampilkan data dari OMS

**Alur data:**
Semua produk dan informasi yang tampil di ecommerce bersumber dari inputan admin melalui OMS.
Ecommerce hanya menyediakan tampilan (storefront) — tidak ada input produk dari sisi publik.

**Status saat ini (prototyping):**
Storefront dan OMS **sudah dibangun** dan saling terhubung lewat API Routes internal.
Lapisan data inti **sudah memakai Supabase** (PostgreSQL):

- **Produk, order, review** → disimpan di Supabase, diakses lewat `src/lib/mock-db/*`
  (fungsi-fungsi ini sekarang query Supabase via `createAdminClient`, bukan file lagi)
- **Data tampilan pelengkap** (detail produk, checkout, dummy katalog) → masih
  `src/lib/data/dummy-*.ts` (lihat catatan di bawah)

> **Penting:** karena data layer sudah Supabase, app **butuh `.env.local`** berisi kredensial
> Supabase untuk berjalan di lokal (lihat bagian Environment Variables). Tanpa itu muncul
> error `supabaseUrl is required.` / `Module not found: @supabase/ssr`.

Integrasi **Mengantar (logistik)** terpasang: pencarian alamat, cek ongkir multi-gudang, booking
kurir setelah bayar, slot penjemputan harian, dan sinkron resi/tanggal terima (detail:
[docs/checkout-flow.md](docs/checkout-flow.md) → "Mengantar (Logistik)"). Pembayaran **Xendit dan
Midtrans** terpasang, dipilih env `PAYMENT_PROVIDER` (lihat "Integrasi yang sudah terpasang").
Tandai jelas mana yang sudah ada vs masih rencana saat menulis kode.

> Catatan penamaan: folder `src/lib/mock-db/` namanya warisan dari fase mock file-based,
> tapi **isinya kini Supabase**. Pola isolasinya tetap: pemanggil (API Route / Server Component)
> tidak tahu sumber datanya — hanya signature fungsi yang penting.

---

## Peta Dokumentasi

File ini hanya memuat **aturan yang berlaku di hampir semua task**. Detail per domain dipecah ke
`docs/` supaya tidak dimuat setiap sesi. **Baca file terkait saat task-nya menyentuh domain itu** —
tautan di bawah sengaja tautan biasa, BUKAN `@import`, karena `@import` tetap memuat seluruh isi
file di awal sesi sehingga tak menghemat context sama sekali.

| File | Isi | Baca saat |
|---|---|---|
| [docs/PRD.md](docs/PRD.md) | Tujuan bisnis, pengguna, cakupan, prioritas, syarat launching, keputusan produk | Menilai apakah sebuah fitur perlu dibuat atau menentukan prioritas |
| [docs/SRS.md](docs/SRS.md) | Perilaku sistem per modul dengan ID kebutuhan dan status. **Perubahan perilaku wajib memperbaruinya dalam commit yang sama** | Mengubah perilaku fitur, menyusun uji, atau memahami cakupan sistem |
| [docs/warehouse.md](docs/warehouse.md) | Gudang cabang, stok per gudang, Kelola Stok, Riwayat Mutasi, filter gudang di Pesanan | Menyentuh stok, ongkir, gudang, atau halaman Pesanan OMS |
| [docs/oms-dashboard.md](docs/oms-dashboard.md) | Header OMS (notifikasi & pengaturan), Revenue Dashboard, tabel/filter Produk, validasi form produk, foto multi, harga coret, produk terlaris | Mengerjakan halaman `/oms/dashboard/*` |
| [docs/impor-harga.md](docs/impor-harga.md) | Skrip `npm run impor-harga`: template CSV harga massal, aturan isian, simpan, penyegaran cache via `/api/revalidate/products` | Mengubah harga massal, skrip impor, atau route revalidate |
| [docs/storefront-pages.md](docs/storefront-pages.md) | AppBar & search, katalog, detail produk, legal, maintenance, floating WhatsApp, recently viewed, skala z-index | Mengerjakan halaman publik / elemen mengambang |
| [docs/checkout-flow.md](docs/checkout-flow.md) | Alur end-to-end, skema `orders`, promo & combo, minimum pembelian, Mengantar, validasi checkout, pembatalan & layanan by no. telepon, email konfirmasi | Menyentuh keranjang, checkout, order, promo, atau ongkir |
| [docs/design-system.md](docs/design-system.md) | Palet warna brand, token Tailwind, tipografi | Menyentuh tampilan apa pun |
| [ROADMAP.md](ROADMAP.md) | Semua pekerjaan yang belum selesai, dikelompokkan per area | Menentukan prioritas / mencari pekerjaan lanjutan |

Dokumen pendukung lain yang sudah ada: `docs/security/`, `docs/design/`, `docs/testing/`,
`docs/cache-test-*.md`, `docs/security-audit-2026-07-08.md`, `supabase/README.md`, `AGENTS.md`.

---

## Sistem Belanja: Guest Checkout

- Tidak ada sistem login untuk pelanggan (guest checkout)
- Pelanggan bisa menambahkan produk ke keranjang **tanpa login**
- Data keranjang disimpan di **cookie browser** (bukan database, bukan localStorage)
- Tetap tersedia halaman keranjang (`/keranjang`) untuk review sebelum checkout
- Data yang dikumpulkan saat checkout: nama, alamat, nomor HP, dan **email** — keempatnya WAJIB.
  Email dikembalikan ke form pada 2026-08-31 dan disimpan ke kolom `orders.email`
  (**bukan** `customer_email` — lihat peringatan di bawah).
- ⚠️ **Nama kolom email di DB adalah `email`, BUKAN `customer_email`.** Migration
  `20260624120000_add_orders_customer_email.sql` menyebut `customer_email`, tapi kolom itu **tak
  pernah ada** di database — memakainya membuat PostgREST membalas `42703` (undefined_column).
  Kolom `email` sudah ada sejak tabel dibuat dan itulah yang diisi RPC `create_order_with_items`
  lewat parameter `p_email`. Jangan "memperbaiki" kode mengikuti file migration itu.
- **Pesanan lama ber-email NULL.** Pesanan yang dibuat selama field email absen tak bisa dilacak
  lewat `/pesanan-saya`; halaman itu mengarahkan mereka ke pencarian by nomor invoice (`/track`).
  (Detail: [docs/checkout-flow.md](docs/checkout-flow.md) → "Email Konfirmasi Pesanan".)

**Identitas guest TERBELAH menjadi dua — disengaja, jangan disatukan tanpa memindahkan semuanya:**

| Layanan | Kunci PENCARIAN | Cookie auto-recognize |
|---|---|---|
| Pesanan Saya (`/pesanan-saya`): lacak, batalkan, ulas | **email** | `infarm_email` |
| ↳ Batalkan (sheet di halaman detail `/track`, `TrackOrderActions`) | email + **no_telepon** sebagai konfirmasi kedua | email dari cookie boleh; telepon tak pernah di-prefill |
| Badge pesanan aktif di header | dihitung dari daftar `/pesanan-saya` (email cookie) | `infarm_active_orders` |

**Sejak 2026-10-09 ketiga layanan itu SATU halaman** (`/pesanan-saya`, komponen
`components/pesanan-saya/*`): cari email sekali → daftar pesanan dalam tab **Aktif / Selesai** →
aksi: Beri Ulasan di kartu (`ReviewSheet`, badge kuning `brand-accent`), Lihat detail (`/track`),
dan **Batalkan hanya di halaman detail** (`TrackOrderActions` → `CancelOrderSheet`, di bawah blok
pembayaran, di atas alamat) — sengaja TIDAK di daftar supaya tombol batal tak mengajak-ajak pembeli
(keputusan pemilik 2026-10-09). Ikon akun di header langsung ke `/pesanan-saya`, tanpa dropdown. `/track-order`, `/cancel-order`, `/review` tinggal
redirect di `next.config.ts`. Keadaan ulasan tiap pesanan dihitung SERVER di
`/api/orders/track-by-email` (`lib/buyer-orders.ts` + tabel `reviews`), dan daftarnya sudah terurut:
menunggu ulasan di atas, lalu terbaru. Pola pencarian tetap: validasi + normalisasi di klien untuk
UX, lalu DIULANG di server sebagai yang otoritatif.

**Pembatalan memakai DUA identitas, dan itu disengaja.** Sheet konfirmasi meminta **email** (boleh
dari cookie) dan **no_telepon** pesanan itu, karena `/track` bisa dibuka siapa pun lewat nomor invoice. Kalau keduanya
email, konfirmasi kedua tak menambah apa pun — yang lolos pencarian otomatis lolos konfirmasi.
Dengan telepon, aksi yang tak bisa ditarik kembali itu menuntut dua data berbeda dari pesanan yang
sama. Ulasan **tidak** punya langkah ini: memberi ulasan tak merusak apa pun.

Badge pesanan aktif sengaja ditinggal di `infarm_phone`: ia cuma menghitung angka di ikon profil,
dan memindahkannya berarti pengguna lama yang hanya punya cookie telepon kehilangan badgenya.

Detail lengkap: [docs/checkout-flow.md](docs/checkout-flow.md) → "Layanan Pesanan Guest".

⚠️ **Pesanan ber-`email` NULL tak bisa ditemukan di ketiga halaman itu.** Kolom `orders.email`
baru terisi sejak field email kembali ke checkout; pesanan yang dibuat saat field itu absen tak
punya pemilik yang bisa dibuktikan lewat jalur email, jadi tak akan pernah muncul.

**Implementasi cookie keranjang (kondisi sekarang):**
- Operasi keranjang dijalankan **sisi-klien** lewat `src/lib/cart-client.ts`
  (`document.cookie`, komponen `'use client'`, reaktif via `useSyncExternalStore`)
- Tiga cookie dipakai:
  - `infarm_cart` — isi keranjang
  - `infarm_checkout` — snapshot item terpilih yang dibawa ke halaman `/checkout`
  - `infarm_checkout_promo` — snapshot promo/combo tercapai saat menuju checkout
    (tipe `CheckoutPromoSnapshot`, ditulis `setCheckoutPromo`; untuk diteruskan ke order nanti)
- Nilai cookie di-encode **base64** dari JSON (`btoa`/`atob`) agar aman dari masalah parsing
- Struktur item: `{ productId, quantity, price, comboId? }` (tipe `CartItem` di `src/types/cart.ts`).
  `comboId` terisi bila item ditambahkan sebagai bagian paket/combo dari keranjang.
- Jangan simpan data sensitif di cookie (hanya ID produk, quantity, price, comboId)
- **Rencana:** helper baca keranjang dari Server Component (`cookies()` dari `next/headers`)
  akan ditaruh di `src/lib/cart.ts` — belum dibuat.

**Cookie identitas guest (auto-recognize) — ADA DUA, berdampingan:**

| Cookie | Ditulis oleh | Dibaca di |
|---|---|---|
| `infarm_phone` | `setGuestPhone` (`src/lib/guest-phone.ts`) | tak dibaca halaman mana pun sejak 2026-10-09 (`infarm_active_orders` di modul yang sama masih dipakai badge header) |
| `infarm_email` | `setGuestEmail` (`src/lib/guest-email.ts`) | `/pesanan-saya` (`OrdersView`) |

- Keduanya ditulis setelah checkout sukses, 30 hari, plain cookie (bukan base64). Bukan data
  sensitif kritis — no. HP & email milik user sendiri di device-nya; TIDAK menyimpan
  status/alamat/isi pesanan.
- Dipakai untuk **auto-fill + auto-cari** (Opsi A): cookie ada & valid → langsung tampil pesanan
  tanpa ketik; kedaluwarsa/tak ada → input manual.
- **Cookie = sumber IDENTITAS saja; status pesanan SELALU di-fetch fresh dari server.** Jangan
  pernah menjadikannya dasar otorisasi.
- **Kenapa `infarm_phone` masih ditulis**: badge pesanan aktif kini dihitung `OrdersView` dari daftar
  email, jadi cookie telepon tak dibaca lagi. Ia dibiarkan ditulis agar `/api/orders/track-by-phone`
  (jalur telepon yang masih ada) tetap punya identitas bila suatu saat dipakai lagi.
- **Cookie TIDAK berlaku untuk langkah konfirmasi.** Di sheet pembatalan, no_telepon selalu diketik
  manual dan tak pernah di-prefill dari mana pun — kalau di-prefill, konfirmasinya berhenti
  mengonfirmasi apa pun.

**Catatan sinkronisasi "Beli Langsung" vs "Checkout":**
- Halaman `/checkout` membaca cookie **`infarm_checkout`** (bukan `infarm_cart`).
- Setiap aksi yang menuju checkout (tombol Checkout di keranjang **maupun** "Beli Langsung"
  di detail produk) WAJIB memanggil `setCheckoutItems(...)` dulu agar produk yang tampil benar.

---

## Tech Stack

- **Framework**: Next.js 16.3.4 (App Router) — bukan Pages Router
- **Language**: TypeScript (strict mode)
- **Frontend**: React 19.2, Tailwind CSS v4 (PostCSS, `@tailwindcss/postcss`)
- **Ikon**: `lucide-react`
- **Komponen UI headless**: `@headlessui/react` (v2) — dropdown/listbox aksesibel (mis. sort katalog),
  agar highlight opsi ikut tema hijau (bukan biru native `<select>`). Boleh dipakai untuk dropdown/menu
  baru; jangan tambah lib UI lain tanpa konfirmasi.
- **Chart (OMS dashboard)**: `recharts`
- **Database**: Supabase (PostgreSQL) — `@supabase/ssr` + `@supabase/supabase-js` **sudah terpasang**
- **Backend**: Next.js API Routes (Route Handlers di `src/app/api/`)
- **Package Manager**: npm

### Integrasi yang sudah terpasang (sebagian)
- **Payment gateway — Xendit ATAU Midtrans** (sejak 2026-10-21), dipilih env `PAYMENT_PROVIDER`
  (bawaan xendit). Midtrans: Snap mode redirect (`lib/midtrans/snap.ts`), notifikasi
  `POST /api/webhooks/midtrans` yang memverifikasi `signature_key` lalu membaca status TERKINI lewat
  Get Status API (`lib/midtrans/notification.ts`, `transaction.ts`), expire saat pesanan dibatalkan,
  refund dari OMS lewat endpoint yang sama `/api/oms/refunds/xendit` (cabang Midtrans). Efek bayar —
  kunci Lunas sekali, booking kurir, purchase GA4/Meta — tinggal SATU di `lib/payment-settlement.ts`,
  dipakai kedua webhook; JANGAN menyalin efek ke webhook masing-masing. Pesanan ditutup/di-refund
  lewat gateway PENERBIT tagihannya (`providerOfOrder`). ⚠️ Midtrans menolak order_id yang sudah
  pernah dipakai — satu pesanan satu tagihan; dijaga pemakaian ulang tagihan hidup di
  `/api/payments/invoice`. Token Snap tak bisa dimatikan lewat API: expire hanya menutup transaksi yang
  SUDAH dibuat (metode sudah dipilih). Bayar sandbox terbukti 2026-10-21 (QRIS → Lunas → kurir).
  Cron `expire-orders` MEMBACA status Midtrans dulu sebelum menutup pesanan Midtrans
  (`lib/midtrans/reconcile.ts`): yang sudah Settlement ditandai Lunas lewat `handlePaid`, bukan
  dibatalkan; status tak terbaca → dilewati, dicoba besok. Alasannya INV-20261021-S6W6VGX9: Settlement
  di Midtrans, PENDING di DB karena notifikasinya tak pernah terkirim (dashboard tak bisa mengirim ulang).
- **Logistik / Pengiriman**: Mengantar — search alamat + cek ongkir (proxy server, `src/lib/mengantar.ts`
  di klien), booking kurir setelah bayar (`lib/shipment-booking.ts`), slot jemput harian, sinkron resi.
- **Analytics**: Google Analytics 4 via `@next/third-parties` — dipasang lewat
  `<GoogleAnalyticsGate>` (`src/components/analytics/`) di `src/app/layout.tsx`: render kondisional
  bila `NEXT_PUBLIC_GA_ID` terisi, dan di-gate agar TIDAK aktif di area `/oms` (tak melacak admin).
  Event GA4 sisi klien (`view_item`, `add_to_cart`, `begin_checkout`, `add_shipping_info`) via
  `src/lib/analytics.ts` (plus `search` dari `HeaderSearch`, hanya untuk kata kunci FINAL — saran
  dipilih / Enter / diam 1,5 dtk — bukan tiap ketukan; `results_count` = custom metric, 0 berarti
  "dicari tapi tak ada"). Event `purchase` TIDAK dikirim dari browser: pembayaran Xendit asinkron,
  jadi ia dikirim dari webhook lewat Measurement Protocol (`src/lib/analytics-server.ts`, butuh
  `GA_API_SECRET` + kolom `orders.ga_client_id` & `orders.ga_session_id`). Keduanya dititipkan
  checkout dari cookie `_ga` dan `_ga_<measurement-id>`: `client_id` menjawab SIAPA yang membeli,
  `session_id` menjawab dari KUNJUNGAN MANA — tanpa yang kedua seluruh pendapatan mendarat di baris
  "Unassigned" laporan Akuisisi traffic (terukur 24 Sep 2026). Pesanan yang dananya SUDAH
  dikembalikan dilaporkan balik lewat event `refund` (`src/lib/ga-refund.ts`, satu event per
  pesanan dijaga kolom `orders.ga_refund_sent_at`) — detail: docs/checkout-flow.md → "Laporan
  refund ke GA4". Strategi load = `afterInteractive`
  (default @next/third-parties) — disengaja demi akurasi analytics (tak di-defer ke `lazyOnload`).
  Pembeli yang dipulangkan Xendit diberi perujuk `/checkout` toko sendiri oleh skrip inline di
  `<head>` root layout (`src/lib/ga-referrer-override.ts`) SEBELUM GA dimuat — aturan "rujukan yang
  tidak diinginkan" di GA4 (xendit.co, xen.to) sudah terpasang dan hit sudah membawa `ir=1`, tapi
  data final GA4 tetap mencatat `checkout-staging.xendit.co / referral` (terukur 12 Okt 2026).
- **Meta Pixel (iklan FB/IG)**: `<MetaPixelGate>` (`src/components/analytics/`) di root layout, hanya
  bila `NEXT_PUBLIC_META_PIXEL_ID` terisi DAN berbentuk angka (`isValidMetaPixelId`, karena nilainya
  masuk ke `<script>` inline); pengecualian path sama dengan GA (`/oms`, `/maintenance`). Gate juga
  mengirim `PageView` tiap pathname berubah — snippet Meta hanya mengirimnya sekali saat load.
  ⚠️ Event yang dikirim saat mount/hidrasi tiba SEBELUM gtag/fbq ada (keduanya `afterInteractive`):
  `sendEvent` menahannya lewat `whenReady` (coba ulang tiap 200 ms, maks. 10 dtk, per tujuan). Jangan
  kembali ke "kirim kalau ada, buang kalau tidak" — itu membuat view_item/ViewContent hilang untuk
  pengunjung yang mendarat langsung di halaman produk (terukur di production 19 Okt 2026).
  Event TIDAK dipanggil langsung dari komponen: `sendEvent` di `lib/analytics.ts` menyebarkan payload
  GA4 ke gtag DAN ke Meta lewat penerjemah murni `lib/meta-pixel.ts` (`view_item`→ViewContent,
  `add_to_cart`→AddToCart, `begin_checkout`→InitiateCheckout, `add_shipping_info`→AddPaymentInfo,
  `search`→Search; `content_ids` = `item_id` GA4). Tiap event membawa `eventID` unik untuk
  deduplikasi browser↔server. `Purchase` SENGAJA tidak ada di browser: ia dikirim dari webhook Xendit
  lewat **Conversions API** (`src/lib/meta-capi.ts`, tepat setelah purchase GA4) dengan `event_id` =
  nomor invoice, email & telepon pembeli di-hash SHA-256 setelah dinormalisasi (08xx → 62xx), plus
  cookie `_fbp`/`_fbc` yang dititipkan checkout ke `orders.meta_fbp/meta_fbc` (migration
  20261015120000, `attachAnalyticsIdentifiers` — UPDATE terpisah seperti GA). Butuh
  `META_CAPI_TOKEN`; tanpa pengenal pembeli sama sekali event dilewati. Domain Meta sudah masuk CSP
  report-only di `next.config.ts`.

### Roadmap integrasi (belum terpasang)

Auth admin real (Supabase Auth), Xendit, Vercel, GitHub — beserta seluruh pekerjaan lain yang belum
selesai, dikumpulkan di [ROADMAP.md](ROADMAP.md).

### ⚠️ Breaking Changes Next.js 16 yang Perlu Diperhatikan

- **Wajib baca dulu**: `AGENTS.md` di root + dokumentasi di `node_modules/next/dist/docs/`
  sebelum menyentuh routing, caching, atau network boundary
- **Middleware dihapus** — gunakan `proxy.ts`, bukan `middleware.ts`. **Sudah ada** di
  `src/proxy.ts` (sejajar `app/`): guard area `/oms/dashboard/*` (lihat "Auth Guard OMS")
- **Cache Components (`use cache`/PPR) BELUM diaktifkan** di `next.config.ts` (config masih kosong).
  Jadi **caching yang dipakai sekarang = klasik**: `export const revalidate` (ISR) + `unstable_cache`
  + `revalidateTag`/`revalidatePath`. Lihat bagian "Caching & Revalidasi (storefront)". Bila nanti
  Cache Components diaktifkan, wrapper `unstable_cache` di `cached-reads.ts` perlu dimigrasi ke `use cache`.
- **`revalidateTag` di Next 16.3.4 WAJIB 2 argumen**: `revalidateTag(tag, 'max')` (`'max'` =
  stale-while-revalidate, rekomendasi resmi). Memanggil dengan 1 argumen = error TypeScript.
- **Turbopack aktif by default** — tidak perlu flag `--turbo`

**Jangan tambahkan library berikut tanpa diminta:**
- Redux atau state library global lain (gunakan Zustand atau React Context)
- styled-components, Emotion (gunakan Tailwind CSS)
- Axios (gunakan native `fetch`)
- Material UI, Ant Design, Chakra UI

---

## Bash Commands

```bash
npm run dev          # Jalankan dev server Next.js (Turbopack aktif by default)
npm run build        # Build production
npm run start        # Jalankan production server lokal
npm run lint         # ESLint
```

> Catatan: script `typecheck` dan `test` belum dikonfigurasi di `package.json`.
> Untuk cek tipe manual: `npx tsc --noEmit`.

---

## Project Structure

Seluruh kode aplikasi berada di bawah `src/`.

```
src/
├── app/                          # Next.js App Router
│   ├── (store)/                  # Route group: halaman publik ber-AppBar
│   │   ├── layout.tsx
│   │   ├── page.tsx              # Homepage (Hero + HeroStats count-up, ValueProp, kategori, terlaris)
│   │   ├── products/page.tsx     # Katalog produk (ProductCatalog: sidebar filter desktop + sheet mobile)
│   │   └── produk/[id]/page.tsx  # Detail produk
│   ├── keranjang/page.tsx        # Halaman keranjang (data dari cookie)
│   ├── checkout/
│   │   ├── page.tsx              # Guest checkout
│   │   └── success/page.tsx      # Pesanan Berhasil (2 kolom di lg+, + tombol batalkan pesanan)
│   ├── order-cancellation/page.tsx  # Pembatalan pesanan Guest (token-protected, dari link email/sukses)
│   ├── (review/, track-order/, cancel-order/ DIHAPUS 2026-10-09 → redirect ke /pesanan-saya, lihat next.config.ts)
│   │                             #   (ReviewForm.tsx/ReviewProductCard.tsx = flow invoice lama, kini dead code)
│   ├── track/page.tsx            # Lacak pesanan by NOMOR INVOICE (dipakai untuk detail timeline ?order=)
│   ├── pesanan-saya/page.tsx     # "Pesanan Saya" TERPADU: cari by EMAIL → tab Aktif/Selesai → batalkan & ulas di kartu (components/pesanan-saya/*)
│   ├── privacy-policy/page.tsx   # Kebijakan Privasi (statis, LegalPageShell) — NONAKTIF (404),
│   │                             #   kode utuh; tuas LEGAL_PAGES_ENABLED di lib/data/legal.ts
│   ├── terms-and-conditions/page.tsx  # Syarat & Ketentuan (idem — NONAKTIF, kode utuh)
│   ├── dev/email-preview/        # Preview template email (route handler, isi placeholder data contoh)
│   ├── oms/                      # OMS / back office
│   │   ├── login/page.tsx
│   │   └── dashboard/            # dashboard, products (+upload), orders, reviews, pengaturan,
│   │       │                     #   gudang (Daftar Gudang + /stok Kelola Stok + /riwayat Riwayat
│   │       │                     #   Mutasi), paket-combo (+baru, [id]/edit),
│   │       │                     #   promosi (+baru, [id]/edit)
│   ├── api/                      # Route Handlers (runtime nodejs)
│   │   ├── products/             # create | update | delete | bulk (aksi massal OMS) | list |
│   │   │                         #   check-sku | best-selling |
│   │   │                         #   sales-count | best-selling-catalog | search (autocomplete) | by-ids (resolve keranjang)
│   │   ├── orders/               # create | list (filter tanggal/kurir/pembayaran/status/gudang +
│   │   │                         #   sort + opsi dropdown; sumber tabel & CSV OMS) | get | cancel (GET+PATCH token) |
│   │   │                         #   track-by-phone | track-by-email (lacak by email) | verify-cancel | cancel-by-phone (batalkan by no_telepon)
│   │   ├── reviews/              # create (invoice) | list | reply | visibility | reviewed |
│   │   │                         #   reviewable-by-email | create-by-email (review terverifikasi via EMAIL; nama penulis diisi server)
│   │   │                         #   reviewable-by-phone | create-by-phone (jalur no_telepon lama, masih hidup)
│   │   ├── combos/              # create | update | delete | toggle | list | active (storefront)
│   │   ├── promotions/          # create | update | delete | toggle | list | active (storefront)
│   │   ├── warehouses/         # list | create | update | set-default | toggle | delete | stock |
│   │   │                        #   stock/matrix (matrix produk×gudang) | stock/set (tulis 1 sel)
│   │   │                        #   (SEMUA admin-only — memuat origin id & koordinat gudang)
│   │   ├── stock-mutations/    # list (riwayat mutasi stok, admin-only)
│   │   ├── cron/                   # mengantar-pickup (GET, dipicu Vercel Cron, guard CRON_SECRET)
│   │   ├── dev/                    # simulate-payment (DEV-ONLY: NODE_ENV + requireAdmin)
│   │   └── mengantar/              # address/search (CORS-blocked → proxied) |
│   │                               #   shipping/estimate (1 gudang) | shipping/options (POST,
│   │                               #   perbandingan ongkir semua gudang → titik rate limit)
│   ├── layout.tsx                # Root layout (Montserrat + Geist Sans/Mono, metadata)
│   └── globals.css               # Tailwind v4 + @config tailwind.config.ts + token font & base h1–h4
├── components/
│   ├── home/                     # Homepage: HeroSection (dual-image bg + CTA), HeroStats (3 indicator
│   │                             #   box + count-up native), ValuePropositionBanner (grid desktop/carousel
│   │                             #   mobile), CategoryGrid (foto latar per kategori), StoreBanner (banner toko
│   │                             #   mitra AZKO/Trubus), BestSellingProducts.
│   │                             #   (HeroSearchBar DIHAPUS — search kini di header)
│   ├── product/                  # ProductCard (harga hijau + coret inline + rating|terjual),
│   │                             #   ProductCatalog (filter lengkap: sidebar/sheet, multi-kategori, harga,
│   │                             #   sort Listbox HeadlessUI), ProductImageSlider, ProductInfo,
│   │                             #   ProductDescription (client, lipat 5 baris + "Lihat Selengkapnya"),
│   │                             #   StickyBuyBar (mengambang < lg, statis di lg+ bawah deskripsi),
│   │                             #   TrackProductView. (CategoryFilterTabs DIHAPUS)
│   ├── cart/                     # Keranjang: CartHeader (teks putih), CartItemRow & CartCheckoutBar
│   │                             #   (checkbox custom: box putih border, centang putih di box hijau),
│   │                             #   CartPromoList, CartRecentlyViewed ("Dilihat Sebelumnya"), dll
│   ├── checkout/                 # AddressForm, AddressSearchCombobox, ShippingOptions (bottom sheet
│   │                             #   cek ongkir), PaymentModal, BottomSheet, OrderSummary, dll
│   ├── order-cancellation/       # OrderCancellationView (client)
│   ├── pesanan-saya/             # OrdersView (daftar + tab), OrderCard, CancelOrderSheet, ReviewSheet, HoneypotField
│   ├── track/                    # Komponen pelacakan (TrackSearchForm, ShippingStepper,
│   │                             #   OrderItemsCard = kartu produk dipesan)
│   ├── oms/                      # Sidebar (mendukung sub-menu), header, ComboForm,
│   │                             #   PromotionForm, GudangTabs (sub-nav area Gudang),
│   │                             #   WarehouseStockFields (input stok awal — HANYA form Tambah Produk),
│   │                             #   RevenueChart (stacked bar pendapatan + tampilan tabel),
│   │                             #   DashboardPeriodFilter (toggle periode dashboard)
│   │                             #   pengaturan/ (satu berkas per seksi halaman Pengaturan + SettingCard)
│   │                             #   (SalesChart DIHAPUS — datanya dummy)
│   └── ui/                       # UI generik: AppBar (menu+logo+HeaderSearch tengah+cart/profil),
│                                 #   MenuDrawer (drawer kiri: nav+kategori), ProfileIconLink
│                                 #   (ikon akun → dropdown layanan pesanan desktop / hub mobile), HeaderSearch
│                                 #   (search persisten: inline desktop, overlay mobile), FloatingWhatsApp
├── lib/
│   ├── cart-client.ts            # Helper keranjang sisi-klien (cookie base64) + addComboToCart + removeComboFromCart + snapshot promo + clearCart
│   ├── guest-phone.ts            # Cookie client no_telepon (infarm_phone) — badge pesanan aktif saja
│   ├── guest-email.ts            # Cookie client email (infarm_email) — auto-recognize track/cancel/review
│   ├── recently-viewed.ts        # Riwayat "pernah dilihat" (guest, localStorage, maks 10)
│   ├── promo-cart.ts             # Helper murni: progres/hadiah promo + relevansi & alokasi harga combo (keranjang)
│   ├── product-validation.ts     # Validasi form produk (SKU, nama, kategori, harga jual/asli, stok, berat, deskripsi, foto)
│   ├── product-image-validation.ts # SERVER-ONLY: whitelist tipe + magic bytes + batas ukuran data-URL gambar (SEC-019)
│   ├── review-validation.ts      # Batas panjang komentar & nama penulis ulasan — dipakai server & client (SEC-042)
│   ├── email-template.ts         # SATU PINTU isi placeholder {{key}} template email + escape HTML (SEC-027)
│   ├── oms-redirect.ts           # sanitizeOmsRedirect — modul BEBAS SECRET, satu-satunya bagian alur sesi OMS yang boleh diimpor client (SEC-016)
│   ├── warehouse.ts              # SATU pintu pergudangan: mode (DB), resolve gudang (fallback),
│   │                             #   stok efektif, origin id (server-only; TANPA jarak/Haversine)
│   ├── warehouse-shipping.ts     # Perbandingan ongkir riil antar gudang (paralel + cache 10 mnt)
│   ├── mengantar-estimate.ts     # Pemetaan respons estimasi Mengantar (dipakai client & server)
│   ├── mengantar-host.ts         # SATU pintu host Mengantar (MENGANTAR_BASE_URL) — ongkir+time+order
│   ├── shipping-weight.ts        # SATU pintu berat kirim: gram (DB) -> kilogram (Mengantar), murni
│   ├── pickup-schedule.ts        # Aturan jadwal pickup: hari kerja, libur, jam jemput & cutoff (bawaan 17/15, diatur di OMS), tanggal efektif (murni)
│   ├── mengantar-pickup.ts       # SATU pintu time_id pickup: POST /time + tabel harian (server-only)
│   ├── mengantar-shipment.ts     # SATU pintu booking kurir J&T: POST /order (server-only)
│   ├── shipment-booking.ts       # Orkestrasi booking setelah bayar sukses + catat hasil/kegagalan
│   ├── stock-audit.ts            # SATU pintu pencatatan riwayat stok → stock_mutations (server-only)
│   ├── warehouse-validation.ts   # Validasi form gudang (nama, origin id 24 hex, lat/long berpasangan)
│   ├── dashboard-period.ts       # Periode & granularity Dashboard OMS (murni, zona WIB)
│   ├── dashboard-revenue.ts      # Klasifikasi & agregasi pendapatan per status (murni) + palet
│   ├── format.ts                 # Util format: formatRupiah + formatSold (mis. 523 → "500+")
│   ├── phone.ts                  # Validasi & normalisasi no. telepon ID (checkout)
│   ├── email.ts                  # Validasi & normalisasi email (checkout + lacak pesanan)
│   ├── checkout-validation.ts    # Validasi field alamat (nama/telepon/email/alamat) → status tombol "Bayar Sekarang"
│   ├── combo-validation.ts       # Validasi server payload combo
│   ├── promotion-validation.ts   # Validasi server payload promo
│   ├── mengantar.ts              # Client: search alamat (via proxy) + cek ongkir (fetch langsung)
│   ├── order-token.ts            # Token HMAC tautan pembatalan: exp 7 hari + nonce (server-only)
│   ├── server-secret.ts          # SATU pintu secret HMAC dari env; production fail-fast bila kosong
│   ├── supabase/                 # Client Supabase: server.ts (admin/SSR/publik); tanpa client browser
│   ├── mock-db/                  # Akses data Supabase: products, orders, reviews, combos, promotions,
│   │                             #   admins, variants, settings (store_settings key-value),
│   │                             #   warehouses (gudang + stok per gudang),
│   │                             #   stock-mutations (riwayat stok), pickup (jadwal pickup harian)
│   │                             #   — server only
│   │                             #   + cached-reads.ts (wrapper unstable_cache storefront: revalidate 30s + tags)
│   │                             #   orders.ts = PINTU TUNGGAL pesanan (re-export); isinya di orders-shared/
│   │                             #   -read/-write/-shipment/-refund/-sales. Pemanggil selalu impor orders.ts
│   └── data/                     # Dummy data tampilan pelengkap (dummy-*.ts)
├── emails/                       # Template HTML email (order-confirmation.html) — placeholder {{...}}
├── hooks/                        # use-debounce.ts, use-media-query.ts (breakpoint reaktif),
│                                 #   use-sticky-bar-height.ts (tinggi bilah bawah → CSS var --sticky-bar-h)
└── types/                        # product.ts (+ CatalogCardProduct: rating/soldCount opsional), cart, order, combo,
                                  #   promotion, warehouse (Warehouse, WarehouseStock, WarehouseMode),
                                  #   stock-mutation (StockMutation + label alasan)

# Root: next.config.ts, tailwind.config.ts, eslint.config.mjs, postcss.config.mjs,
#       tsconfig.json, AGENTS.md, CLAUDE.md, .env.local (tidak di-commit)
# scripts/migrate-data.mjs: salin DATA KATALOG (produk, varian, paket, promo, gudang, stok, store_settings)
#   dari SOURCE .env.local ke TARGET .env.migration.local — untuk mengisi project Supabase preview.
#   Pesanan, ulasan, admin_users SENGAJA tidak disalin (data pembeli & hash password). Urut FK,
#   preserve id. Jalankan: node scripts/migrate-data.mjs [--run [--replace --target=<ref target>]]
# scripts/import-produk.ts: IMPOR PRODUK MASSAL dari spreadsheet (.csv/.xlsx) + foto (folder/ZIP unduhan
#   Drive) langsung ke Supabase dari laptop admin — Vercel tak terlibat. Logika murni di
#   src/lib/product-import/ (teruji unit). Stok selalu 0 & produk disembunyikan (diisi tim gudang).
#   Jalankan: npm run impor-produk -- "<paket.zip>" [--simpan [--tampilkan]] — panduan docs/impor-produk.md
#   Foto boleh menyusul: tanpa foto → logo Infarm (/images/product-placeholder.png); foto susulan massal
#   lewat --foto-saja [--simpan] [--timpa[=SKU,…]] (hanya image_url/images produk yang sudah ada yang diubah);
#   foto dikenali dari folder per SKU ("SKU/… - Slide N.png", "… SN.png") atau nama berkas; >12 → 12 pertama (MAX_PRODUCT_IMAGES = 12).
#   Kolom opsional khusus_paket=ya → produk KHUSUS ISI PAKET (cukup SKU + berat; tak diarsipkan).
#
# BERAT PAKET (4 Nov 2026): diisi admin/tim sales (berat 1 paket utuh, termasuk kemasan), TIDAK dihitung
#   dari isinya — jangan menghidupkan lagi perhitungan Σ berat isi; itu hanya pembanding di OMS/laporan.
#
# KHUSUS ISI PAKET (products.khusus_paket, 3 Nov 2026): tak tampil & tak dijual satuan, stoknya tetap
#   dihitung paket — BEDA dengan archived (isi arsip = stok 0). Visibilitas toko WAJIB lewat
#   tampilDiToko()/bisaDibeliSatuan() di src/lib/khusus-paket.ts; jangan menulis `!p.archived` baru di
#   storefront. Rincian di docs/produk-paket.md.
# public/images/email/: aset gambar email (mis. logo-infarm.png) — lihat README di folder tsb
# public/images/categories/<slug>.(webp|jpg): foto latar tombol kategori beranda (daftar CATEGORY_IMAGES di src/lib/home-images.ts)
# public/images/icons/{cart,user}.png: ikon UI header (512px, PUTIH, transparan — latar header hijau)
# public/images/couriers/<kode-kurir>.png: logo kurir di checkout (mis. jt.png). Nama file = kode
#   kurir dari respons Mengantar huruf kecil; peta di src/lib/courier-logo.ts. BERWARNA (kotaknya
#   selalu putih), transparan, bujur sangkar. Belum ada file → jatuh ke ikon truk. Lihat README
#   di folder tsb
# public/images/value-props/<slug>.png: ikon 4 keunggulan beranda (512px, BERWARNA, transparan —
#   lingkaran latar #E8F5E0 terang; nama file = slug judul, lihat ValuePropositionBanner)
# public/images/banners/: banner beranda (1080×400, dipakai StoreBanner di bawah Kategori Produk)
# public/images/hero-background(.webp) + hero-background-mobile.(jpg|webp|png): bg hero art-direction
#   (desktop landscape 16:9 / mobile portrait 9:16; daftar HERO_IMAGES di src/lib/home-images.ts,
#   mobile kosong → desktop; foto baru WAJIB didaftarkan, dijaga tests/unit/home-images.test.ts)
# supabase/: migrations/ (SQL, sumber kebenaran skema) + README.md (cara apply via Dashboard)
```

> Folder berikut **belum ada**: `src/lib/cart.ts`, `src/lib/fetcher.ts`. (`src/lib/xendit/`,
> `src/lib/midtrans/`, `src/app/api/webhooks/`, dan `src/proxy.ts` sudah ada.)
> Catatan: logika Mengantar memakai **file** `src/lib/mengantar.ts` (bukan folder `src/lib/mengantar/`).

---

## Code Style

- Gunakan **ES modules** (`import/export`), bukan CommonJS (`require`)
- Import dengan alias `@/...` (root = `src/`), mis. `import { addToCart } from '@/lib/cart-client'`
- **TypeScript strict mode** — hindari `any`, gunakan type eksplisit
- Nama file: `kebab-case.ts`, komponen: `PascalCase.tsx`
- Fungsi & variabel: `camelCase`; konstanta global: `UPPER_SNAKE_CASE`
- Indentasi: 2 spasi
- Gunakan **Server Components** by default; tambahkan `'use client'` hanya jika benar-benar perlu
  (interaksi browser, state, event, cookie sisi-klien)

---

## Komentar Kode

Tulis komentar untuk memudahkan maintenance. Ikuti aturan berikut:

- **Setiap file** — komentar singkat di baris pertama menjelaskan tujuan file
  ```ts
  // src/lib/cart-client.ts
  // Helper sisi-klien untuk membaca/menulis cookie keranjang dari browser
  ```

- **Setiap fungsi/komponen yang di-export** — jelaskan apa yang dilakukan, bukan bagaimana
  ```ts
  // Menambahkan item ke keranjang dan menyimpannya kembali ke cookie
  export function addToCart(item: CartItem): CartItem[] {}
  ```

- **Logic yang tidak langsung jelas** — beri komentar kenapa, bukan apa
  ```ts
  // Cookie di-encode base64 karena nilai JSON mentah bisa bikin error parsing di sebagian browser
  document.cookie = `${name}=${btoa(binary)}; path=/; SameSite=Lax`
  ```

- **Setiap section dalam file panjang** — gunakan komentar pemisah
  ```ts
  // === Baca Cookie ===
  // === Tulis Cookie ===
  // === Kalkulasi Total ===
  ```

- **Jangan** tulis komentar redundan yang mengulang nama fungsi

---

## Data & State

### Produk, Order, Review (Supabase)
- Semua akses data lewat fungsi di `src/lib/mock-db/{products,orders,reviews}.ts`
  — **server only** karena memakai `createAdminClient()` (service_role, menembus RLS)
- UI mengakses lewat API Routes, mis. `GET /api/products/list`,
  `GET /api/orders/get`, `PATCH /api/orders/cancel`, `POST /api/reviews/create`
- Skema tabel = migration di `supabase/migrations/` (snake_case di DB ↔ camelCase di app,
  dipetakan oleh fungsi `rowTo*` di tiap file mock-db)
- **Jangan** memanggil `createAdminClient()` dari komponen `'use client'` — server only

### Dummy data tampilan (dipakai terbatas)
- **Katalog `/products` kini PURE produk OMS** (Supabase) — dummy TIDAK lagi digabung di katalog
  maupun section "Produk Terlaris" homepage.
- `src/lib/data/dummy-*.ts` masih dipakai sebagai: **fallback** detail produk
  (`dummy-product-details`, bila id bukan produk OMS) dan sebagai
  peta pelengkap saat me-resolve item cookie di keranjang/checkout (produk OMS didahulukan;
  yang diarsipkan dibuang).

### Keranjang (cookie-based)
- Semua operasi keranjang via helper di `src/lib/cart-client.ts`
- Cookie: `infarm_cart` (isi keranjang) dan `infarm_checkout` (snapshot ke checkout)
- Struktur: `CartItem[] = { productId: string, quantity: number, price: number }[]`
- Nilai cookie di-encode base64; UI lain disinkronkan lewat custom event
  (`infarm:cart-updated`, dll.)
- Jangan simpan data user atau data sensitif di cookie keranjang

---

## Caching & Revalidasi (storefront) — sudah terpasang

Cache Components (`use cache`/PPR) **belum aktif** → pakai caching klasik Next 16 (`revalidate` + `unstable_cache` + `revalidateTag`). Tujuan: halaman publik cepat (edge cache) tanpa mengorbankan kesegaran data OMS/admin.

- **ISR halaman**: `export const revalidate` di `(store)/page.tsx` (beranda), `(store)/products/page.tsx`
  (katalog), `(store)/produk/[id]/page.tsx` (detail, 30s + `generateStaticParams` return `[]` +
  `dynamicParams` agar route dinamis tetap bisa ISR). Beranda: halaman pertama "Katalog Terlaris"
  di-**render server** (bukan client-fetch) → kembali ke beranda tak flash/refetch.
- **`unstable_cache` (server-only)** di `src/lib/mock-db/cached-reads.ts` — membungkus baca Supabase
  KHUSUS storefront (revalidate 30s + tags `products`/`reviews`/`combos`/`sales`). Tanpa ini, query
  supabase-js = `fetch` no-store → memaksa halaman jadi dynamic (revalidate diabaikan).
  Fungsi: `getCachedProducts`, `getCachedProductById`, `getCachedReviewsByProduct`,
  `getCachedRatingSummary`, `getCachedRatingSummaryByProduct` (agregasi rating batch — avg+count per
  product, tag `reviews`; dipakai kartu "Produk Pilihan"), `getCachedCombos`, `getCachedSalesCountByProduct`,
  `getBestSellingCatalogPage` (kini payload sertakan `soldCount`+`rating`+`reviewCount` per kartu).
- **Cache CDN untuk API publik storefront** (`src/lib/cdn-cache.ts`, sejak 6 Okt 2026): `products/list`,
  `combos/active`, `promotions/active`, `products/best-selling-catalog`, `products/by-ids`,
  `products/search` mengirim `Cache-Control: public, max-age=0, s-maxage=60, stale-while-revalidate=60`
  lewat `publicCacheHeaders(request)`. Sebelumnya keenamnya selalu `x-vercel-cache: MISS` — setiap
  pengunjung yang sekadar melihat katalog/keranjang menjalankan fungsi. `unstable_cache` TIDAK
  menggantikan ini: ia cache data DI DALAM fungsi, fungsinya tetap dijalankan.
  **`?fresh=1` = lolos cache** (`private, no-store`): WAJIB dipakai OMS (`/api/products/list?fresh=1`)
  dan checkout saat memuat ulang promo setelah 409 `PROMO_QUOTA_EXHAUSTED` (`freshUrl()`).
  ⚠️ Sejak 20 Nov 2026 (SEC-066) `products/list?fresh=1` **khusus admin** (401 tanpa sesi) dan
  memuat katalog lengkap; `products/list` tanpa `fresh` hanya produk tampil di toko dengan field
  ringkas. `promotions/list`, `products/sales-count`, `products/check-sku` juga khusus admin.
  **Endpoint publik baru** yang isinya sama untuk semua orang → pakai `publicCacheHeaders`; yang
  bergantung sesi/cookie atau galat (4xx/5xx) → JANGAN. Cek: dua `curl -I` berturut-turut ke
  production harus MISS → HIT.
- **Foto produk = egress Supabase, bukan Vercel.** Semua `<Image>` URL Storage memakai `unoptimized`
  (tak ada `images.remotePatterns`), jadi browser mengunduh berkas asli langsung dari Supabase.
  Dua pagar yang menjaganya: Cache-Control berkas Storage **1 tahun** (`IMAGE_CACHE_SECONDS`,
  `mock-db/products.ts` — jangan diturunkan; URL per upload unik) dan katalog merender kartu
  **bertahap 20** (`PAGE_SIZE` di `ProductCatalog`). Komponen baru yang menampilkan banyak foto
  produk sekaligus → batasi jumlah kartunya, jangan render seluruh daftar.
- **PENTING — jangan blanket-cache fungsi dasar `mock-db/*`**: API OMS & `orders/create` WAJIB baca
  data FRESH (validasi stok/harga otoritatif). Storefront pakai wrapper cached; OMS/order pakai fungsi dasar.
- **Invalidasi saat mutasi**: tiap API tulis memanggil `revalidateTag(tag, 'max')` + `revalidatePath`:
  produk create/update/delete → `products`; order create/cancel → `products`+`sales` (stok/terjual);
  review create/reply/visibility → `reviews`; combo create/update/delete/toggle → `combos`.
  **Kalau nambah titik mutasi baru, WAJIB tambah `revalidateTag` yang sesuai** (kalau bolong → data basi).
- **Resolusi produk hemat**: keranjang pakai `GET /api/products/by-ids?ids=` (cached), autocomplete
  hero pakai `GET /api/products/search?q=` (cached, maks 8) — BUKAN lagi tarik seluruh katalog via
  `/api/products/list`. Storefront tak lagi memanggil `/api/products/list`; OMS memakai versi
  `?fresh=1` (khusus admin, lengkap), dan versi publiknya tinggal dipakai uji e2e checkout.
- **Storage**: upload gambar baru pakai `cacheControl: '3600'` (`mock-db/products.ts`); efek hanya untuk upload baru.
- **Catatan**: `revalidate`/`revalidateTag`/`x-vercel-cache` hanya efektif di **production Vercel**
  (bukan `next dev`). API route handler selalu `x-vercel-cache: MISS` (tak di-CDN-cache) walau data
  internalnya cached — itu normal. Baseline & hasil uji: `docs/cache-test-*.md`.

---

## Region Fungsi Vercel (`vercel.json`)

`"regions": ["syd1"]` — SYDNEY, **karena database Supabase project ini ada di Sydney**
(AWS ap-southeast-2; dipastikan 2026-09-21 dengan menyelesaikan `db.<ref>.supabase.co` ke
`2406:da1c:…` → Sydney, AU). Region fungsi WAJIB mengikuti region database, bukan mengikuti lokasi
pembeli.

── Kenapa bukan `sin1`, padahal pembeli di Indonesia ──
Di serverless, tiap pemanggilan kerap membuka koneksi BARU ke database: DNS + TCP + TLS = tiga
perjalanan bolak-balik sebelum satu query pun terkirim. Ongkos itu dibayar per query, sedangkan
jarak pembeli→fungsi hanya dibayar sekali per permintaan. `POST /api/orders/create` memanggil DB
sepuluh kali lebih berurutan, jadi kedekatan ke DB menang telak.

Terukur di endpoint satu-query (`/api/combos/active`), setelah fungsi panas:
  iad1 (Virginia) → 0,87–1,67 dtk   ·   sin1 (Singapura) → ~0,55 dtk   ·   syd1 → lihat catatan PR
Lonjakan 2–9 detik yang sesekali muncul adalah COLD START (trafik masih sepi), bukan query lambat:
Supabase sendiri menjawab dalam 2 ms (`x-envoy-upstream-service-time: 2`).

⚠️ JANGAN menyimpulkan region database dari header `CF-Ray: …-SIN`. Itu menunjukkan edge Cloudflare
terdekat dengan PENGUKUR, bukan lokasi database — kekeliruan yang sempat terjadi dan membuat region
pertama kali disetel ke Singapura.

Kalau database kelak dipindah (mis. ke Singapura supaya dekat pembeli DAN fungsi), region di sini
WAJIB ikut. Nilai yang keliru membuat seluruh aplikasi lambat tanpa satu pun galat yang terlihat.

Paket Hobby hanya boleh SATU region. Cron di berkas yang sama ikut berjalan di region ini.

### Jadwal cron (`vercel.json` → `crons`)

Vercel Cron memanggil `GET` dengan header `Authorization: Bearer $CRON_SECRET` dan **hanya di deployment
produksi** (preview tak pernah menjalankannya). Jadwal ditulis dalam **UTC**. Kalau toko pindah dari
Vercel, ketiganya wajib dibuat ulang di penjadwal pengganti (cron VPS, GitHub Actions, dll.) dengan
header yang sama — tanpa itu stok pesanan tak dibayar tak pernah kembali dan slot jemput tak terbuat.

| Path | Jadwal (UTC) | WIB | Tugas |
|---|---|---|---|
| `/api/cron/mengantar-pickup` | `0 23 * * 0-5` | 06.00 Senin–Sabtu | Buat slot penjemputan Mengantar hari itu, satu per alamat jemput; lalu booking pesanan `DEFERRED` yang sudah masuk jendela jemput (memakai saldo Mengantar) |
| `/api/cron/expire-orders` | `0 17 * * *` | 00.00 tiap hari | Tutup pesanan lewat tenggat bayar + kembalikan stok; rapikan status bayar pesanan batal; ulangi stok yang gagal kembali. Midtrans dibaca statusnya dulu |
| `/api/cron/sync-delivered` | `0 2 * * *` | 09.00 tiap hari | Tanya kurir paket mana yang sudah sampai → isi `orders.delivered_at` (hak ulasan 14 hari) |

**Paket Hobby**: tiap cron maksimal sekali sehari (jadwal lebih sering membuat deployment GAGAL) dan jamnya
bisa meleset sampai 59 menit. Karena itu `expire-orders` harian, bukan tiap jam; kembalikan ke `0 * * * *`
hanya bila akun sudah Pro.

`expire-orders` dan `sync-delivered` menerima `?dryRun=1` (laporan saja, tanpa menulis) — aman untuk
memeriksa penjadwal baru. `mengantar-pickup` TIDAK punya dry run dan membuat slot sungguhan.

---

## Supabase (sudah terpasang)

- **Client**: server `src/lib/supabase/server.ts` (`createClient` anon/SSR + `createAdminClient`
  service_role, `createPublicClient` anon untuk baca publik). Client browser (`browser.ts`) DIHAPUS
  16 Nov 2026 karena tak pernah dipakai — semua akses data lewat API Route
- **Row Level Security (RLS) wajib aktif** di semua tabel. Tabel `orders` (berisi data pribadi)
  dikunci dari publik → semua baca/tulis lewat server (`createAdminClient`)
- **Skema** dikelola lewat **migration file** di `supabase/migrations/` (sumber kebenaran).
  CLI belum dipasang di mesin ini → migration dijalankan **manual via Dashboard → SQL Editor**
  (lihat `supabase/README.md`), berurutan sesuai timestamp
- Regenerate types (saat CLI tersedia): `supabase gen types typescript --local > src/types/supabase.ts`

## Auth Guard OMS (cookie sesi bertanda tangan + tabel admin_users)

Akses `/oms/dashboard/*` dilindungi guard di **`src/proxy.ts`** (Next.js 16 Proxy, pengganti
middleware). Login diverifikasi ke **tabel Supabase `admin_users`** (bukan lagi dummy hardcode);
sesi disimpan sebagai **cookie httpOnly bertanda tangan HMAC** (bukan lagi penanda `"1"` forgeable).

- **Tabel `admin_users`**: `username` (unik), `password_hash` (scrypt, format `saltHex:hashHex`),
  `name`, `is_active`, **`role`**. RLS aktif tanpa policy publik → akses hanya server (service_role).
  Migration `supabase/migrations/20260708120000_init_admin_users.sql` (seed **nonaktif, tanpa
  password yang bisa dipakai**) & `20260814120000_add_admin_users_role.sql`.
- **Verifikasi password**: `src/lib/mock-db/admins.ts` (server-only, `node:crypto` scrypt +
  `timingSafeEqual`). `authenticateAdmin(username, password)` & `getAdminById(id)` — keduanya
  mengembalikan `AdminIdentity { id, name, role, canRefund }`. `admin_users` **tak punya kolom email**; nama
  tampilan = `name`, fallback `username`.
- **Daftar hitam kredensial bocor** (`KNOWN_COMPROMISED_HASHES` di `admins.ts`, temuan SEC-011):
  seed awal dulu ditulis lengkap dengan password DAN hash-nya di file yang ikut ter-commit. Rotasi
  di database saja tidak menutupnya — hash lama tetap hidup di riwayat Git dan di setiap backup,
  jadi satu restore sudah cukup menghidupkannya lagi. Karena itu penolakan dipasang **di jalur
  login**: `authenticateAdmin` menolak lebih dulu, sebelum password diperiksa, bila `password_hash`
  tersimpan ada di daftar. Yang disimpan **sidik jari SHA-256 dari hash-nya**, bukan hash itu
  sendiri — menaruh hash aslinya di sini sama saja memindahkan kebocoran ke berkas lain.
  Menambah entri: `node -e "console.log(require('node:crypto').createHash('sha256').update('<password_hash>').digest('hex'))"`.
  Migration `20260901120000_nonaktifkan_kredensial_admin_bocor.sql` melakukan hal setara di sisi
  data (cocokkan sidik jari → `'DISABLED'` + nonaktif), idempoten, untuk database lain/backup lama.
  **Konsekuensi yang disengaja**: akun yang masih memakai hash bocor TERKUNCI TOTAL sampai
  passwordnya dirotasi lewat SQL — satu-satunya password yang berfungsi adalah yang sudah bocor,
  jadi terkunci memang keadaan yang benar. Langkahnya ada di komentar migration `20260708120000`.
- **Peran (`role`)** — hanya DUA nilai, dijaga CHECK constraint (menambah nilai baru = ubah
  constraint juga):
  | Peran | Wewenang |
  |---|---|
  | `admin` | akses penuh, termasuk **menulis stok gudang** |
  | `staff` | boleh melihat stok & halaman OMS; **tak boleh menulis stok** |
  - `DEFAULT 'admin'` disengaja supaya akun yang sudah ada tak kehilangan akses saat migration jalan.
  - Kolom belum di-migrate (`42703`) → dianggap `'admin'`. Menambahkan sistem peran tak boleh
    mengunci admin dari pekerjaannya.
  - **Peran SELALU dibaca ulang dari DB** (`getAdminIdentity()` di `oms-guard.ts`), tidak disimpan di
    cookie sesi — menurunkan peran seseorang langsung berlaku tanpa menunggu sesinya kedaluwarsa.
  - Guard tulis stok: **`requireStockEditor()`** → `401` bila tak login, **`403`** bila peran salah
    (ia sudah login; yang kurang wewenang). Dipakai `POST /api/warehouses/stock/set`.
    `canEdit` yang dikirim endpoint matrix HANYA untuk menyembunyikan tombol — UI bukan penjagaan.
- **Izin pengembalian dana (`admin_users.boleh_refund`, 26 Nov 2026)** — TERPISAH dari peran: hanya
  akun tim FAT yang boleh refund gateway (`/api/oms/refunds/xendit`) dan menutup baris refund
  (`PATCH /api/oms/refunds`: Catat pengembalian / Tidak perlu dikembalikan). Guard
  **`requireRefunder()`** → 403 `FORBIDDEN_REFUND`; halaman Pengembalian Dana memudarkan tombolnya
  lewat `canRefund` dari `/api/oms/me`. Sengaja bukan peran baru: peran selain `admin` kena sensor
  data pembeli. Kolom belum di-migrate → tak ada yang boleh refund (gagal-tertutup). Kolom yang
  lahir belakangan dibaca lewat jalur cadangan `readAdminRow()` di `admins.ts` — urutannya menjaga
  `role` tetap terbaca bila hanya `boleh_refund` yang belum ada.
- **Token sesi**: `src/lib/oms-auth.ts` — `createSessionToken`/`verifySessionToken`
  (HMAC-SHA256 via Web Crypto, jalan di edge & node), `sanitizeOmsRedirect`,
  `OMS_SESSION_COOKIE`. Secret diambil **malas** lewat `requireServerSecret('OMS_SESSION_SECRET')`
  (`src/lib/server-secret.ts`) — **tanpa fallback**; production dengan env kosong melempar.
  Malas, bukan konstanta tingkat modul, karena berkas ini juga mengekspor `sanitizeOmsRedirect`
  yang diimpor halaman login `'use client'`.
- **Login**: `POST /api/oms/login` (runtime nodejs) — verifikasi kredensial + **rate limit tiga
  lapis** (`OMS_LOGIN_*` di `RATE_LIMITS`, lihat tabel di bawah) → set cookie sesi `httpOnly`,
  `secure` (prod), `SameSite=Lax`, `maxAge` (12 jam; 30 hari bila "Ingat Saya").
  **Hanya percobaan GAGAL yang dihitung** — login berhasil tak pernah menghabiskan jatah, jadi
  admin tak bisa mengunci dirinya sendiri.
- **Guard** (`proxy.ts`, `matcher: '/oms/dashboard/:path*'`): `verifySessionToken` cookie →
  invalid/kedaluwarsa → `307` ke `/oms/login?redirect=<tujuan asli>`. `/oms/login` tak diproteksi.
- **Akun nonaktif = sesi mati seketika** (SEC-064): `proxy.ts` dan `requireAdmin`/`requireAdminRole`
  tak cukup memeriksa tanda tangan cookie — keduanya membaca `getAdminById`, yang menolak akun
  dihapus, `is_active` bukan `true`, atau DB tak terbaca. Langkah darurat laptop hilang/karyawan
  keluar cukup menonaktifkan akun; rotasi `OMS_SESSION_SECRET` hanya bila secret-nya yang bocor.
  `getAdminId()` hanya memeriksa tanda tangan — jangan dipakai sebagai keputusan boleh/tidak.
- **Logout**: tombol "Keluar" di `Sidebar` → `POST /api/oms/logout` (hapus cookie httpOnly) +
  `router.replace('/oms/login')`.
- **Catatan**: proxy hanya menjaga **halaman** dashboard. Route handler mutasi OMS
  (`/api/products|combos|promotions|reviews/...`, `/api/orders/list`) **belum** dijaga per-endpoint
  (lihat temuan K-1 di `docs/security-audit-2026-07-08.md`) — roadmap berikutnya.
- **Roadmap**: pertimbangkan Supabase Auth penuh bila butuh peran lebih banyak/reset password.
  Belum ada UI kelola akun admin — membuat akun `staff` masih lewat SQL (`insert into admin_users`
  dengan `role = 'staff'` + `password_hash` dari `hashPassword()`).
- **Sensor data pembeli untuk `staff`** (keputusan pemilik 2026-10-13, `src/lib/oms-pii.ts`): di
  SERVER, sebelum JSON dikirim — nama & kata jalan disamarkan per kata, HP `0812****7890`, email
  `b***@domain`, `refundNote` dibuang; wilayah alamat tetap utuh. Dipasang di `/api/orders/list`,
  `/api/oms/orders/detail`, `/api/orders/update-status`, `/api/oms/refunds` GET, `/api/oms/search`,
  `/api/notifications` (nama di pesan "pesanan bermasalah"), dan tabel pesanan terbaru dashboard.
  Ekspor CSV Pesanan (semua peran) tanpa data pembeli sama sekali — satu baris per produk, lihat `lib/order-export.ts`.
  Peran selain `'admin'` SELALU tersensor; identitas tak terbaca → diperlakukan sebagai staff.
  Nama pengulas di halaman Ulasan TIDAK disensor (sudah tampil publik di toko). Aksi tulis staff
  belum dikunci selain yang memakai `requireAdminRole` — menunggu keputusan pemilik.

## Rate Limiting (anti bot / brute-force / scraping) — sudah terpasang

Semua ambang batas terkumpul di **`src/lib/rate-limit.ts`** (konstanta `RATE_LIMITS`) — ubah angka
di situ, jangan hardcode di route. Implementasi: **in-memory `Map` per-instance** (pola sama dengan
`/api/oms/login`), best-effort. **Belum terpusat lintas-instance Vercel** — kandidat migrasi ke tabel
Supabase atau Redis bila traffic/serangan naik. Helper: `enforceRateLimit(key, rule)` → `NextResponse`
429 siap-kirim atau `null`; `isOverLimit`/`recordAttempt` untuk pencatatan tertunda; `getClientIp`.
Respons limit = **HTTP 429** + pesan generik `RATE_LIMIT_MESSAGE` (tanpa membocorkan angka limit) +
header `Retry-After`. Map disapu berkala tiap 500 penulisan agar tak bocor memori.

| Aturan | Batas | Dipakai di |
|---|---|---|
| `PHONE_LOOKUP_IP` | 20 / 15 mnt / IP | `track-by-phone`, `verify-cancel`, `reviewable-by-phone` |
| `PHONE_LOOKUP_PHONE` | 15 / jam / nomor | idem (cegah serangan 1 nomor dari banyak IP) |
| `PHONE_LOOKUP_IP_PHONE_MISS` | 5 / 15 mnt / (IP+nomor) | idem — **hanya percobaan GAGAL** yang dihitung |
| `EMAIL_LOOKUP_IP` | 20 / 15 mnt / IP | `track-by-email`, `reviewable-by-email` |
| `EMAIL_LOOKUP_EMAIL` | 15 / jam / email | idem (cegah serangan 1 email dari banyak IP) |
| `EMAIL_LOOKUP_IP_MISS` | 8 / 15 mnt / **IP** | idem — **hanya percobaan GAGAL** yang dihitung (kunci sengaja bukan IP+email, lihat SEC-039 di bawah) |
| `PHONE_WRITE_IP` | 8 / 15 mnt / IP | `cancel-by-phone` |
| `PHONE_WRITE_PHONE` | 5 / jam / **pesanan** | `cancel-by-phone` (kunci = invoice), `create-by-phone` (kunci = nomor) |
| `EMAIL_WRITE_EMAIL` | 5 / jam / email | `reviews/create-by-email` |
| `CANCEL_VERIFY_ORDER_MISS` | 10 gagal / jam / **pesanan** | `verify-cancel` |
| `MENGANTAR_IP` | 40 / menit / IP | proxy search alamat & cek ongkir |
| `ORDER_CREATE_IP` | 3 / menit / IP | `POST /api/orders/create` |
| `ORDER_GET_IP` | 30 / 15 mnt / IP | `GET /api/orders/get` |
| `ORDER_GET_IP_MISS` | 10 / 15 mnt / IP | idem — **hanya invoice yang TIDAK ditemukan** yang dihitung |
| `REVIEW_CREATE_IP` | 3 / 10 mnt / IP | `reviews/create`, `create-by-phone`, **dan** `create-by-email` — satu bucket bersama, supaya bot tak bisa memecah spamnya ke tiga endpoint |
| `PAYMENT_CREATE_IP` | 6 / 5 mnt / IP | pembuatan invoice/VA Xendit — tiap panggilan menembus ke API Xendit |
| `PAYMENT_CREATE_INVOICE` | 5 / 30 mnt / nomor invoice | idem — satu pesanan tak butuh belasan VA |
| `OMS_LOGIN_IP` | 10 / 15 mnt / IP | `POST /api/oms/login` — **hanya login GAGAL** yang dihitung |
| `OMS_LOGIN_IP_USER` | 5 / 15 mnt / (IP+username) | idem — satu penyerang menebak satu akun |
| `OMS_LOGIN_USER` | 20 / jam / username | idem — **lintas IP**, menutup brute-force terdistribusi |

- **Kenapa "hanya percobaan gagal" untuk kunci IP+nomor**: penebak nomor orang lain hampir selalu
  meleset (0 pesanan / nomor tak cocok), sedangkan pemilik nomor selalu dapat hasil. Menghitung
  yang gagal saja = brute-force tetap terhenti di 5 tebakan, tapi user normal yang reload halaman
  atau mengulang pencarian nomornya sendiri **tidak pernah** kena limit.
- **⚠️ Konfirmasi pembatalan dikunci pada PESANAN, bukan pada tebakan** (`CANCEL_VERIFY_ORDER_MISS`,
  menutup SEC-038). Versi lama mengunci ember pada no_telepon yang sedang *dicoba*. Penebak
  mengganti nomor tiap percobaan, jadi ia selalu mendapat ember baru dan lapis itu tak pernah
  menyentuhnya — terukur: 14 percobaan dengan nomor berbeda lolos semua, sementara 6 percobaan
  dengan nomor sama berhenti di percobaan keenam. Pembatasnya bekerja persis untuk pola yang
  **tidak** dipakai penyerang. Yang tetap sama sepanjang serangan adalah **pesanan** yang diincar.
  - **IP sengaja TIDAK ikut jadi kunci**: penyerang yang berganti IP akan mendapat ember baru
    lagi, persis kelemahan yang ditutup. Jatah itu milik pesanannya, bukan pemanggilnya.
  - **Angkanya melawan ruang tebak sebenarnya**: `/track` menyamarkan telepon jadi `0812****7890`,
    jadi yang perlu ditebak cuma 4 digit tengah — 10.000 kemungkinan. 10 per jam ⇒ ±42 hari untuk
    menyapu seluruhnya, jauh melewati masa pesanan masih boleh dibatalkan.
  - **Tradeoff yang diterima**: penyerang bisa membakar jatah sebuah pesanan dan menunda pembatalan
    mandiri pemiliknya selama satu jam. Jalur tautan bertoken (`/order-cancellation`) tak terpengaruh.
  - Jangan mengembalikannya ke kunci per-nomor atau per-IP+nomor.
- **⚠️ Pencarian by email: ember gagal dikunci pada IP, BUKAN pada email yang ditebak**
  (`EMAIL_LOOKUP_IP_MISS`, menutup cacat pembatas laju pada SEC-039). Versi lama memakai kunci
  `{ip}:{email}` — cacat yang sama persis dengan SEC-038, hanya di jalur email: nilai yang sedang
  *ditebak* ikut menjadi bagian kunci, jadi tiap email baru mendapat ember yang masih kosong dan
  lapis ini tak pernah menyentuh siapa pun. Terukur: 12 email berbeda dulu lolos semua; sesudah
  perbaikan, 429 muncul di percobaan ke-9. Yang tetap sama sepanjang penyisiran adalah **sumber**
  permintaannya, jadi itulah kuncinya. Pemilik email asli selalu mendapat hasil, sehingga ia tak
  pernah menambah hitungan ini sama sekali.
  - Aturan umumnya, berlaku untuk seluruh tabel di atas: **kunci ember = hal yang DISERANG, bukan
    nilai yang ditebak.** Setiap kali keduanya tertukar, pembatasnya berhenti membatasi.
- **Kenapa `EMAIL_LOOKUP_*` dibuat terpisah, bukan memakai ulang `PHONE_LOOKUP_*`**: ambangnya
  memang identik hari ini (ancamannya sama — menebak identitas orang lain untuk mengintip
  pesanannya), tapi email jauh lebih mudah ditebak daripada nomor telepon (alamat kerja berpola
  `nama@perusahaan.com`). Konstanta terpisah berarti angka email bisa diturunkan tanpa ikut
  memperketat jalur telepon.
- **Catatan UX**: `REVIEW_CREATE_IP` 3/10 menit berarti pembeli yang mengulas >3 produk sekaligus
  akan tertahan. Naikkan konstanta itu bila keluhan muncul.
- **Kenapa `OMS_LOGIN_USER` (per-akun, lintas IP) wajib ada**: dua lapis pertama dikunci per-IP,
  dan IP itu murah. Tanpa lapis ketiga, penyerang cukup berganti IP (atau memakai botnet) untuk
  memperoleh jatah 5 tebakan baru berulang kali — pembatasan per-IP jadi tak membatasi apa pun bagi
  lawan yang serius. Sengaja **bukan** penguncian akun permanen: itu justru membuka penolakan
  layanan, siapa pun bisa mengunci akun admin hanya dengan sengaja salah ketik.
- **`ORDER_GET_IP_MISS` dikunci per-IP saja, bukan per (IP+invoice)** — dan itu disengaja. Kunci
  per-invoice tak berguna melawan enumerasi, sebab setiap tebakan memakai invoice yang berbeda
  sehingga selalu mendapat bucket baru. Konsekuensi yang diterima: IP yang sudah 10 kali meleset
  ikut ditolak saat membawa nomor yang BENAR selama 15 menit. Dampaknya kecil (pembeli sah jarang
  salah nomor sampai sepuluh kali) tapi kantor/warnet ber-IP bersama bisa terkena.
- **Sumber IP tak lagi memercayai `x-forwarded-for` mentah.** `getClientIp()` dulu membaca entri
  PERTAMA header itu — dan entri paling kiri ditulis oleh KLIEN, karena proxy menambahkan IP asli
  di kanan, bukan menimpanya. Penyerang cukup mengganti nilainya tiap permintaan untuk mendapat
  kunci rate-limit baru terus-menerus. Urutan sekarang: `x-vercel-forwarded-for` (header `x-vercel-*`
  dari klien dibuang di perbatasan Vercel) → `x-real-ip` → entri **TERAKHIR** `x-forwarded-for`.
  Perbaikan ada di helper bersama, jadi berlaku untuk **seluruh** aturan di tabel ini.
- Menutup temuan K-1 di `docs/security/audit-2026-07-24.md`, serta SEC-007 & SEC-010 di database
  Audit Security (Notion).


---

## Alur Pesanan, Promo & Ongkir → `docs/checkout-flow.md`

**Berat produk disimpan GRAM di `products.berat`, tapi Mengantar meminta KILOGRAM** — konversi HANYA
lewat `src/lib/shipping-weight.ts` (salah satuan = ongkir 1000× lebih mahal). Jangan membulatkan kg
sendiri (Mengantar sudah menerapkan aturan `ceil(kg − 0,3)`), dan jangan memakai nilai `weight` dari
client sebagai dasar tagihan — server menghitung ulang dari berat di DB.

**Kurir: J&T dan Shopee Express** — daftar putih `ALLOWED_COURIER_IDS` di `src/lib/mengantar-estimate.ts`,
disaring **di server**. Kode kurir: `'JT'` (kapital, tanpa `&`; `"jt"` ditolak Mengantar) dan `'spx'`
(huruf kecil), dipakai untuk cek ongkir, booking, **maupun** pembatalan penjemputan — kurir pilihan
pembeli dibaca dari `orders.nama_ekspedisi` lewat `courierIdFromLabel()`. Booking SPX belum diuji. Booking kurir dipicu setelah pembayaran sukses dan
**kegagalannya wajib ditandai** (`shipment_status='FAILED'`), jangan silent fail — uang pembeli sudah
masuk.

**Halaman `/checkout` membaca cookie `infarm_checkout`, BUKAN `infarm_cart`** — setiap aksi menuju
checkout (tombol Checkout di keranjang maupun "Beli Langsung") WAJIB memanggil `setCheckoutItems(...)`
lebih dulu. Checkout bersifat atomik lewat RPC `create_order_with_items`, dan minimum pembelian
(per produk + total belanja) **wajib dicek ulang di server**, jangan mengandalkan client.
Detail lengkap (skema `orders`, promo/combo, Mengantar, validasi checkout, pembatalan & layanan
by no. telepon, email konfirmasi, flowchart end-to-end): [docs/checkout-flow.md](docs/checkout-flow.md)

---

## Pergudangan (Gudang Cabang) → `docs/warehouse.md`

**Mode multi-gudang adalah mode resmi sistem — jangan pernah berasumsi hanya ada satu gudang.**
Jangan membaca mode, stok mentah, atau `origin_id` di luar `src/lib/warehouse.ts` (satu pintu,
server-only); pemilihan gudang memakai **perbandingan ongkir riil**, bukan jarak. Stok hanya boleh
diedit dari OMS → Gudang → Kelola Stok, dan **setiap titik tulis stok baru WAJIB ikut mencatat lewat
`src/lib/stock-audit.ts`** — kalau bolong, riwayat berbohong.
Detail lengkap: [docs/warehouse.md](docs/warehouse.md)

---

## OMS: Header, Dashboard & Halaman Produk → `docs/oms-dashboard.md`

**Pendapatan WAJIB tetap dipecah per status pembayaran** (Lunas / Pending / Dibatalkan) — order baru
`PENDING` sampai webhook gateway masuk padahal stok sudah dipotong, dan yang tak dibayar dibatalkan
cron, jadi satu angka gabungan menyesatkan. **Ambang "stok menipis" bukan konstanta**: persen per gudang dari stok terakhir diisi — baca
`getLowStockPercent()` / `readLowStockCells()` (server) atau `GET /api/settings/low-stock-percent` (client). Notifikasi header dihitung real-time (tanpa tabel
`notifications`) dan memakai polling, bukan Supabase Realtime.
Detail lengkap: [docs/oms-dashboard.md](docs/oms-dashboard.md)

---

## Halaman Storefront → `docs/storefront-pages.md`

**Patuhi skala z-index**: apa pun yang menutupi layar dan menerima klik WAJIB ≥ `z-[70]`, di atas
tombol mengambang `z-[60]` — pernah terjadi bottom-sheet `z-50` tertutup tombol WhatsApp. Halaman
baru yang punya bilah aksi bawah cukup memanggil `useStickyBarHeight`, jangan hardcode tinggi atau
daftar route di `FloatingWhatsApp`. Halaman legal sedang **dinonaktifkan** lewat satu tuas
`LEGAL_PAGES_ENABLED` — kodenya utuh, jangan dihapus.
Detail lengkap: [docs/storefront-pages.md](docs/storefront-pages.md)

---

## Brand Colors & Design System → `docs/design-system.md`

**Semua halaman wajib memakai palet brand**: hijau utama `#00843b` (`brand-primary`), background
halaman `#F5FFEF` (`brand-surface`), dan **harga jual SELALU `text-brand-primary`** (hijau, bukan
merah). **Jangan menggunakan warna biru atau ungu tanpa konfirmasi.** Heading `h1`–`h4` sudah otomatis
memakai font merek lewat `@layer base` — jangan menambahkan `font-sans` di heading (utility menang
atas base dan font merek akan luput).
Detail lengkap (palet, token Tailwind, tipografi): [docs/design-system.md](docs/design-system.md)

---

## Pekerjaan yang Belum Selesai → `ROADMAP.md`

Integrasi Xendit, booking/tracking kurir Mengantar, Supabase Auth penuh, transfer stok antar gudang,
perbaikan akurasi `aggregateSales`, dan temuan keamanan yang menunggu keputusan — semuanya
dikelompokkan per area di [ROADMAP.md](ROADMAP.md). Anotasi inline (`TODO`, "masih roadmap") tetap
ada di tempat aslinya; ROADMAP.md adalah indeks + penunjuknya.

---

## Git & GitHub Workflow

- Branch naming: `feat/nama-fitur`, `fix/nama-bug`, `chore/nama-task`
- Commit format (Conventional Commits):
  - `feat: tambah halaman keranjang dengan cookie`
  - `fix: perbaiki kalkulasi ongkir Mengantar`
- Jangan push langsung ke branch utama — gunakan PR, merge commit (bukan squash), supaya satu
  perbaikan di PR gabungan masih bisa dibatalkan sendiri
- **`master` hanya berubah lewat Pull Request yang CI-nya hijau — tanpa pengecualian, termasuk untuk
  asisten AI.** Dilarang `git push origin master`, `git commit` lalu push di `master`, force-push ke
  `master`, atau merge lokal ke `master` lalu push. Semua kerja di branch (`feat/…`, `fix/…`,
  `chore/…`), lalu PR. ⚠️ GitHub TIDAK menegakkan aturan ini untuk kita: repo private di akun gratis
  tak bisa memasang *branch protection* / *rulesets* (butuh GitHub Pro; dicek 19 Nov 2026 — itu
  sebabnya notifikasi "Protect your branch" terus muncul). Satu-satunya pagar adalah kebiasaan ini,
  jadi perlakukan sebagai aturan keras. Bila kelak pindah ke GitHub Pro/Team, pasang branch
  protection untuk `master` dan `staging`: wajib PR + status check CI hijau.

### Alur Branch: fitur → staging → master (keputusan pemilik 2026-12-16)

```
feat/… fix/… chore/…  ──PR 1──►  staging  ──PR 2──►  master
                             (preview, link tetap)   (production)
```

| PR | base (tujuan) | compare (asal) | Akibat merge |
|---|---|---|---|
| PR 1 | `staging` | branch fitur | Masuk preview staging; production tak berubah |
| PR 2 | `master` | `staging` | Rilis ke production |

- **Baca base sebelum membuat dan menekan Merge.** GitHub mengisi base dengan `master` secara bawaan;
  PR 1 wajib diganti ke `staging` (`gh pr create --base staging`). PR yang terlanjur salah: Edit di
  samping judul → ganti base.
- Branch kerja dibuat dari `master` terbaru, bukan dari `staging`, supaya tak ikut membawa fitur lain.
- **Satu fitur satu branch dan satu PR.** Hanya fitur yang sudah disetujui untuk dirilis yang boleh
  masuk `staging`, karena PR 2 membawa SELURUH isinya. Yang masih menunggu keputusan diperlihatkan
  lewat localhost atau screenshot dulu.
- Semua merge memakai "Create a merge commit", bukan squash. Jangan hapus branch `staging` setelah
  PR 2, dan jangan force-push ke `staging`.
- **Perbaikan mendesak (Jalur C)** boleh PR langsung ke `master`. Sesudahnya buat PR `master` →
  `staging` supaya staging tak tertinggal.
- **Migration**: jalankan di database preview sebelum uji staging, dan di production sebelum merge PR 2.
- Staging memakai env **Preview** Vercel (database preview, kunci sandbox). Jadwal cron tak berjalan
  di sana (uji cron dengan memanggil endpoint-nya manual), dan konfigurasi production tak ikut teruji.

**Mengeluarkan fitur yang batal dari staging (revert)**

1. Buka PR fitur yang sudah di-merge → **Revert** → pastikan base `staging` → merge PR revert itu.
   Revert menambah commit kebalikannya; riwayat lama tetap ada dan perubahan lain tak terganggu.
2. Migration tak ikut batal: bersihkan database preview terpisah, dan jangan jalankan di production.
3. Bila fitur itu kelak jadi dipakai, **revert PR revert-nya** lebih dulu, baru lanjutkan. Merge ulang
   branch lama saja tak mengembalikan kodenya, karena Git menganggapnya sudah pernah masuk.

Fitur yang hanya perlu diperbaiki tidak di-revert: perbaiki di branch yang sama, lalu PR baru ke `staging`.

**Langkah uji sebelum rilis**

1. Lokal: `npm run lint`, `npm run typecheck`, `npm run test:unit`, lalu cek tampilan di localhost.
2. PR 1 ke `staging`: CI hijau → merge → tunggu deployment staging Ready.
3. Di link staging: cek fitur yang berubah di HP dan desktop, lalu alur inti (beranda → produk →
   keranjang → checkout, dan login OMS). Bila menyentuh uang, stok, atau kurir: satu pesanan sandbox
   sampai Lunas dan resi terbit. Booking sandbox tetap ikut aturan "Panggilan API Berbayar".
4. Tim terkait menyetujui lewat link staging. Ada koreksi → kembali ke langkah 1.
5. PR 2 ke `master`: baca daftar commit-nya, pastikan tak ada fitur yang belum disetujui, migration
   production sudah jalan, dan CI hijau → merge.
6. Setelah production Ready: ulangi cek singkat di toko asli tanpa membayar, lalu catat di Notion.

### Jalur Uji & PR — Hemat Build Vercel (keputusan pemilik 2026-11-06, disesuaikan 2026-12-16)

**Sebelum mengerjakan perubahan apa pun, tentukan jalurnya dan sebutkan ke pemilik**: termasuk uji
yang mana, dan perlu PR sendiri atau tidak.

| Jalur | Berlaku untuk | Cara |
|---|---|---|
| **A. Localhost** | Tampilan, teks, data yang hanya dibaca dari DB, logika yang tercakup unit test | Commit lokal, uji di localhost + database preview. Belum perlu PR. |
| **B. Staging** | Pembelian sandbox, webhook, cron, cache/ISR/CDN, booking & riwayat kurir Mengantar | PR per fitur ke `staging`, diuji di link staging; beberapa fitur dirilis bersama lewat satu PR `staging` → `master`. |
| **C. Langsung ke `master`** | Perbaikan mendesak terkait uang atau keamanan | PR sendiri ke `master`, lalu samakan `staging`. |

- Satu perbaikan satu commit. Perubahan jalur A yang sudah lolos localhost masuk `staging` bersama
  rilis berikutnya.
- **Yang memicu build adalah push**: tiap push ke branch mana pun dan tiap merge ke `staging` = satu
  build preview, tiap merge ke `master` = satu build production. Selesaikan semua koreksi di lokal
  dulu. Push dan PR hanya bila
  pemilik meminta.
- Localhost WAJIB memakai `.env.development.local` (database preview), jangan `.env.local`
  (production). Di worktree: salin file itu dari folder utama dan jalankan `next dev --webpack`.
  `next dev` menulis ulang `AGENTS.md` — kembalikan dengan `git checkout -- AGENTS.md`, jangan ikut di-commit.
- Hasil uji localhost dicatat di Notion Daily Report; statusnya tetap In Progress dan baru Done setelah
  masuk `master`.

---

## Environment Variables

`.env.local` **wajib ada** untuk menjalankan app di lokal (Supabase sudah aktif).
Jangan di-commit (sudah diabaikan `.gitignore`). Di production, set lewat Vercel dashboard.

```
# Sudah dipakai sekarang (Supabase)
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY        # server-only (dipakai mock-db via createAdminClient)
ORDER_CANCEL_SECRET              # server-only, WAJIB DI PRODUCTION (HMAC token tautan pembatalan).
                                 # SEJAK 2026-09-01 TIDAK ADA LAGI FALLBACK. Bila kosong di
                                 # production, requireServerSecret() MELEMPAR dan jalur pembatalan
                                 # menolak melayani — disengaja: lebih baik satu endpoint mati keras
                                 # dan langsung terlihat daripada seluruh sistem menandatangani
                                 # dengan kunci yang tertulis di repo. Di dev, nilai kosong diganti
                                 # secret ACAK per proses (tautan pembatalan hangus tiap restart).
OMS_SESSION_SECRET               # server-only, WAJIB DI PRODUCTION (HMAC tanda tangan cookie sesi
                                 # OMS). Perlakuan sama persis dengan ORDER_CANCEL_SECRET di atas —
                                 # tanpa fallback. Bila kosong di production, login OMS berhenti
                                 # bekerja alih-alih memakai kunci yang bisa ditempa siapa pun.
                                 # Keduanya diambil lewat SATU PINTU src/lib/server-secret.ts.
                                 # ROTASI: nilai bawaan lama ('infarm-dev-…') sempat tertulis di
                                 # riwayat repo, jadi anggap keduanya sudah bocor dan ganti baru.

# Sudah dipakai sekarang (Mengantar — cek ongkir)
NEXT_PUBLIC_MENGANTAR_ORIGIN_ID  # _id kelurahan toko (asal pengiriman). WAJIB di-set di Vercel juga
                                 # (var NEXT_PUBLIC_* di-inline saat build → perlu redeploy)
MENGANTAR_ORIGIN_ID              # server-only, OPSIONAL; alias non-public dari var di atas (dipakai
                                 # proxy cek ongkir; bila diisi, nilainya menang & tak bocor ke bundel)
                                 # CATATAN: sejak fitur pergudangan, origin_id BERSUMBER DARI TABEL
                                 # warehouses; kedua var di atas kini hanya FALLBACK bila kolom
                                 # warehouses.mengantar_origin_id kosong.

# Sudah dipakai sekarang (Pergudangan)
# (DIHAPUS) WAREHOUSE_MODE       # Mode gudang TIDAK lagi dari env. Sumber kebenarannya baris DB
                                 # store_settings.warehouse_mode, diubah lewat toggle di OMS →
                                 # Gudang (berlaku seketika, tanpa redeploy). Jangan hidupkan
                                 # kembali env ini — dua sumber kebenaran = bug menunggu terjadi.

# Sudah dipakai sekarang (Meta Pixel — iklan Facebook/Instagram)
NEXT_PUBLIC_META_PIXEL_ID        # PUBLIC/client, OPSIONAL. Pixel ID Meta (deretan angka) dari Events
                                 # Manager akun iklan PEMILIK. Dipasang di src/app/layout.tsx via
                                 # <MetaPixelGate> hanya bila terisi & berbentuk angka; nilai lain
                                 # diabaikan (pixel tak terpasang). Set di Vercel + redeploy.
META_CAPI_TOKEN                  # server-only, OPSIONAL. Access token Conversions API (Events Manager →
                                 # pixel → Settings → Generate access token). Dipakai webhook Xendit
                                 # mengirim `Purchase` dari SERVER (src/lib/meta-capi.ts) dengan email &
                                 # telepon pembeli di-hash SHA-256 + cookie orders.meta_fbp/meta_fbc.
                                 # HANYA di Vercel Production. Kosong = Purchase ke Meta dilewati.
META_CAPI_TEST_EVENT_CODE        # server-only, OPSIONAL, HANYA saat uji. Kode dari Events Manager →
                                 # Test Events; event muncul di tab itu & tak dihitung data iklan.
                                 # WAJIB dikosongkan lagi sebelum iklan jalan.

# Sudah dipakai sekarang (Google Analytics 4)
NEXT_PUBLIC_GA_ID                # PUBLIC/client; Measurement ID GA4 (format G-XXXXXXXXXX). Dipasang di
                                 # src/app/layout.tsx via <GoogleAnalytics> (@next/third-parties). Render
                                 # kondisional — GA hanya jalan bila terisi. Set di Vercel juga + redeploy.
GA_API_SECRET                    # server-only, OPSIONAL. API secret Measurement Protocol GA4 (Admin →
                                 # Data Streams → pilih stream → Measurement Protocol API secrets).
                                 # Dipakai POST /api/webhooks/xendit untuk mengirim event `purchase`
                                 # dari SERVER — event itu tak bisa dikirim dari browser karena
                                 # VA/QRIS sering lunas berjam-jam kemudian tanpa pembeli kembali ke
                                 # halaman sukses. Kosong = event purchase dilewati diam-diam (dicatat
                                 # di log); pesanannya sendiri tidak terpengaruh sama sekali.
                                 # Dipasangkan dengan NEXT_PUBLIC_GA_ID di atas — keduanya harus ada.

# Sudah dipakai sekarang (Webhook Xendit)
XENDIT_CALLBACK_TOKEN            # ⚠️ TIDAK DIPAKAI LAGI sejak 20 Nov 2026: webhook Xendit dipensiunkan
                                 # permanen dan selalu membalas 410 (SEC-057). Catatan di bawah = sejarah.
                                 # server-only, WAJIB. Dibandingkan waktu-konstan dengan header
                                 # `x-callback-token` di POST /api/webhooks/xendit. Xendit TIDAK
                                 # menandatangani body-nya (tak ada HMAC seperti Stripe), jadi token
                                 # ini satu-satunya pembeda callback asli vs palsu. Ambil dari
                                 # Xendit Dashboard → Settings → Webhooks. Tanpa var ini endpoint
                                 # membalas 500 (bukan 401) — salah konfigurasi kita, bukan serangan.
                                 # CATATAN: dulu didokumentasikan sebagai XENDIT_WEBHOOK_TOKEN;
                                 # namanya diselaraskan ke header Xendit yang sebenarnya.

# Sudah dipakai sekarang (Jadwal pickup harian Mengantar)
MENGANTAR_BASE_URL               # server-only, WAJIB. Host API Mengantar untuk POST /time,
                                 # POST /order, DAN cek ongkir (allEstimatePublic) — satu pintu
                                 # di src/lib/mengantar-host.ts. Saat ini masih
                                 # https://sandbox.mengantar.com — GANTI ke
                                 # https://app.mengantar.com sebelum go-live.
                                 # PENTING: cek ongkir & booking WAJIB satu host. Tabel tarif
                                 # sandbox berbeda jauh dari produksi (J&T 1kg Jakarta->Jakarta:
                                 # produksi Rp8.000 vs sandbox Rp25.520) dan sandbox mengalikan
                                 # berat linear, bukan ceil(kg-0,3). Kalau host-nya beda, harga
                                 # yang DIKUTIP ke pembeli tak akan pernah cocok dengan biaya
                                 # booking. Search alamat SENGAJA tetap ke app.mengantar.com
                                 # (master data wilayah & _id identik di kedua host).
MENGANTAR_API_KEY                # server-only, WAJIB untuk POST /time & POST /order.
                                 # PERHATIAN: key ini menjadi SEGMEN PATH URL
                                 # ({BASE}/api/public/{KEY}/time), bukan header. Jadi URL-nya
                                 # rahasia — jangan pernah di-log, dan JANGAN dipakai dari
                                 # komponen klien (akan terbaca utuh di tab Network).
                                 # Cek ongkir & search alamat tetap tak butuh key.
MENGANTAR_STORE_ADDRESS_ID       # server-only, WAJIB. _id alamat gudang/toko di Mengantar (ObjectId
                                 # 24 hex) — dikirim sebagai address_id saat membuat slot pickup.
                                 # BEDA dari MENGANTAR_ORIGIN_ID (itu _id kelurahan untuk ongkir).
MENGANTAR_PICKUP_ORIGIN_ID       # server-only, OPSIONAL tapi SANGAT DISARANKAN selama akun Mengantar
                                 # hanya punya SATU alamat pickup. _id kelurahan alamat pickup itu
                                 # (mis. CENGKARENG BARAT). Bila di-set, SELURUH kutipan ongkir
                                 # memakai origin ini — bukan origin per gudang — sehingga harga yang
                                 # dilihat pembeli = harga yang benar-benar ditagih saat booking.
                                 # KENAPA PERLU: POST /order tak punya field origin; Mengantar
                                 # menagih dari pickup.address_id. Tanpa env ini pembeli bisa dikutip
                                 # tarif Surabaya lalu ditagih tarif Cengkareng — selisihnya keluar
                                 # dari saldo Mengantar tanpa jejak di tabel orders.
                                 # Dibaca HANYA oleh getQuoteOriginId() di src/lib/warehouse.ts.
                                 # Konsekuensi: semua gudang berharga sama → pemilihan gudang tak
                                 # lagi berbasis ongkir (jatuh ke gudang ber-stok, default dulu).
                                 # Cabut setelah tiap gudang punya mengantar_address_id sendiri.
MENGANTAR_PICKUP_TIME_ID         # server-only, OPSIONAL. Slot pickup STATIS dari era sebelum tabel
                                 # mengantar_daily_pickup ada. Kini hanya CADANGAN LAPIS TERAKHIR di
                                 # getTodayPickupTimeId() bila tabel kosong DAN panggilan POST /time
                                 # gagal. Jangan dijadikan sumber utama: satu id untuk selamanya
                                 # berarti semua paket terdaftar di slot penjemputan yang sama.
CRON_SECRET                      # server-only, WAJIB. Vercel otomatis menyisipkan header
                                 # `Authorization: Bearer $CRON_SECRET` saat memanggil cron bila var
                                 # ini ada. Dibandingkan waktu-konstan di
                                 # GET /api/cron/mengantar-pickup. Tanpa guard ini siapa pun yang
                                 # tahu URL-nya bisa memicu pembuatan slot pickup baru di Mengantar.
                                 # Tanpa var ini endpoint membalas 500 (bukan 401) — salah
                                 # konfigurasi kita, bukan serangan.
MENGANTAR_WEBHOOK_SECRET         # server-only, WAJIB bila Webhook URL diisi di akun Mengantar.
                                 # Webhook Secret yang muncul SETELAH Webhook URL pertama kali disimpan
                                 # (Pengaturan Akun → Integrasi → Webhook, butuh kode verifikasi email
                                 # akun). Dipakai POST /api/webhooks/mengantar memverifikasi HMAC
                                 # x-signature. Secret SANDBOX → scope Preview, secret akun asli →
                                 # scope Production (tiap akun punya secret sendiri). Kosong = endpoint
                                 # membalas 500 dan Mengantar MENJEDA webhook setelah 20 gagal — isi
                                 # env-nya SEBELUM mengisi Webhook URL. Production: URL
                                 # https://shop.infarm.co.id/api/webhooks/mengantar

NEXT_PUBLIC_SITE_URL             # PUBLIC/client, OPSIONAL. Asal URL situs (mis.
                                 # https://infarm.id) untuk menyusun success/failure redirect
                                 # Xendit. Bila kosong, endpoint menurunkannya dari header
                                 # x-forwarded-host/proto — cukup benar di Vercel. WAJIB di-set
                                 # bila memakai domain kustom di depan Vercel, kalau tidak pembeli
                                 # bisa dipulangkan ke domain *.vercel.app alih-alih domain toko.

# Sudah dipakai sekarang (Payment Sessions & Refunds Xendit — Payments API v3)
XENDIT_SECRET_KEY                # server-only, WAJIB agar pembayaran bisa dibuat. JANGAN pernah
                                 # diberi prefix NEXT_PUBLIC_ — key ini bisa membuat sesi
                                 # pembayaran, mengembalikan dana, dan membaca transaksi.
                                 # Autentikasi Xendit = HTTP Basic dengan key sebagai USERNAME dan
                                 # password KOSONG → base64("{KEY}:"), titik dua wajib ada.
                                 # Dibaca HANYA oleh xenditCredentials() di lib/xendit/config.ts.
                                 # PENJAGA LINGKUNGAN: kunci LIVE (xnd_production_…) DITOLAK bila
                                 # dijalankan di luar deployment produksi. Kunci test
                                 # (xnd_development_…) jalan di mana saja dan tak menyentuh uang
                                 # sungguhan. Format tak dikenal dianggap LIVE (menolak-dengan-aman).
                                 # Host sama untuk test & live (api.xendit.co) — yang membedakan
                                 # lingkungan adalah KUNCINYA, beda dari Mengantar yang punya host
                                 # sandbox tersendiri.
XENDIT_ALLOWED_CHANNELS          # server-only, OPSIONAL. Daftar kanal yang boleh tampil di halaman
                                 # pembayaran Xendit, dipisah koma (nilai untuk metode bayar sekarang: QRIS,SHOPEEPAY,GOPAY,OVO,
                                 # DANA,CARDS — kode dari docs.xendit.co/docs/available-payment-channels).
                                 # KOSONG = tidak dikirim =
                                 # semua kanal yang aktif di akun tampil. ⚠️ Kanal yang disebut di
                                 # sini tapi belum diaktifkan di akun membuat Xendit menolak SELURUH
                                 # sesi (INVALID_PAYMENT_CHANNEL) — checkout mati total. Isi hanya
                                 # setelah daftar kanal aktif di dashboard dipastikan.

# Midtrans (payment gateway pengganti Xendit — kode masuk 2026-10-21, AKTIF hanya bila dipilih)
PAYMENT_PROVIDER                 # server-only, OPSIONAL. 'midtrans' = tagihan BARU diterbitkan Midtrans
                                 # (Snap redirect). Kosong/nilai lain = xendit (bawaan, perilaku lama).
                                 # Pesanan lama tetap ditutup/di-refund lewat gateway PENERBITNYA
                                 # (lib/payment-provider.ts → providerOfOrder), apa pun nilai env ini.
MIDTRANS_SERVER_KEY              # server-only, WAJIB bila midtrans. Dashboard Midtrans → Settings →
                                 # Access Keys (pilih Environment yang sesuai). Juga dipakai memverifikasi
                                 # signature_key notifikasi. Client key TIDAK dibutuhkan (mode redirect).
MIDTRANS_IS_PRODUCTION           # server-only, OPSIONAL. 'true' = host production (app/api.midtrans.com,
                                 # uang sungguhan), DIBLOKIR di luar deployment produksi. Kosong = SANDBOX.
                                 # ⚠️ Lingkungan TIDAK ditebak dari awalan kunci: akun Midtrans baru memakai
                                 # kunci sandbox tanpa `SB-` (`Mid-server-…`) — menebaknya membuat kunci
                                 # sandbox terkirim ke host production → 401 (terukur 2026-10-21).
APP_ENV                          # server-only, OPSIONAL — HANYA untuk hosting di LUAR Vercel (VPS,
                                 # Docker). 'production' | 'preview' | 'development'. Di Vercel diabaikan
                                 # (VERCEL_ENV menang). Kosong di luar Vercel = 'development': panggilan
                                 # tulis berbayar ke host/kunci PRODUKSI ditolak. WAJIB 'production' bila
                                 # toko kelak di-host sendiri. Dibaca HANYA oleh src/lib/deployment-env.ts.
MIDTRANS_ENABLED_PAYMENTS        # server-only, OPSIONAL. Kode `enabled_payments` dipisah koma. Nilai sesuai
                                 # keputusan 2026-11-20, + BSI & SeaBank 2026-11-23 (QRIS, e-wallet, VA —
                                 # TANPA kartu kredit); dipasang di Preview 23 Nov:
                                 #   other_qris,gopay,shopeepay,ovo,dana,bca_va,bni_va,bri_va,echannel,permata_va,cimb_va,bsi_va,seabank_va
                                 # (echannel = Mandiri Bill). Di production isi HANYA metode yang sudah
                                 # aktif di akun Midtrans production. Cek hasilnya di OMS → Pengaturan →
                                 # Koneksi (metode di luar kesepakatan tampil merah).
                                 # KOSONG = semua metode yang aktif di akun tampil. Set di Production &
                                 # Preview lalu redeploy; tagihan lama tetap memuat daftar saat dibuat.
                                 # Dashboard Midtrans → Settings → Configuration → Payment Notification URL:
                                 #   https://shop.infarm.co.id/api/webhooks/midtrans
                                 # Deployment PREVIEW (deploymentEnv()=preview, kunci sandbox) mengirim header
                                 # X-Override-Notification = <preview>/api/webhooks/midtrans per transaksi
                                 # (lib/midtrans/snap.ts previewNotificationUrl), jadi notifikasi pesanan
                                 # preview masuk ke preview itu sendiri, bukan ke production. Preview
                                 # dilindungi Vercel Authentication → aktifkan "Protection Bypass for
                                 # Automation" (VERCEL_AUTOMATION_BYPASS_SECRET otomatis ikut di URL).
```

> **Metode bayar yang dipakai (keputusan 2026-11-20, dikonfirmasi tertulis tim marketing; menggantikan
> keputusan 2026-10-21):** **QRIS**; e-wallet **GoPay, ShopeePay, OVO, DANA**; dan **Virtual Account**
> (BCA, BNI, BRI, Mandiri, Permata, CIMB, BSI, SeaBank — BSI & SeaBank ditambahkan 2026-11-23 sesuai
> pengajuan aktivasi di akun Midtrans production). **Kartu kredit**, direct debit, gerai retail, dan
> paylater TIDAK dipakai. Di Midtrans yang tampil diatur env
> `MIDTRANS_ENABLED_PAYMENTS` (kode `enabled_payments`, lihat env di bawah); di Xendit lewat
> `XENDIT_ALLOWED_CHANNELS`.
> ⚠️ **VA tidak bisa direfund lewat API** (Xendit maupun Midtrans — refund Midtrans hanya kartu,
> GoPay, ShopeePay, DANA, OVO, QRIS, Kredivo, Akulaku). OMS memblokir tombol refund otomatis untuk VA;
> pengembaliannya transfer manual ke rekening pembeli lalu dicatat lewat "Catat pengembalian" — CS
> perlu meminta nomor rekening. Karena itu pembatalan pesanan VA yang BELUM dibayar wajib menutup
> tagihannya (expire), supaya uang tak terlanjur masuk.

> **Xendit memakai Payments API v3 (Payment Sessions + Refunds) sejak 2026-09-28.** Invoice API v2
> dan eWallets API dilepas karena digolongkan legacy oleh Xendit (biaya USD 250/bulan mulai
> 1 Okt 2026). Path endpoint lokal (`/api/payments/invoice`) dan kolom DB (`id_transaksi`,
> `invoice_url`) sengaja dipertahankan. Detail & daftar UNVERIFIED: [docs/checkout-flow.md](docs/checkout-flow.md)
> → "Pembayaran Xendit — Payment Sessions".

> Cara dapat `NEXT_PUBLIC_MENGANTAR_ORIGIN_ID`: panggil endpoint search alamat Mengantar dengan
> nama kelurahan toko, ambil `_id` yang cocok. Jangan hardcode di kode.

---

## ⛔ Panggilan API Berbayar — WAJIB Konfirmasi Pemilik Proyek

**Jangan pernah memanggil endpoint pihak ketiga yang menghabiskan uang atau menerbitkan dokumen
nyata tanpa persetujuan eksplisit pemilik proyek lebih dulu.** Ini berlaku untuk siapa pun/apa pun
yang bekerja di repo ini, termasuk asisten AI.

Yang termasuk **panggilan TULIS berbayar**:

| Panggilan | Akibatnya |
|---|---|
| `POST {host}/api/public/{KEY}/order` | Memotong saldo Mengantar + menerbitkan resi nyata |
| `POST {host}/api/public/{KEY}/time` | Membuat slot penjemputan di akun Mengantar |
| `POST {host}/api/public/{KEY}/order/pay-unpaid` | Membayar pesanan Belum Dibayar (saldo kurang saat booking) = memotong saldo + menerbitkan resi. Dipakai tombol admin OMS "Bayar & terbitkan resi" (sejak 4 Des 2026); tak pernah membuat pesanan baru, batch lunas dilewati |
| `DELETE {host}/api/public/{KEY}/order` | Menghapus pengiriman di Mengantar. Tak menagih, tapi **permanen** dan resinya ikut mati |
| `DELETE {host}/api/public/{KEY}/batch` | Sama, untuk satu batch sekaligus |
| `POST /api/dev/simulate-payment` | Menandai LUNAS lalu **memicu booking kurir** — sama mahalnya dengan pembayaran sungguhan |
| Xendit `api.xendit.co` | Membuat invoice/charge = uang sungguhan |

> **Koreksi 2026-09-09.** Baris `POST /order` di atas dulu berbunyi *"Tak bisa dibatalkan dari sisi
> kita"*. **Itu keliru** — Mengantar menyediakan `DELETE /order`, dan dokumentasinya sudah ada sejak
> awal. Kekeliruan itu sempat menjadi dasar untuk menyerah pada satu celah nyata: `docs/checkout-flow.md`
> menyebut pembatalan penjemputan sebagai "langkah yang tidak punya jaring pengaman" justru karena
> mengutip kalimat ini. Bila menemukan klaim "tak bisa dilakukan" tentang API pihak ketiga di repo
> ini, periksa dokumentasinya lebih dulu sebelum membangun penanganan manual di atasnya.
>
> Yang **belum** dipastikan: sampai kapan Mengantar masih menerima penghapusan (setelah paket
> dijemput kurir, kemungkinan ditolak) dan apakah saldonya dikembalikan. Dokumentasi diam soal
> keduanya untuk J&T. Karena itu `DELETE` tetap masuk daftar wajib-konfirmasi di atas.

Yang **bebas dipanggil** (gratis, tanpa API key, tanpa efek samping): cek ongkir
`allEstimatePublic`, search alamat `/api/public/test/address/search`, seluruh endpoint lokal
`/api/...` milik app ini yang hanya membaca, dan pelacakan
`GET {host}/api/public/{KEY}/order?tracking_id=` — `GET` pada path itu adalah operasi BACA, hanya
saja hook `guard-paid-api.cjs` ikut memblokirnya karena mencocokkan path tanpa melihat method.

**Verifikasi kontrak API dilakukan dengan MEMBACA** — kode, dokumen, respons yang sudah pernah
tercatat di `docs/` — **bukan** dengan memanggil endpoint berbayar berulang kali sampai bentuknya
ketemu. Kalau memang harus memanggil: jelaskan dulu apa yang akan dipanggil dan berapa biayanya,
lalu biarkan pemilik proyek yang menjalankannya.

**Latar belakang (kenapa aturan ini ada):** saat integrasi booking kurir dikerjakan, verifikasi
kontrak API dijalankan dengan 4 kali booking sungguhan ke sandbox tanpa bertanya lebih dulu.
Saldo terpotong oleh kiriman uji yang **bercampur** dengan pengujian pemilik proyek, dan dashboard
Mengantar tak punya penanda apa pun untuk membedakan keduanya — angka yang terpotong jadi tak bisa
dijelaskan. Di sandbox itu kerugian yang bisa ditoleransi. Dengan kunci produksi, itu uang nyata
dan paket nyata yang akan dijemput kurir.

### Tiga lapis penegaknya (jangan dilemahkan tanpa diminta)

1. **Penjaga lingkungan** — `mengantarWriteHost()` di `src/lib/mengantar-host.ts`. Host PRODUKSI
   Mengantar hanya boleh ditulis dari deployment produksi (`isProductionDeployment()` di
   `src/lib/deployment-env.ts`: `NODE_ENV=production` DAN `VERCEL_ENV=production`, atau di luar
   Vercel `APP_ENV=production`). Penjaga Xendit & Midtrans memakai fungsi yang sama. SETIAP titik `POST /order` / `POST /time` **wajib** lewat fungsi ini; membaca
   `MENGANTAR_BASE_URL` langsung untuk panggilan tulis = memutar balik penjaganya.
   **Sengaja tanpa jalan pintas** — tuas "izinkan sekali ini" selalu berakhir menyala di tempat
   yang salah. Mau menguji booking? Sandbox di lokal, atau di deployment produksi sungguhan.
2. **Hook blokir** — `.claude/hooks/guard-paid-api.cjs` (terdaftar sebagai `PreToolUse` di
   `.claude/settings.json`). Memblokir perintah shell yang menyentuh endpoint berbayar, **termasuk
   yang disembunyikan di dalam file skrip** (hook ikut membaca isi file yang disebut di perintah).
   Jangan mencari jalan lain untuk melewatinya — mengganti nama file, merangkai perintah, atau
   menyamarkan URL melanggar maksud aturannya.
3. **Kunci produksi tidak disimpan di mesin lokal** — `MENGANTAR_API_KEY` & `XENDIT_SECRET_KEY`
   produksi HANYA di environment variable Vercel, tidak pernah di `.env.local`. Ini lapisan
   terkuat: tanpa kredensial produksi di lokal, tak ada cara menghabiskan uang sungguhan dari sini.

**Lubang `next start` lokal sudah DITUTUP (16 Nov 2026).** Dulu `npm run build && npm run start` di
laptop (NODE_ENV production, tanpa VERCEL_ENV) dianggap produksi dan boleh menulis ke host produksi.
Sekarang bawaannya MENOLAK: di luar Vercel sebuah mesin hanya dianggap produksi bila operatornya
menulis `APP_ENV=production`. Di Vercel, `VERCEL_ENV` selalu menang — `APP_ENV=production` yang ikut
terwariskan ke preview tak mengubahnya jadi produksi. Kekhawatiran lama ("booking gagal senyap di
VPS") tak terjadi: produksi VPS yang lupa `APP_ENV` mendapat booking `FAILED` beserta alasannya di
OMS dan penerbitan tagihan yang menolak dengan pesan jelas. Lapis 3 tetap berlaku.

---

## Security Rules

- **Jangan expose** `SUPABASE_SERVICE_ROLE_KEY`, `XENDIT_SECRET_KEY`, atau `MENGANTAR_API_KEY` di frontend
- Semua logic sensitif (pricing, stock update, payment) harus di Server Components, API Routes, atau Edge Functions
- `createAdminClient()` (service_role, menembus RLS) hanya dari server (API Route / Server Component) —
  jangan dari komponen klien. Browser pakai anon key + RLS
- Validasi input & **status order** di sisi server, bukan hanya frontend
  (mis. pembatalan: status dicek ulang di `PATCH /api/orders/cancel`, bukan percaya UI)
- Tautan aksi guest (pembatalan) wajib diverifikasi token (`verifyCancelToken`) sebelum diproses.
  Token kini berformat `exp.nonce.signature` dengan masa berlaku **7 hari yang ikut ditandatangani**
  — jangan "menyederhanakannya" kembali ke HMAC(orderId) polos: itu membuat tautan berlaku selamanya
  dan satu-satunya cara mencabutnya adalah merotasi secret, yang sekaligus mematikan token seluruh
  pesanan lain. Format lama sengaja DITOLAK, bukan diterima demi kompatibilitas.
- **`orders.nomor_invoice` (INV-…) WAJIB tetap acak — jangan diganti nomor berurutan.** Nomor itu
  kunci pembeli membuka pesanannya di `/track`; nomor berurutan bisa ditebak (00389 → 00390) untuk
  mengintip pesanan orang lain, dan nomornya juga sudah tercatat di Midtrans, Mengantar, dan email.
  Kebutuhan nomor urut untuk pembukuan dipenuhi kolom TERPISAH `orders.nomor_invoice_fat`
  (SI.WEB.YYYY.MM.NNNNN, diberi saat Lunas, tak pernah ditampilkan ke pembeli) — migration 20261129120000.
- **Endpoint publik jangan mengembalikan nama pelanggan.** `GET /api/orders/get` dulu mengembalikan
  `customerName` utuh padahal terbuka tanpa token dan nomor invoicenya mudah ditebak — nama
  pelanggan bisa dipanen massal. Kini field itu dihapus dari respons, dan `reviews/create` mengisi
  nama penulis sendiri dari pesanan yang sudah diverifikasinya. Aturan turunannya: **nilai identitas
  jangan dipercaya dari client bila server sudah memegang datanya** — `authorName` dari body kini
  diabaikan, karena dulu ulasan bisa dikirim atas nama orang lain.
- **Jangan pernah menaruh kredensial di file yang ikut ter-commit — plaintext MAUPUN hash-nya.**
  Migration seed `admin_users` dulu memuat keduanya, jadi setiap pemegang salinan repo memegang
  akun back-office berfungsi penuh (SEC-011). Hash bukan pengaman di sini: password seed selalu
  pendek dan bisa ditebak, dan hash-nya sendiri sudah cukup untuk mencocokkan secara offline.
  Seed sekarang membuat akun **nonaktif tanpa password yang bisa dipakai**; operator memberi
  password lewat SQL manual, dan yang berpindah hanya hash-nya. Konsekuensi yang perlu diingat:
  sekali sebuah kredensial masuk Git, merotasinya **belum** cukup — ia tetap hidup di riwayat dan
  di backup, jadi tutup juga di lapisan aplikasi (lihat `KNOWN_COMPROMISED_HASHES`).
- **Jaga `npm audit` tetap bersih.** Cek sebelum rilis; `next` menyeret `postcss` dan `sharp`,
  jadi satu bump `next` biasanya menutup sebagian besar temuan sekaligus. Setelah bump: `npx tsc
  --noEmit` + `npm run build` + smoke test guard `/oms/dashboard` (307 ke login) — advisory bypass
  proxy/middleware pernah muncul di jalur itu, jadi jangan cuma mengandalkan build hijau.
- **HTTP security header ada di `next.config.ts`, bukan di proxy.** `X-Frame-Options: DENY`,
  `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, HSTS, dan
  CSP **report-only** — berlaku untuk semua path (SEC-012). Dua hal yang jangan diubah tanpa sadar:
  `Referrer-Policy` menahan token pembatalan di query string agar tak ikut terkirim lewat header
  `Referer`; dan CSP sengaja masih report-only karena hidrasi Next memakai inline script serta
  Turbopack dev memakai `eval` — menegakkannya butuh pipeline nonce per-request lebih dulu.
  `preload` pada HSTS sengaja tidak dipasang: mendaftarkannya sulit dibatalkan dan itu keputusan
  pemilik domain.
- **Setiap angka berdampak-uang berasal dari server.** Harga item, ongkir, DAN diskon. `discount`
  yang dikirim client kini **ditolak 422** (`DISCOUNT_NOT_ACCEPTED`), bukan di-clamp seperti dulu —
  clamp lama `Math.min(discount, subtotal)` berarti satu permintaan curl bisa membayar nyaris nol
  tanpa promo apa pun tercapai (SEC-013). Penolakannya sengaja diletakkan **sebelum** verifikasi
  ongkir, supaya permintaan yang pasti ditolak tak lebih dulu menghabiskan panggilan Mengantar
  berbayar. Saat promo `discount_nominal`/`discount_percent` di-wire nanti, hitung nilainya di
  server dari tabel `promotions` — jangan pernah menerima nominalnya dari client.
- **Gambar produk divalidasi di server, isinya bukan cuma klaimnya** (`@/lib/product-image-validation`,
  SEC-019): tipe diadu ke whitelist, **isi berkas diadu ke magic bytes**, dan ukuran diperkirakan
  dari panjang base64 **sebelum** di-decode. Dipanggil di route (agar admin dapat pesan 422 yang
  jelas) DAN diulang di `uploadImageIfDataUrl` sebagai lapis kedua — fungsi itu satu-satunya pintu
  ke Storage publik. Dulu mime dari data-URL dipakai apa adanya sebagai `contentType`.
- **`products/update` wajib memakai validator yang sama dengan `products/create`** (SEC-018).
  Tanpa itu, produk yang tak mungkin dibuat lewat create bisa lahir dengan membuatnya seadanya lalu
  mengeditnya.
- **Pembatalan pesanan wajib compare-and-swap** (SEC-020): `updateOrderStatus(..., expectedFrom)`
  memasukkan status lama ke `WHERE`, sehingga dua permintaan kembar (double-click, retry, dua tab)
  tak bisa dua-duanya lolos dan mengembalikan stok dua kali. Terukur: tanpa CAS, dua permintaan
  serentak sama-sama 200 dan stok naik **+6** untuk pesanan berisi 3 item; dengan CAS, 200 + 409
  dan stok naik +3. Penyesuaian stok juga memakai **increment atomik** lewat RPC
  (`adjust_warehouse_stock_atomic` / `adjust_product_stock_atomic`), dengan jalur cadangan
  baca-lalu-tulis bila migration-nya belum dijalankan.
- **Jangan membedakan bentuk respons antara "tidak ada" dan "identitas salah"** (SEC-040). Pada
  `verify-cancel` dan `cancel-by-phone`, kedua (dan ketiga) kegagalan kini menjawab **identik** —
  selisih sekecil 404-vs-403 sudah cukup menjadikan endpoint itu oracle untuk memastikan sebuah
  nomor invoice nyata. Pastikan pembatas lajunya juga mencatat **semua** kegagalan; kalau hanya
  sebagian, selisih waktu sampai 429 menghidupkan kembali oracle yang baru ditutup. Prinsip ini
  sudah lama dipegang `/api/oms/login`.
- **Endpoint OMS wajib `requireAdmin()` sendiri** — `proxy.ts` hanya menjaga HALAMAN
  `/oms/dashboard/*`, route `/api/*` tak tersentuh. `reviews/list` sempat terlewat dan membuka
  ulasan yang sudah disembunyikan moderator ke publik (SEC-015).
- **Modul pembawa secret wajib `import 'server-only'`.** `oms-auth.ts` memegang kunci penanda tangan
  cookie sesi admin; helper yang perlu diimpor komponen client (`sanitizeOmsRedirect`) sudah
  dipindah ke `@/lib/oms-redirect` yang bersih dari rahasia (SEC-016). Sebelumnya yang menahan
  secret agar tak ikut ke bundle browser hanyalah tree-shaking — optimisasi, bukan jaminan.
  Terverifikasi: mengembalikan import lama membuat **build gagal**, bukan lolos diam-diam.
- **Jangan memakai `ilike` untuk pencocokan yang seharusnya persis.** `%` dan `_` bermakna wildcard,
  jadi username berisi satu tanda persen dulu cocok dengan baris admin **mana pun** (SEC-023).
  Pakai `escapeLikeWildcards()` di `admins.ts` — ia juga meng-escape `*`, karena PostgREST
  menerjemahkannya menjadi `%` sebelum query sampai ke SQL. Input login juga dibatasi panjangnya
  (254/1024) supaya scrypt tak bisa dijadikan beban CPU.
- **Endpoint publik jangan mengembalikan identitas yang tak dipakai UI.** `reviewable-by-phone` dulu
  mengembalikan `customerName` utuh tanpa mask (SEC-021); field itu dihapus, bukan di-mask, karena
  sejak nama penulis diisi server tak ada lagi yang memakainya. Ketiga endpoint submit ulasan kini
  mengisi `authorName` dari pesanan terverifikasi dan **tak pernah membaca** `body.authorName`
  (SEC-007, SEC-041), serta membatasi panjang `comment` lewat `@/lib/review-validation` (SEC-042).
- **Format `no_telepon` & `email` divalidasi di server saat checkout** (SEC-022). Keduanya tetap
  opsional; yang ditolak hanya nilai yang diisi tapi malformed. Ini bukan sekadar kebersihan data:
  keduanya satu-satunya pegangan pembeli tamu atas pesanannya, dan nilai malformed membuat pesanan
  itu tak pernah bisa dilacak, dibatalkan, maupun diulas oleh pemiliknya sendiri.
- **Endpoint OMS menolak permintaan LINTAS SITUS, bukan hanya yang tak terautentikasi** (SEC-026).
  `requireAdmin()` dan `requireAdminRole()` memeriksa `Sec-Fetch-Site`/`Origin` lebih dulu dan
  membalas **403 `CROSS_SITE_DENIED`**; cookie sesi OMS memakai `sameSite: 'strict'`.
  ⚠️ Jangan pernah lagi menyebut "Content-Type application/json memicu preflight CORS" sebagai
  peredam CSRF di project ini — itu KELIRU dan sempat tercatat di register temuan. Tak ada satu pun
  route yang memvalidasi Content-Type, dan `request.json()` mengabaikan header itu, jadi form
  lintas-situs ber-`enctype="text/plain"` lolos tanpa preflight sama sekali. Guard-nya kini
  eksplisit; kalau menambah jalur admin baru, lewati salah satu dari kedua fungsi itu.
- **Harga paket/combo dihitung ULANG di server dari tabel `product_combos`** (SEC-033). `comboId`
  ikut dikirim dari keranjang → checkout → `orders/create`, tapi ia **hanya petunjuk**, bukan harga:
  server mencari paketnya di DB, memastikan produk & kuantitasnya cocok persis, lalu mengalokasikan
  harga dengan `allocateComboPrices` — fungsi yang SAMA dengan yang dipakai klien, sehingga
  pembulatannya identik dan total server = total di layar. Kalau tak cocok (paket nonaktif,
  isi bukan kelipatan seragam definisinya), permintaan DITOLAK 422 `COMBO_INVALID` — dulu jatuh ke
  harga satuan, dan sikap itu dicabut karena pembeli ditagih lebih tanpa diberi tahu. Terukur
  2026-09-07: tanpa perbaikan `jumlah_total` 43.661, dengan perbaikan 34.161 untuk keranjang yang
  sama; selisih Rp9.500 itu dulu ditagihkan ke pembeli tanpa ia tahu.
- **Baca publik memakai `createPublicClient()` (anon, TUNDUK RLS), bukan service_role.** Sebelumnya
  SETIAP baca Supabase di app berjalan sebagai service_role dan client anon-nya dead code, sehingga
  RLS tak pernah menjadi lapisan pertahanan kedua di jalur publik (SEC-031, SEC-032). Sudah
  dipindahkan: tiga fungsi baca ulasan di `mock-db/reviews.ts`. `createClient()` yang lama TIDAK
  bisa dipakai di jalur ini — ia memanggil `cookies()`, dan Next.js melarang API dinamis di dalam
  `unstable_cache` yang membungkus baca storefront.
- **Setiap migration yang dijalankan WAJIB dicatat di `public.schema_migrations`** (SEC-036).
  Tanpa CLI, migration dijalankan copy-paste manual dan tak ada yang tahu file mana sudah jalan —
  itulah yang membuat RLS `order_items` mati berbulan-bulan tanpa terdeteksi. Cara mencatat ada di
  `supabase/README.md`. Kalau ragu sebuah file sudah jalan: jangan dicatat. Ledger yang berbohong
  lebih buruk daripada ledger kosong.
- **Gerbang CI wajib hijau sebelum merge**: `.github/workflows/ci.yml` menjalankan `npm run lint`,
  `npm run typecheck`, dan `npm audit --audit-level=high` (SEC-035). Playwright SENGAJA tidak ikut
  di gerbang PR (butuh browser + server hidup + kredensial). `react-hooks/set-state-in-effect`
  sengaja diturunkan ke **warning** — kesebelas kemunculannya sudah ditelusuri dan semuanya pola
  yang benar (animasi rAF, IntersectionObserver, siklus objectURL, fetch ber-abort); alasannya
  ditulis lengkap di `eslint.config.mjs`.
- Verifikasi webhook signature Xendit sebelum memproses event apapun (saat integrasi)
- Cookie keranjang tidak boleh menyimpan data sensitif — hanya ID produk, quantity, price

