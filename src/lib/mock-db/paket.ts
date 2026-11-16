// src/lib/mock-db/paket.ts
// Akses data isi produk paket (public.product_paket_items) — SERVER ONLY (service_role, tabelnya
// dikunci RLS tanpa policy publik). Aturan murninya ada di src/lib/paket.ts.
//
// TAHAN sebelum migration 20261027120000 dijalankan: "tabel tak ada" dibaca sebagai "belum ada
// paket" (peta kosong), sehingga seluruh aplikasi berjalan persis seperti sebelum fitur ini.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { isMissingWarehouseSchema } from '@/lib/mock-db/warehouses'
import {
  expandPaketRequirements,
  parsePaketItemsPayload,
  validatePaketComposition,
  type PaketComponentInfo,
  type PaketItem,
} from '@/lib/paket'

type PaketItemRow = {
  paket_id: string
  component_product_id: string
  component_variant_id: string | null
  quantity: number
}

function rowToItem(row: PaketItemRow): PaketItem {
  return row.component_variant_id
    ? { productId: row.component_product_id, variantId: row.component_variant_id, quantity: row.quantity }
    : { productId: row.component_product_id, quantity: row.quantity }
}

// Urutan stabil (sama dengan urutan penguncian di RPC) supaya tampilan & log tak berubah-ubah.
function sortItems(items: PaketItem[]): PaketItem[] {
  return items.sort(
    (a, b) =>
      a.productId.localeCompare(b.productId) || (a.variantId ?? '').localeCompare(b.variantId ?? ''),
  )
}

function groupByPaket(rows: PaketItemRow[]): Map<string, PaketItem[]> {
  const map = new Map<string, PaketItem[]>()
  for (const row of rows) {
    const list = map.get(row.paket_id) ?? []
    list.push(rowToItem(row))
    map.set(row.paket_id, list)
  }
  for (const list of map.values()) sortItems(list)
  return map
}

// Isi paket per id paket. `paketIds` kosong/tak diisi → SELURUH paket. Produk yang bukan paket tak
// muncul di peta. Peta kosong bila tabel belum ada atau gagal dibaca.
export async function readPaketItems(paketIds?: string[]): Promise<Map<string, PaketItem[]>> {
  const ids = paketIds ? [...new Set(paketIds.filter(Boolean))] : undefined
  if (ids && ids.length === 0) return new Map()

  const supabase = createAdminClient()
  let query = supabase
    .from('product_paket_items')
    .select('paket_id, component_product_id, component_variant_id, quantity')
  if (ids) query = query.in('paket_id', ids)

  const { data, error } = await query
  if (error) {
    if (!isMissingWarehouseSchema(error)) console.error('Gagal membaca isi paket:', error.message)
    return new Map()
  }
  return groupByPaket((data as PaketItemRow[]) ?? [])
}

// Id paket yang memakai produk ini sebagai isi (dengan atau tanpa varian).
export async function readPaketIdsUsingComponent(productId: string): Promise<string[]> {
  const rows = await readPaketRowsByComponent(productId)
  return [...new Set(rows.map((r) => r.paket_id))]
}

// true bila produk ini dipakai paket mana pun sebagai isi TANPA varian. Produk semacam itu tak boleh
// diberi varian: stoknya akan pindah ke baris varian dan isi paketnya tak lagi bisa dihitung.
export async function isUsedAsPlainComponent(productId: string): Promise<boolean> {
  const rows = await readPaketRowsByComponent(productId)
  return rows.some((r) => r.component_variant_id === null)
}

// true bila varian ini menjadi isi paket mana pun (FK RESTRICT akan menolak penghapusannya).
export async function isVariantUsedInPaket(variantId: string): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('product_paket_items')
    .select('id')
    .eq('component_variant_id', variantId)
    .limit(1)
  if (error) {
    if (!isMissingWarehouseSchema(error)) console.error('Gagal memeriksa pemakaian varian di paket:', error.message)
    return false
  }
  return (data ?? []).length > 0
}

async function readPaketRowsByComponent(productId: string): Promise<PaketItemRow[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('product_paket_items')
    .select('paket_id, component_product_id, component_variant_id, quantity')
    .eq('component_product_id', productId)
  if (error) {
    if (!isMissingWarehouseSchema(error)) console.error('Gagal membaca paket pemakai produk:', error.message)
    return []
  }
  return (data as PaketItemRow[]) ?? []
}

