// src/lib/mock-db/combos.ts
// Akses data paket/combo (dikelola oleh OMS).
//
// ISOLASI: seluruh akses data combo HANYA lewat fungsi di file ini, sehingga pemanggil
// (API Route) tidak perlu tahu sumber datanya. Di-back oleh Supabase
// (tabel public.product_combos + public.product_combo_items).
//
// SERVER-ONLY. Dua jenis client, dan pemilihannya disengaja (SEC-031):
//   - readActiveCombosPublic() → createPublicClient() (anon, TUNDUK RLS). Khusus STOREFRONT.
//     Policy "Public dapat membaca combo aktif" (migration 20260907120000) hanya meloloskan
//     is_active = true, termasuk isi paketnya, jadi satu bug filter di kode tak lagi cukup untuk
//     membocorkan paket yang sengaja dinonaktifkan — database ikut menahan.
//   - Selebihnya → createAdminClient() (service_role, menembus RLS). OMS butuh baris NONAKTIF, dan
//     orders/create butuh baca otoritatif yang tak bergantung pada policy.
// Jangan diimpor dari komponen 'use client'.

import 'server-only'
import { createAdminClient, createPublicClient } from '@/lib/supabase/server'
import { isComboLive, type ProductCombo, type ComboItem, type ComboInput } from '@/types/combo'
import {
  aggregateComboPerformance,
  type ComboDefinition,
  type ComboPerformance,
  type ComboSaleRow,
} from '@/lib/combo-performance'

// === Pemetaan baris DB <-> ProductCombo ===

type ComboRow = {
  id: string
  name: string
  combo_price: number
  is_active: boolean
  created_at: string
  // Opsional: kolom periode (migration 20261123120000). Absen = migration belum dijalankan →
  // paket diperlakukan tanpa periode (perilaku lama), bukan error.
  start_at?: string | null
  end_at?: string | null
  // Item ter-embed lewat relasi FK combo_id (PostgREST nested select)
  product_combo_items?: ComboItemRow[]
}

type ComboItemRow = {
  id: string
  combo_id: string
  product_id: string
  name: string
  unit_price: number
  quantity: number
  // Opsional: kolom baru (migration 20260918120000). Lingkungan yang belum menjalankannya
  // mengembalikan baris tanpa field ini — dianggap "belum ada produk utama", bukan error.
  is_primary?: boolean | null
  // Opsional: kolom baru (migration 20260918140000). NULL/absen = harga paket produk ini belum
  // dipecah — pembagian proporsional lama yang dipakai.
  deal_price?: number | null
}

function rowToItem(row: ComboItemRow): ComboItem {
  return {
    productId: row.product_id,
    name: row.name,
    unitPrice: row.unit_price,
    quantity: row.quantity,
    isPrimary: row.is_primary === true,
    dealPrice: typeof row.deal_price === 'number' ? row.deal_price : null,
  }
}

function rowToCombo(row: ComboRow): ProductCombo {
  return {
    id: row.id,
    name: row.name,
    comboPrice: row.combo_price,
    isActive: row.is_active,
    items: (row.product_combo_items ?? []).map(rowToItem),
    createdAt: row.created_at,
    startAt: row.start_at ?? null,
    endAt: row.end_at ?? null,
  }
}

// === Kolom periode (start_at / end_at) ===
//
// Baris induk paket yang ditulis create/update. Kolom periode hanya ikut bila migration
// 20261123120000 sudah dijalankan; lihat writeComboRow.
function comboRow(input: ComboInput) {
  return {
    name: input.name,
    combo_price: input.comboPrice,
    is_active: input.isActive,
    start_at: input.startAt,
    end_at: input.endAt,
  }
}

// Pesan untuk admin bila ia mengisi periode di lingkungan yang belum punya kolomnya.
export const COMBO_PERIOD_MIGRATION_MESSAGE =
  'Periode paket belum bisa disimpan: migration 20261123120000_product_combos_periode belum dijalankan di database ini.'

// 42703 = undefined_column, khusus kolom periode.
function isPeriodColumnMissing(error: { code?: string; message: string } | null): boolean {
  return error?.code === '42703' && /start_at|end_at/.test(error.message)
}

