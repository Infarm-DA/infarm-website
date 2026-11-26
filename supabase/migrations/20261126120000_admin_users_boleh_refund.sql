-- supabase/migrations/20261126120000_admin_users_boleh_refund.sql
-- Izin pengembalian dana per akun OMS (keputusan pemilik 26 Nov 2026, masukan tim FAT):
-- hanya akun tim FAT yang boleh menekan "Kembalikan lewat Midtrans" dan "Catat pengembalian".
--
-- Sengaja KOLOM IZIN, bukan peran baru: peran selain 'admin' otomatis kena sensor data pembeli
-- (src/lib/oms-pii.ts), padahal FAT butuh data lengkap untuk refund transfer manual. Izin ini juga
-- tak mengubah wewenang lain akun mana pun.
--
-- DEFAULT false = setelah migration ini, TIDAK ADA akun yang bisa refund sampai izinnya dinyalakan
-- di langkah 2. Disengaja (gagal-tertutup) — jalankan langkah 2 di SQL Editor yang sama.
--
-- Idempoten: aman dijalankan ulang.

-- === 1. Kolom izin ===
alter table public.admin_users
  add column if not exists boleh_refund boolean not null default false;

comment on column public.admin_users.boleh_refund is
  'Izin pengembalian dana (refund gateway & Catat pengembalian). Khusus tim FAT. Dibaca requireRefunder().';

-- === 2. Nyalakan untuk akun tim FAT (ganti username bila berbeda) ===
-- update public.admin_users set boleh_refund = true where username = 'admin.fat@infarm.id';

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261126120000_admin_users_boleh_refund', 'admin_users.boleh_refund: refund khusus tim FAT')
--     on conflict (version) do nothing;
