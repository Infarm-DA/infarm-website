-- supabase/migrations/20261129120000_nomor_invoice_fat.sql
-- Nomor invoice pembukuan untuk tim FAT: orders.nomor_invoice_fat, format SI.WEB.YYYY.MM.NNNNN
-- (permintaan FAT 27 Nov 2026; contoh nomor mereka di Accurate: SI.2026.11.00389).
--
-- ── Kenapa DUA nomor ──
-- orders.nomor_invoice (INV-20261127-90ZB56ZD) adalah kunci pembeli untuk membuka pesanannya di
-- /track, dan sudah tercatat di Midtrans, Mengantar, dan email. Bagian belakangnya SENGAJA acak:
-- nomor berurutan bisa ditebak (00389 → 00390) untuk mengintip pesanan orang lain. Pembukuan justru
-- butuh nomor BERURUTAN tanpa celah. Satu nomor tak bisa memenuhi keduanya, jadi nomor FAT disimpan
-- terpisah dan tak pernah ditampilkan ke pembeli.
--
-- ── Aturan ──
-- - Diberikan saat pesanan LUNAS (bukan saat dibuat), jadi pesanan batal/tak dibayar tak memakai
--   nomor dan urutannya tak bolong. Pesanan yang dibayar SETELAH dibatalkan (masuk daftar refund,
--   tak pernah menjadi penjualan) tidak diberi nomor.
-- - Bulan = bulan paid_at (WIB), dan urutan mulai lagi dari 00001 tiap bulan.
-- - Sekali diberikan tak berubah lagi, termasuk bila pesanan kemudian direfund.
-- - Minimal 5 digit; urutan ke-100.000 menjadi 100000 (enam digit), BUKAN dipotong. lpad() di
--   PostgreSQL MEMOTONG teks yang lebih panjang dari targetnya — lpad('100000', 5, '0') = '10000',
--   bentrok dengan urutan ke-10.000. Karena itu lpad hanya dipakai di bawah 100.000.
-- - Penghitung per bulan di tabel invoice_fat_counters dinaikkan dalam satu UPSERT; baris
--   periodenya terkunci sampai transaksi selesai, jadi dua pembayaran serentak tak mendapat nomor
--   yang sama. Indeks unik di orders adalah pagar terakhirnya.
--
-- ── Pemanggil ──
-- lib/payment-settlement.ts (handlePaid) memanggil beri_nomor_invoice_fat tepat setelah pesanan
-- Lunas. Kegagalannya TIDAK menggagalkan pembayaran; cron expire-orders mengisi yang tertinggal
-- lewat isi_nomor_invoice_fat_tertunda.

-- === Kolom & tabel ===

alter table public.orders
  add column if not exists nomor_invoice_fat text;

comment on column public.orders.nomor_invoice_fat is
  'Nomor invoice pembukuan tim FAT (SI.WEB.YYYY.MM.NNNNN), berurutan per bulan paid_at WIB. Diisi saat '
  'Lunas; NULL untuk pesanan yang belum/tak pernah dibayar. Tak ditampilkan ke pembeli.';

create unique index if not exists orders_nomor_invoice_fat_key
  on public.orders (nomor_invoice_fat)
  where nomor_invoice_fat is not null;

create table if not exists public.invoice_fat_counters (
  periode text primary key,                                   -- 'YYYY.MM' (WIB)
  nomor_terakhir integer not null default 0 check (nomor_terakhir >= 0),
  updated_at timestamptz not null default now()
);

comment on table public.invoice_fat_counters is
  'Penghitung nomor invoice FAT per bulan. Hanya ditulis fungsi beri_nomor_invoice_fat.';

-- RLS tanpa policy: hanya service_role (server) yang bisa membaca/menulis.
alter table public.invoice_fat_counters enable row level security;

-- === Format nomor ===

create or replace function public.format_nomor_invoice_fat(p_periode text, p_urut integer)
returns text
language sql
immutable
as $$
  select 'SI.WEB.' || p_periode || '.' ||
    case when p_urut < 100000 then lpad(p_urut::text, 5, '0') else p_urut::text end
$$;

