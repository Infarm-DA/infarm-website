// src/lib/mock-db/settings.ts
// Akses tabel `store_settings` (key-value) — SERVER ONLY (createAdminClient / service_role).
// Tabel ini RLS-aktif tanpa policy publik, jadi TIDAK bisa dibaca langsung dari browser;
// storefront mengambil nilainya lewat endpoint publik read-only (/api/settings/min-order).

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { DEFAULT_LOW_STOCK_PERCENT, parseLowStockPercent } from '@/lib/low-stock'
import {
  parsePickupHolidays,
  parsePickupSchedule,
  type PickupHoliday,
  type PickupSchedule,
} from '@/lib/pickup-schedule'

// Kunci setting yang dikenal aplikasi
export const MIN_ORDER_AMOUNT_KEY = 'min_order_amount'
export const WAREHOUSE_MODE_KEY = 'warehouse_mode'
// Ambang stok menipis dalam PERSEN dari stok terakhir diisi, per gudang (sejak 19 Okt 2026).
// Kunci lama 'low_stock_threshold' (satuan pcs) tak dibaca lagi.
export const LOW_STOCK_PERCENT_KEY = 'low_stock_percent'
export const PICKUP_HOLIDAYS_KEY = 'pickup_holidays'
export const MAX_DISCOUNT_PERCENT_KEY = 'max_discount_percent'
export const STORE_NAME_KEY = 'store_name'
export const STORE_DESCRIPTION_KEY = 'store_description'
// Kapan seorang admin terakhir membuka panel notifikasi. Satu baris PER ADMIN, karena
// "sudah dibaca" itu milik orang, bukan milik toko — kalau satu kunci dipakai bersama,
// admin A membuka panel dan lencana admin B ikut hilang.
export const NOTIF_LAST_SEEN_PREFIX = 'notif_last_seen:'

// === Akses generik ===

// Membaca satu setting mentah. null bila tak ada / tabel belum di-migrate / gangguan koneksi —
// pemanggil WAJIB punya nilai cadangan sendiri (jangan biarkan gangguan setting mematikan fitur).
export async function getSetting(key: string): Promise<string | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('store_settings')
    .select('value')
    .eq('key', key)
    .maybeSingle()

  if (error) {
    console.error(`Gagal membaca setting ${key}:`, error.message)
    return null
  }
  const value = data?.value
  return typeof value === 'string' && value.length > 0 ? value : null
}

// Menyimpan satu setting (upsert by key). Melempar Error bila gagal agar route bisa membalas 500 —
// admin harus tahu kalau perubahannya TIDAK tersimpan.
export async function setSetting(key: string, value: string): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('store_settings')
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' })

  if (error) throw new Error(`Gagal menyimpan setting ${key}: ${error.message}`)
}

// Nilai cadangan bila tabel belum di-migrate / baris terhapus / nilai tak valid.
// Dipilih di atas batas minimum Xendit (±Rp10.000) agar order tetap bisa dibuatkan invoice.
export const DEFAULT_MIN_ORDER_AMOUNT = 15000

// Batas atas yang wajar untuk input admin — mencegah salah ketik (mis. 15000000) mengunci toko.
export const MAX_MIN_ORDER_AMOUNT = 1_000_000

// Membaca minimum total belanja (rupiah, INTEGER). Selalu mengembalikan angka valid:
// nilai TEXT di DB di-cast dan diverifikasi; gagal apa pun → DEFAULT_MIN_ORDER_AMOUNT.
export async function getMinOrderAmount(): Promise<number> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('store_settings')
    .select('value')
    .eq('key', MIN_ORDER_AMOUNT_KEY)
    .maybeSingle()

  if (error) {
    // Tabel belum di-migrate atau gangguan koneksi → jangan sampai checkout ikut mati
    console.error('Gagal membaca min_order_amount:', error.message)
    return DEFAULT_MIN_ORDER_AMOUNT
  }

  const parsed = Number.parseInt(String(data?.value ?? ''), 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MIN_ORDER_AMOUNT
}