// Menimpa seluruh isi satu paket. Hapus-lalu-sisipkan (dua pernyataan, bukan satu transaksi):
// bila sisipan gagal, paket tertinggal KOSONG — stoknya terbaca 0 dan tak bisa dibeli, keadaan
// yang aman dan langsung terlihat admin, bukan isi setengah jadi. Melempar Error berisi pesan
// database (mis. penolakan trigger cek_komponen_paket) supaya route bisa menampilkannya.
export async function replacePaketItems(paketId: string, items: PaketItem[]): Promise<void> {
  const supabase = createAdminClient()
  const { error: deleteError } = await supabase
    .from('product_paket_items')
    .delete()
    .eq('paket_id', paketId)
  if (deleteError) throw new Error(`Gagal mengganti isi paket: ${deleteError.message}`)
  if (items.length === 0) return

  const { error } = await supabase.from('product_paket_items').insert(
    items.map((item) => ({
      paket_id: paketId,
      component_product_id: item.productId,
      component_variant_id: item.variantId ?? null,
      quantity: item.quantity,
    })),
  )
  if (error) throw new Error(`Gagal menyimpan isi paket: ${error.message}`)
}

// Info produk calon isi paket: dasar validatePaketComposition + label SKU untuk log & tampilan OMS.
export type ComponentInfo = PaketComponentInfo & {
  sku: string
  name: string
  archived: boolean
  variants: { id: string; sku: string; name: string }[]
}

export async function readComponentInfo(productIds: string[]): Promise<Map<string, ComponentInfo>> {
  const ids = [...new Set(productIds.filter(Boolean))]
  const out = new Map<string, ComponentInfo>()
  if (ids.length === 0) return out

  const supabase = createAdminClient()
  const [{ data: products }, { data: variants }, paketMap] = await Promise.all([
    supabase.from('products').select('id, sku, name, archived').in('id', ids),
    supabase.from('product_variants').select('id, product_id, sku, nama_varian').in('product_id', ids),
    readPaketItems(ids),
  ])

  const variantsOf = new Map<string, { id: string; sku: string; name: string }[]>()
  for (const v of (variants as { id: string; product_id: string; sku: string; nama_varian: string }[] | null) ?? []) {
    const list = variantsOf.get(v.product_id) ?? []
    list.push({ id: v.id, sku: v.sku, name: v.nama_varian })
    variantsOf.set(v.product_id, list)
  }
  for (const p of (products as { id: string; sku: string; name: string; archived: boolean }[] | null) ?? []) {
    const own = variantsOf.get(p.id) ?? []
    out.set(p.id, {
      sku: p.sku,
      name: p.name,
      archived: p.archived,
      isPaket: paketMap.has(p.id),
      variantIds: own.map((v) => v.id),
      variants: own,
    })
  }
  return out
}

// Membaca & memvalidasi `paketItems` kiriman OMS (create/update). `paketId` diisi saat mengedit
// produk yang sudah ada: produk itu tak boleh sedang menjadi isi paket lain (tak bersarang) dan tak
// boleh bervarian (paket tak punya varian).
export async function parseAndValidatePaket(
  raw: unknown,
  paketId?: string,
): Promise<{ items: PaketItem[]; info: Map<string, ComponentInfo> } | { error: string }> {
  const parsed = parsePaketItemsPayload(raw)
  if ('error' in parsed) return parsed

  const info = await readComponentInfo(parsed.items.map((i) => i.productId))
  const error = validatePaketComposition(parsed.items, { paketId, productOf: (id) => info.get(id) })
  if (error) return { error }

  if (paketId) {
    if ((await readPaketIdsUsingComponent(paketId)).length > 0) {
      return { error: 'Produk ini dipakai sebagai isi paket lain, jadi tidak bisa dijadikan paket.' }
    }
    const { data } = await createAdminClient()
      .from('product_variants')
      .select('id')
      .eq('product_id', paketId)
      .limit(1)
    if ((data ?? []).length > 0) return { error: 'Produk bervarian tidak bisa dijadikan paket.' }
  }
  return { items: parsed.items, info }
}

// Label ringkas satu isi paket, mis. "INF-BN-050 ×2" — untuk log aktivitas (selisih isi paket).
export function paketItemLabels(items: PaketItem[], info: Map<string, ComponentInfo>): string[] {
  return items.map((item) => {
    const product = info.get(item.productId)
    const variant = item.variantId ? product?.variants.find((v) => v.id === item.variantId) : undefined
    return `${variant?.sku ?? product?.sku ?? item.productId} ×${item.quantity}`
  })
}

// Kebutuhan stok pesanan dengan baris paket diganti komponennya (lihat expandPaketRequirements).
// Satu query untuk semua baris; tanpa paket di keranjang hasilnya identik dengan masukannya.
export async function expandRequirementsWithPaket<
  T extends { productId: string; variantId?: string; quantity: number },
>(reqs: readonly T[]): Promise<{ productId: string; variantId?: string; quantity: number }[]> {
  const candidateIds = reqs.filter((r) => !r.variantId).map((r) => r.productId)
  const compByPaket = await readPaketItems(candidateIds)
  return expandPaketRequirements(reqs, compByPaket)
}