-- === Memberi nomor satu pesanan ===
-- Mengembalikan nomor pesanan itu (yang baru atau yang sudah ada), atau NULL bila pesanan tak ada /
-- belum Lunas / dibatalkan sebelum dibayar. Aman dipanggil berulang: baris pesanan dikunci (FOR UPDATE)
-- dan nomor yang sudah terisi dikembalikan apa adanya, jadi callback kembar tak menghabiskan dua nomor.
create or replace function public.beri_nomor_invoice_fat(p_nomor_invoice text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nomor   text;
  v_paid    timestamptz;
  v_bayar   text;
  v_status  text;
  v_periode text;
  v_urut    integer;
begin
  select nomor_invoice_fat, paid_at, status_pembayaran, order_status
    into v_nomor, v_paid, v_bayar, v_status
    from public.orders
   where nomor_invoice = p_nomor_invoice
   for update;

  if not found then return null; end if;
  if v_nomor is not null then return v_nomor; end if;
  if v_bayar <> 'PAID' or v_paid is null or v_status = 'CANCELLED' then return null; end if;

  v_periode := to_char(v_paid at time zone 'Asia/Jakarta', 'YYYY.MM');

  insert into public.invoice_fat_counters as c (periode, nomor_terakhir)
  values (v_periode, 1)
  on conflict (periode) do update
    set nomor_terakhir = c.nomor_terakhir + 1,
        updated_at = now()
  returning c.nomor_terakhir into v_urut;

  v_nomor := public.format_nomor_invoice_fat(v_periode, v_urut);

  update public.orders set nomor_invoice_fat = v_nomor where nomor_invoice = p_nomor_invoice;
  return v_nomor;
end;
$$;

-- === Mengisi nomor yang tertinggal ===
-- Pesanan Lunas sejak p_sejak yang belum bernomor, urut waktu bayar. Dipakai cron expire-orders
-- (jaring pengaman bila pemberian nomor saat Lunas gagal) dan pengisian awal di bawah.
create or replace function public.isi_nomor_invoice_fat_tertunda(p_sejak timestamptz, p_batas integer default 50)
returns setof text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice text;
  v_nomor   text;
begin
  for v_invoice in
    select nomor_invoice
      from public.orders
     where status_pembayaran = 'PAID'
       and order_status <> 'CANCELLED'
       and paid_at is not null
       and paid_at >= p_sejak
       and nomor_invoice_fat is null
     order by paid_at, created_at
     limit greatest(p_batas, 0)
  loop
    v_nomor := public.beri_nomor_invoice_fat(v_invoice);
    if v_nomor is not null then
      return next v_invoice;
    end if;
  end loop;
end;
$$;

-- anon/authenticated SENGAJA tidak diberi execute — kedua fungsi security definer dan menulis orders.
revoke all on function public.beri_nomor_invoice_fat(text) from public;
revoke all on function public.isi_nomor_invoice_fat_tertunda(timestamptz, integer) from public;
grant execute on function public.beri_nomor_invoice_fat(text) to service_role;
grant execute on function public.isi_nomor_invoice_fat_tertunda(timestamptz, integer) to service_role;

-- === Pengisian awal: pesanan Lunas sejak go-live production (25 Nov 2026, WIB) ===
-- Batas yang sama dengan NOMOR_FAT_SEJAK di src/lib/mock-db/orders-write.ts. SEBELUM menjalankan di
-- PRODUCTION, lihat dulu pesanan mana yang akan bernomor — pesanan uji sandbox sebelum go-live jangan
-- sampai ikut:
--
--     select nomor_invoice, paid_at, order_status from public.orders
--      where status_pembayaran = 'PAID' and order_status <> 'CANCELLED'
--        and paid_at >= '2026-11-25 00:00:00+07' and nomor_invoice_fat is null
--      order by paid_at, created_at;
select public.isi_nomor_invoice_fat_tertunda('2026-11-25 00:00:00+07', 10000);

-- === Uji format (jalankan terpisah, hanya membaca) ===
--     select public.format_nomor_invoice_fat('2026.11', 1),       -- SI.WEB.2026.11.00001
--            public.format_nomor_invoice_fat('2026.11', 99999),   -- SI.WEB.2026.11.99999
--            public.format_nomor_invoice_fat('2026.11', 100000);  -- SI.WEB.2026.11.100000 (bukan 10000)

-- === Setelah menjalankan file ini di SQL Editor, catat juga (SEC-036) ===
--
--     insert into public.schema_migrations (version, note) values
--       ('20261129120000_nomor_invoice_fat', 'orders.nomor_invoice_fat + penghitung per bulan untuk tim FAT')
--     on conflict (version) do nothing;
