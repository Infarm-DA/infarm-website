// src/lib/mock-db/stock-restore.ts
// Akses kolom orders.stock_restore_pending (audit U4) — SERVER ONLY (service_role).
//
// Semua penulisan BERSYARAT pada `at` yang terakhir dibaca: kolom ini bisa disentuh dua pemicu
// sekaligus (cron pagi dan tombol admin), dan stok yang dikembalikan dua kali sama buruknya
// dengan stok yang tak pernah kembali — itu oversell.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { parseStockRestorePending, type StockRestorePending } from '@/lib/stock-restore'

const LOG = '[stock-restore]'

// Kolom belum di-migrate → fitur ini diam, perilaku lama (hanya log) tetap berlaku.
function isMissingColumn(error: { code?: string } | null): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}

// Menyimpan tanda stok yang gagal kembali. Dipanggil sekali, tepat setelah pembatalan.
// false = tanda tak tersimpan (kolom belum ada / galat) — pemanggil cukup mencatat log.
export async function saveStockRestorePending(
  invoice: string,
  pending: StockRestorePending,
): Promise<boolean> {
  const supabase = createAdminClient()
  const { error } = await supabase
    .from('orders')
    .update({ stock_restore_pending: pending })
    .eq('nomor_invoice', invoice)
  if (error) {
    console.error(
      `${LOG} invoice=${invoice} tanda stok gagal kembali TAK TERSIMPAN` +
        (isMissingColumn(error) ? ' (migration 20261111120000 belum dijalankan)' : `: ${error.message}`),
    )
    return false
  }
  return true
}

// Membaca tanda satu pesanan. null = tak ada yang tertunda (atau kolom belum ada).
export async function readStockRestorePending(invoice: string): Promise<StockRestorePending | null> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('stock_restore_pending')
    .eq('nomor_invoice', invoice)
    .maybeSingle()
  if (error) {
    if (!isMissingColumn(error)) console.error(`${LOG} invoice=${invoice} gagal dibaca:`, error.message)
    return null
  }
  return parseStockRestorePending((data as { stock_restore_pending?: unknown } | null)?.stock_restore_pending)
}

// Nomor invoice pesanan yang masih punya stok tertunda, yang paling lama dulu.
export async function readInvoicesWithPendingStock(limit: number): Promise<string[]> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .select('nomor_invoice')
    .not('stock_restore_pending', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit)
  if (error) {
    if (!isMissingColumn(error)) console.error(`${LOG} gagal membaca daftar:`, error.message)
    return []
  }
  return ((data as { nomor_invoice: string | null }[]) ?? [])
    .map((r) => r.nomor_invoice)
    .filter((v): v is string => Boolean(v))
}

// Mengganti isi tanda HANYA bila `at` di database masih sama dengan yang dibaca pemanggil.
// `next` null = kosongkan (semua stok sudah kembali). true = penulisan menang.
export async function replaceStockRestorePending(
  invoice: string,
  expectedAt: string,
  next: StockRestorePending | null,
): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from('orders')
    .update({ stock_restore_pending: next })
    .eq('nomor_invoice', invoice)
    .eq('stock_restore_pending->>at', expectedAt)
    .select('nomor_invoice')
  if (error) {
    console.error(`${LOG} invoice=${invoice} gagal memperbarui tanda:`, error.message)
    return false
  }
  return (data?.length ?? 0) > 0
}