// Menyimpan minimum total belanja (rupiah). Nilai di-clamp ke rentang wajar sebelum ditulis.
// Mengembalikan nilai yang benar-benar tersimpan.
export async function setMinOrderAmount(amount: number): Promise<number> {
  const safe = Math.min(MAX_MIN_ORDER_AMOUNT, Math.max(0, Math.floor(amount)))
  const supabase = createAdminClient()

  const { error } = await supabase
    .from('store_settings')
    .upsert(
      { key: MIN_ORDER_AMOUNT_KEY, value: String(safe), updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    )

  if (error) throw new Error(`Gagal menyimpan pengaturan: ${error.message}`)
  return safe
}

// === Plafon diskon promo ===

// Batas atas diskon terhadap subtotal, dalam PERSEN.
//
// Kenapa perlu ada plafon sama sekali: promo bertipe discount_nominal DIJUMLAH, jadi beberapa promo
// aktif bersamaan bisa menghasilkan potongan yang jauh melebihi margin — bahkan mendekati subtotal
// itu sendiri. Plafon adalah rem terakhir yang tak bergantung pada ketelitian admin saat menyusun
// promo. Dipakai sebagai `maxDiscountPercent` di computeOrderPromos().
export const DEFAULT_MAX_DISCOUNT_PERCENT = 50
export const MAX_MAX_DISCOUNT_PERCENT = 100

// Membaca plafon diskon (persen, INTEGER 0-100). Gagal apa pun → DEFAULT_MAX_DISCOUNT_PERCENT.
export async function getMaxDiscountPercent(): Promise<number> {
  const raw = await getSetting(MAX_DISCOUNT_PERCENT_KEY)
  const parsed = Number.parseInt(String(raw ?? ''), 10)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_MAX_DISCOUNT_PERCENT) {
    return DEFAULT_MAX_DISCOUNT_PERCENT
  }
  return parsed
}

// Menyimpan plafon diskon (persen). Di-clamp ke 0-100. Mengembalikan nilai yang tersimpan.
export async function setMaxDiscountPercent(percent: number): Promise<number> {
  const safe = Math.min(MAX_MAX_DISCOUNT_PERCENT, Math.max(0, Math.floor(percent)))
  await setSetting(MAX_DISCOUNT_PERCENT_KEY, String(safe))
  return safe
}

// === Ambang stok menipis ===

// Membaca ambang "stok menipis" dalam persen (sel stok menipis bila stok < patokan × persen).
// Selalu mengembalikan angka valid — gangguan setting tidak boleh mematikan peringatan stok.
// Aturan lengkapnya di src/lib/low-stock.ts.
export async function getLowStockPercent(): Promise<number> {
  return parseLowStockPercent(await getSetting(LOW_STOCK_PERCENT_KEY)) ?? DEFAULT_LOW_STOCK_PERCENT
}

// Menyimpan ambang "stok menipis" (persen). Pemanggil sudah memvalidasi lewat parseLowStockPercent;
// mengembalikan nilai tersimpan.
export async function setLowStockPercent(percent: number): Promise<number> {
  const safe = parseLowStockPercent(percent) ?? DEFAULT_LOW_STOCK_PERCENT
  await setSetting(LOW_STOCK_PERCENT_KEY, String(safe))
  return safe
}

// === Profil toko ===

export const STORE_NAME_MAX = 100
export const STORE_DESCRIPTION_MAX = 500
export const DEFAULT_STORE_NAME = 'infarm'

export type StoreProfile = { name: string; description: string }

// Membaca profil toko (nama & deskripsi). Nama kosong → DEFAULT_STORE_NAME agar UI tak pernah
// menampilkan judul kosong.
export async function getStoreProfile(): Promise<StoreProfile> {
  const [name, description] = await Promise.all([
    getSetting(STORE_NAME_KEY),
    getSetting(STORE_DESCRIPTION_KEY),
  ])
  return { name: name ?? DEFAULT_STORE_NAME, description: description ?? '' }
}

