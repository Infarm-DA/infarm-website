// src/lib/mock-db/terjual-channel-lain.ts
// Membaca jumlah terjual produk di channel lain (tabel terjual_channel_lain, migration
// 20261022120000). SERVER ONLY — service role; tabelnya RLS tanpa policy publik.
//
// Tak ada fungsi tulis di sini, sengaja: pengisiannya lewat SQL yang dihasilkan
// scripts/impor-terjual.mjs dan dijalankan pemilik di Supabase (lihat docs/terjual-channel-lain.md).

import { createAdminClient } from '@/lib/supabase/server'

// Peta product_id → unit terjual di channel lain. Kosong bila tabel belum ada / gangguan baca —
// toko lalu menampilkan angka website saja, bukan error.
export async function readTerjualChannelLain(): Promise<Record<string, number>> {
  const supabase = createAdminClient()
  const { data, error } = await supabase.from('terjual_channel_lain').select('product_id, terjual')
  if (error) {
    console.error('Gagal membaca terjual_channel_lain:', error.message)
    return {}
  }
  const hasil: Record<string, number> = {}
  for (const r of (data ?? []) as { product_id: string; terjual: number }[]) hasil[r.product_id] = r.terjual
  return hasil
}
