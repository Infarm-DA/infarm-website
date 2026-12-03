-- supabase/migrations/20261116120000_kolom_stok_lama_turunan.sql
-- Fase 3a audit database (7 Okt 2026, Pilihan A disetujui pemilik): kolom stok lama
-- `products.stock` dan `product_variants.stok` TETAP ADA sebagai cerminan stok per gudang, tapi
-- ditandai TURUNAN supaya tak ada yang membacanya sebagai sumber kebenaran.
--
-- Sumber kebenaran stok = `public.product_stock_per_warehouse` (per gudang), dibaca lewat `src/lib/warehouse.ts`.
-- Kolom lama hanya: (1) cadangan saat penulisan ke gudang gagal, (2) cadangan tampilan untuk produk
-- yang belum punya baris gudang. Pembuatan pesanan TIDAK memakainya (audit U6, PR #135).
--
-- Hanya komentar kolom — tanpa perubahan data, skema, maupun perilaku. Aman dijalankan ulang.

comment on column public.products.stock is
  'TURUNAN — jangan dibaca langsung. Sumber kebenaran stok: public.product_stock_per_warehouse lewat '
  'src/lib/warehouse.ts (getEffectiveStock/getEffectiveStockMaps). Kolom ini hanya cadangan bila '
  'penulisan ke gudang gagal atau produk belum punya baris gudang (fase 3a audit DB).';

comment on column public.product_variants.stok is
  'TURUNAN — jangan dibaca langsung. Diselaraskan ke total semua gudang oleh /api/warehouses/stock/set '
  'dan impor stok; sumber kebenaran: public.product_stock_per_warehouse lewat src/lib/warehouse.ts (fase 3a audit DB).';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261116120000_kolom_stok_lama_turunan', 'komentar kolom stok lama sebagai turunan (fase 3a audit DB)')
--     on conflict (version) do nothing;