// Menyimpan profil toko. Nilai sudah divalidasi pemanggil; di sini hanya dipotong ke batas panjang
// sebagai jaring pengaman terakhir sebelum menyentuh DB.
export async function setStoreProfile(profile: StoreProfile): Promise<StoreProfile> {
  const safe: StoreProfile = {
    name: profile.name.trim().slice(0, STORE_NAME_MAX),
    description: profile.description.trim().slice(0, STORE_DESCRIPTION_MAX),
  }
  // Berurutan, bukan paralel: dua upsert ke tabel yang sama sekaligus tak memberi keuntungan
  // berarti dan menyulitkan menentukan kunci mana yang gagal bila error.
  await setSetting(STORE_NAME_KEY, safe.name)
  await setSetting(STORE_DESCRIPTION_KEY, safe.description)
  return safe
}

// === Hari libur penjemputan (gudang tutup) ===
//
// Daftar tanggal YYYY-MM-DD (WIB) ketika kurir TIDAK dijadwalkan menjemput, di luar aturan tetap
// Minggu. Diatur admin dari tab "Hari Libur" halaman Pengaturan; dibaca cron slot pickup (sekali
// sehari) dan jalur booking kurir (sekali per pesanan lunas) — lihat lib/pickup-schedule.ts.
//
// GAGAL-TERBUKA: gangguan membaca setting → daftar kosong, dan sudah dicatat getSetting. Booking
// yang tertahan karena gagal membaca daftar libur jauh lebih mahal (pesanan lunas tanpa resi)
// daripada risiko kecil kurir dijadwalkan pada hari gudang tutup.
export async function getPickupHolidays(): Promise<PickupHoliday[]> {
  return parsePickupHolidays(await getSetting(PICKUP_HOLIDAYS_KEY))
}

// Menyimpan daftar libur. Pemanggil WAJIB memvalidasi lewat normalizePickupHolidays dulu —
// di sini hanya diserialkan apa adanya. Daftar kosong tetap disimpan sebagai "[]" (bukan dihapus)
// supaya jejak "admin pernah mengosongkannya" terlihat di updated_at.
export async function setPickupHolidays(list: PickupHoliday[]): Promise<PickupHoliday[]> {
  await setSetting(PICKUP_HOLIDAYS_KEY, JSON.stringify(list))
  return list
}

// === Jam penjemputan & cutoff ===
//
// Jam jemput rutin + jam khusus per tanggal, diatur admin dari tab "Jam Penjemputan" halaman
// Pengaturan. Dibaca cron slot pickup, booking kurir, dan kartu jadwal di halaman Pesanan —
// aturannya di lib/pickup-schedule.ts (pickupHoursFor, normalizePickupSchedule).
//
// GAGAL-TERBUKA seperti daftar libur: belum pernah diatur, simpanan rusak, atau gangguan baca →
// jadwal bawaan (jemput 17.00, cutoff 15.00), yang sama persis dengan perilaku sebelum fitur ini.
export const PICKUP_SCHEDULE_KEY = 'pickup_schedule'

export async function getPickupSchedule(): Promise<PickupSchedule> {
  return parsePickupSchedule(await getSetting(PICKUP_SCHEDULE_KEY))
}

// Pemanggil WAJIB memvalidasi lewat normalizePickupSchedule dulu.
export async function setPickupSchedule(schedule: PickupSchedule): Promise<PickupSchedule> {
  await setSetting(PICKUP_SCHEDULE_KEY, JSON.stringify(schedule))
  return schedule
}

// === Penanda "notifikasi sudah dibaca" per admin ===

// Waktu terakhir admin membuka panel notifikasi (ISO). null = belum pernah membuka sama sekali,
// pemanggil memperlakukan seluruh notifikasi sebagai belum dibaca.
export async function getNotifLastSeen(adminId: string): Promise<string | null> {
  return getSetting(`${NOTIF_LAST_SEEN_PREFIX}${adminId}`)
}

// Menandai seluruh notifikasi sampai waktu `at` sebagai sudah dibaca oleh admin tersebut.
export async function setNotifLastSeen(adminId: string, at: string): Promise<void> {
  await setSetting(`${NOTIF_LAST_SEEN_PREFIX}${adminId}`, at)
}