// Menulis baris induk paket (insert bila id kosong, update bila ada).
//
// Jaring pengaman yang sama dengan insertComboItems: di lingkungan yang belum menjalankan migration
// periode, paket TANPA periode tetap bisa disimpan (diulang tanpa kedua kolom itu). Paket YANG
// diberi periode justru ditolak dengan pesan jelas — menyimpannya diam-diam tanpa periode berarti
// paket yang semestinya berakhir tetap dijual selamanya.
async function writeComboRow(
  supabase: ReturnType<typeof createAdminClient>,
  input: ComboInput,
  id?: string,
): Promise<{ data: { id: string } | null; error: { code?: string; message: string } | null }> {
  const row = comboRow(input)
  const run = (values: Record<string, unknown>) =>
    id
      ? supabase.from('product_combos').update(values).eq('id', id).select('id').maybeSingle()
      : supabase.from('product_combos').insert(values).select('id').single()

  const first = await run(row)
  if (!isPeriodColumnMissing(first.error)) return first

  if (input.startAt || input.endAt) {
    return { data: null, error: { code: 'PERIOD_MIGRATION', message: COMBO_PERIOD_MIGRATION_MESSAGE } }
  }
  console.warn('Kolom periode product_combos belum ada — jalankan migration 20261123120000. Paket disimpan tanpa periode.')
  const { start_at: _s, end_at: _e, ...tanpaPeriode } = row
  void _s
  void _e
  return run(tanpaPeriode)
}

// Petakan item input → baris yang disisipkan ke product_combo_items untuk sebuah combo.
function itemsToRows(comboId: string, items: ComboItem[]) {
  return items.map((item) => ({
    combo_id: comboId,
    product_id: item.productId,
    name: item.name,
    unit_price: item.unitPrice,
    quantity: item.quantity,
    is_primary: item.isPrimary,
    deal_price: item.dealPrice,
  }))
}

// Menyisipkan isi paket, dengan satu jaring pengaman: bila kolom BARU belum ada di database
// (migration 20260918120000 / 20260918140000 belum dijalankan di lingkungan ini), ulangi tanpa
// kolom-kolom itu.
//
// Kenapa repot: tanpa ini, satu lingkungan yang ketinggalan migration membuat seluruh simpan/edit
// paket di OMS gagal — kerusakan yang jauh lebih besar daripada kehilangan penanda produk utama
// (paket kembali tayang di semua anggotanya) atau harga per produk (harga paket dibagi proporsional
// seperti dulu). Keduanya perilaku lama yang masih benar, bukan data rusak.
const KOLOM_BARU = ['is_primary', 'deal_price']

async function insertComboItems(
  supabase: ReturnType<typeof createAdminClient>,
  comboId: string,
  items: ComboItem[],
): Promise<{ message: string } | null> {
  const rows = itemsToRows(comboId, items)
  const { error } = await supabase.from('product_combo_items').insert(rows)
  if (!error) return null

  // 42703 = undefined_column. Nama kolomnya dicocokkan juga agar kolom lain yang hilang tidak ikut
  // ditelan diam-diam oleh percobaan ulang ini.
  const kolomBelumAda =
    error.code === '42703' && KOLOM_BARU.some((kolom) => error.message.includes(kolom))
  if (!kolomBelumAda) return { message: error.message }

  console.warn(
    `Kolom baru product_combo_items belum ada (${error.message}) — jalankan migration ` +
      '20260918120000 & 20260918140000. Paket disimpan dengan perilaku lama.',
  )
  const { error: ulangError } = await supabase.from('product_combo_items').insert(
    rows.map((row) => ({
      combo_id: row.combo_id,
      product_id: row.product_id,
      name: row.name,
      unit_price: row.unit_price,
      quantity: row.quantity,
    })),
  )
  return ulangError ? { message: ulangError.message } : null
}

// === Baca ===

// Membaca seluruh combo beserta itemnya, terbaru di depan.
// Array kosong bila terjadi error agar UI tidak crash.
export async function readCombos(): Promise<ProductCombo[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('product_combos')
    .select('*, product_combo_items(*)')
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Gagal membaca combo dari Supabase:', error.message)
    return []
  }

  return (data as ComboRow[]).map(rowToCombo)
}

// Membaca combo AKTIF beserta itemnya untuk STOREFRONT, lewat anon key (tunduk RLS, SEC-031).
// Hanya paket yang periodenya sedang berjalan (isComboLive) — paket terjadwal & berakhir tak tayang.
//
// Dua lapis yang sengaja bertumpuk: policy database hanya meloloskan is_active = true (isi paket
// mengikuti induknya lewat EXISTS), dan query ini tetap memfilter is_active sendiri. Kalau salah
// satunya kelak berubah, yang lain masih menahan paket nonaktif.
//
// Array kosong bila error — termasuk bila policy/grant belum ada di sebuah lingkungan. Storefront
// lalu tampil tanpa rekomendasi paket (bukan crash); penyebabnya tercatat di log server.
export async function readActiveCombosPublic(): Promise<ProductCombo[]> {
  const supabase = createPublicClient()
  const { data, error } = await supabase
    .from('product_combos')
    .select('*, product_combo_items(*)')
    .eq('is_active', true)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('Gagal membaca combo aktif (anon) dari Supabase:', error.message)
    return []
  }

  // Periode disaring di kode, bukan di query: kolomnya mungkin belum ada di sebuah lingkungan, dan
  // filter PostgREST pada kolom yang tak ada menggagalkan seluruh daftar. Hasil fungsi ini di-cache
  // (getCachedCombos 30 dtk, CDN combos/active 60 dtk), jadi paket bisa terlambat muncul/hilang
  // ±1–2 menit dari jam batasnya; checkout tetap tepat waktu karena memeriksa ulang (orders/create).
  const now = Date.now()
  return (data as ComboRow[]).map(rowToCombo).filter((combo) => isComboLive(combo, now))
}

// === Performa penjualan paket ===
//
// ── Basis hitung: HANYA pesanan LUNAS yang tidak dibatalkan ──
// Sengaja berbeda dari aggregateSales (yang menyuplai "N terjual" produk dan menghitung semua
// pesanan kecuali Dibatalkan, termasuk yang tak pernah dibayar). Keputusan pemilik proyek
// 2026-09-07: angka combo dibuat jujur sejak awal, tanpa ikut mengubah angka produk yang sudah
// telanjur tampil di storefront. Karena itu kolomnya di OMS WAJIB berlabel "Terjual (Lunas)" —
// tanpa label, dua angka di layar yang sama jadi tak bisa dibandingkan tanpa ada yang tahu kenapa.
// Sejak 2026-10-21 pesanan Lunas yang kemudian DIBATALKAN (dananya dikembalikan) ikut dikeluarkan.
//
// Jumlah paket dihitung PER PAKET, bukan per pesanan (keputusan pemilik 2026-10-21) — aturannya di
// lib/combo-performance.ts. Sebelum tanggal itu dua paket dalam satu pesanan terbaca satu.

// Rentang tanggal pesanan (YYYY-MM-DD, WIB, inklusif). Kosong = sejak awal.
export type ComboSalesRange = { dari?: string; sampai?: string }

// PostgREST memotong hasil di 1000 baris; riwayat penjualan tumbuh terus, jadi dibaca per halaman.
const PAGE = 1000

type OrderItemSaleRow = {
  combo_id: string | null
  order_id: string
  product_id: string
  quantity: number
  price_at_purchase: number
  orders: { created_at: string } | { created_at: string }[] | null
}

// Baris order_items dari pesanan yang dihitung (Lunas, tidak dibatalkan, dalam rentang).
// `kind` = baris paket (combo_id terisi) atau baris satuan produk tertentu (combo_id kosong,
// bukan hadiah promo). null bila query gagal — mis. kolom combo_id belum ada (42703).
async function readSaleRows(
  range: ComboSalesRange,
  kind: { combo: true } | { satuanOf: string[] },
): Promise<OrderItemSaleRow[] | null> {
  const supabase = createAdminClient()
  const rows: OrderItemSaleRow[] = []
  for (let from = 0; ; from += PAGE) {
    let query = supabase
      .from('order_items')
      .select('combo_id, order_id, product_id, quantity, price_at_purchase, orders!inner(created_at)')
      .eq('orders.status_pembayaran', 'PAID')
      .neq('orders.order_status', 'CANCELLED')
    if (range.dari) query = query.gte('orders.created_at', `${range.dari}T00:00:00+07:00`)
    if (range.sampai) query = query.lte('orders.created_at', `${range.sampai}T23:59:59.999+07:00`)
    query =
      'combo' in kind
        ? query.not('combo_id', 'is', null)
        : query.is('combo_id', null).eq('is_promo_item', false).in('product_id', kind.satuanOf)

    const { data, error } = await query.order('id').range(from, from + PAGE - 1)
    if (error) {
      console.error('Gagal membaca penjualan paket:', error.message)
      return null
    }
    rows.push(...((data ?? []) as OrderItemSaleRow[]))
    if (!data || data.length < PAGE) return rows
  }
}

function orderDateOf(row: OrderItemSaleRow): string {
  const o = Array.isArray(row.orders) ? row.orders[0] : row.orders
  return o?.created_at ?? ''
}

// Performa semua paket dalam rentang. Array berisi paket dengan angka 0 bila penjualannya tak
// bisa dibaca (mis. migration combo_id belum dijalankan) — halaman OMS menampilkan 0, bukan error.
export async function getComboPerformance(
  range: ComboSalesRange = {},
  combos?: ProductCombo[],
): Promise<ComboPerformance[]> {
  const list = combos ?? (await readCombos())
  const definitions: ComboDefinition[] = list.map((c) => ({
    id: c.id,
    name: c.name,
    isActive: c.isActive,
    items: c.items.map((i) => ({ productId: i.productId, name: i.name, quantity: i.quantity })),
  }))

  const comboRows = (await readSaleRows(range, { combo: true })) ?? []
  const rows: ComboSaleRow[] = comboRows
    .filter((r) => r.combo_id)
    .map((r) => ({
      comboId: r.combo_id as string,
      orderId: r.order_id,
      productId: r.product_id,
      quantity: r.quantity,
      price: r.price_at_purchase,
      orderDate: orderDateOf(r),
    }))

  const productIds = [
    ...new Set([...definitions.flatMap((d) => d.items.map((i) => i.productId)), ...rows.map((r) => r.productId)]),
  ]
  const satuanUnits = new Map<string, number>()
  if (productIds.length > 0) {
    for (const r of (await readSaleRows(range, { satuanOf: productIds })) ?? []) {
      satuanUnits.set(r.product_id, (satuanUnits.get(r.product_id) ?? 0) + r.quantity)
    }
  }

  // Nama hanya perlu dicari untuk produk yang tak lagi ada di isi paket mana pun.
  const known = new Set(definitions.flatMap((d) => d.items.map((i) => i.productId)))
  const missing = productIds.filter((id) => !known.has(id))
  const productNames = new Map<string, string>()
  if (missing.length > 0) {
    const { data } = await createAdminClient().from('products').select('id, name').in('id', missing)
    for (const p of (data as { id: string; name: string }[] | null) ?? []) productNames.set(p.id, p.name)
  }

  return aggregateComboPerformance({ rows, combos: definitions, satuanUnits, productNames })
}

// Jumlah paket terjual per combo sepanjang masa — kolom "Terjual (Lunas)" di daftar combo OMS.
export async function getComboSalesCount(combos?: ProductCombo[]): Promise<Record<string, number>> {
  const performance = await getComboPerformance({}, combos)
  return Object.fromEntries(performance.map((p) => [p.comboId, p.paketTerjual]))
}

// Membaca satu combo berdasarkan id (beserta itemnya). null bila tidak ditemukan.
export async function getComboById(id: string): Promise<ProductCombo | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('product_combos')
    .select('*, product_combo_items(*)')
    .eq('id', id)
    .maybeSingle()

  if (error) {
    console.error('Gagal membaca combo dari Supabase:', error.message)
    return null
  }

  return data ? rowToCombo(data as ComboRow) : null
}

// === Tulis ===

// Membuat combo baru: insert ke product_combos lalu insert semua item ke product_combo_items.
export async function createCombo(input: ComboInput): Promise<ProductCombo> {
  const supabase = createAdminClient()

  const { data: combo, error: comboError } = await writeComboRow(supabase, input)

  if (comboError?.code === 'PERIOD_MIGRATION') throw new Error(comboError.message)
  if (comboError || !combo) {
    throw new Error(`Gagal menyimpan combo: ${comboError?.message ?? 'tidak diketahui'}`)
  }

  const itemsError = await insertComboItems(supabase, combo.id, input.items)

  if (itemsError) {
    // Rollback manual: hapus combo agar tidak tertinggal tanpa item (cascade ikut bersih)
    await supabase.from('product_combos').delete().eq('id', combo.id)
    throw new Error(`Gagal menyimpan item combo: ${itemsError.message}`)
  }

  const created = await getComboById(combo.id)
  if (!created) throw new Error('Combo tersimpan tetapi gagal dibaca ulang.')
  return created
}

// Memperbarui combo: update product_combos, hapus semua item lama, lalu insert ulang item baru.
// null bila combo tidak ditemukan.
export async function updateCombo(id: string, input: ComboInput): Promise<ProductCombo | null> {
  const supabase = createAdminClient()

  const { data: updated, error: updateError } = await writeComboRow(supabase, input, id)

  if (updateError?.code === 'PERIOD_MIGRATION') throw new Error(updateError.message)
  if (updateError) {
    console.error('Gagal memperbarui combo di Supabase:', updateError.message)
    return null
  }
  if (!updated) return null // combo tidak ditemukan

  // Ganti seluruh item: hapus yang lama lalu insert ulang (pendekatan paling sederhana & konsisten)
  const { error: delError } = await supabase
    .from('product_combo_items')
    .delete()
    .eq('combo_id', id)
  if (delError) {
    console.error('Gagal menghapus item combo lama:', delError.message)
    return null
  }

  const insError = await insertComboItems(supabase, id, input.items)
  if (insError) {
    console.error('Gagal menyisipkan item combo baru:', insError.message)
    return null
  }

  return getComboById(id)
}

// === Ubah status ===

// Mengaktifkan / menonaktifkan combo (kolom is_active). null bila tidak ditemukan.
export async function setComboActive(id: string, isActive: boolean): Promise<ProductCombo | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('product_combos')
    .update({ is_active: isActive })
    .eq('id', id)
    .select('id')
    .maybeSingle()

  if (error) {
    console.error('Gagal mengubah status combo:', error.message)
    return null
  }
  if (!data) return null

  return getComboById(id)
}

// === Hapus ===

// Menghapus combo berdasarkan id. Item ikut terhapus otomatis (ON DELETE CASCADE).
// true bila terhapus, false bila tidak ditemukan.
export type DeleteComboResult = 'deleted' | 'not-found' | 'in-use' | 'error'

// Pesan untuk admin saat paket ditolak dihapus karena sudah pernah terjual.
export const COMBO_IN_USE_MESSAGE =
  'Paket ini sudah pernah terjual, jadi tidak bisa dihapus. Nonaktifkan saja — paket hilang dari toko, riwayat penjualannya tetap utuh.'

// Menghapus combo. Paket yang pernah terjual DITOLAK database (FK order_items.combo_id ON DELETE
// RESTRICT, migration 20261116140000) — dulu penghapusannya memutus hitungan "paket terjual".
export async function deleteCombo(id: string): Promise<DeleteComboResult> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('product_combos')
    .delete()
    .eq('id', id)
    .select('id')

  // 23503 = foreign_key_violation: masih dirujuk baris pesanan.
  if (error?.code === '23503') return 'in-use'
  if (error) {
    console.error('Gagal menghapus combo di Supabase:', error.message)
    return 'error'
  }

  return (data?.length ?? 0) > 0 ? 'deleted' : 'not-found'
}
