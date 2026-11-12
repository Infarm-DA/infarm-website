// src/lib/mock-db/order-idempotency.ts
// Akses tabel order_idempotency_keys (audit U3) — SERVER ONLY (service_role; RLS tanpa policy).
//
// Setiap fungsi membedakan "tabel belum ada" (UNAVAILABLE → pembuatan pesanan jalan seperti dulu,
// tanpa perlindungan) dari galat lain. Pembuatan pesanan TIDAK boleh mati karena tabel pembantu ini.

import 'server-only'
import { createHash } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/server'
import type { OrderIdempotencyRow } from '@/lib/order-idempotency'

const LOG = '[order-idempotency]'
const TABLE = 'order_idempotency_keys'

function isMissingTable(error: { code?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205'
}

// SHA-256 heksadesimal dari teks kanonik isi permintaan.
export function hashOrderRequest(canonical: string): string {
  return createHash('sha256').update(canonical).digest('hex')
}

// Membaca satu kunci. null = belum pernah dipakai; 'UNAVAILABLE' = tabel belum ada / galat baca.
export async function readOrderIdempotencyKey(
  key: string,
): Promise<OrderIdempotencyRow | null | 'UNAVAILABLE'> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from(TABLE)
    .select('request_hash, invoice, claimed_at')
    .eq('key', key)
    .maybeSingle()
  if (error) {
    console.error(
      `${LOG} gagal membaca kunci` +
        (isMissingTable(error) ? ' (migration 20261111130000 belum dijalankan)' : `: ${error.message}`),
    )
    return 'UNAVAILABLE'
  }
  if (!data) return null
  const row = data as { request_hash: string; invoice: string | null; claimed_at: string }
  return { requestHash: row.request_hash, invoice: row.invoice, claimedAt: row.claimed_at }
}

// Mengklaim kunci tepat sebelum pesanan disimpan. Primary key menjamin hanya SATU klaim menang.
export async function claimOrderIdempotencyKey(
  key: string,
  requestHash: string,
): Promise<'CLAIMED' | 'EXISTS' | 'UNAVAILABLE'> {
  const supabase = createAdminClient()
  const { error } = await supabase.from(TABLE).insert({ key, request_hash: requestHash })
  if (!error) return 'CLAIMED'
  if (error.code === '23505') return 'EXISTS'
  console.error(`${LOG} gagal mengklaim kunci: ${error.message}`)
  return 'UNAVAILABLE'
}

// Mengambil alih klaim basi — bersyarat pada claimed_at yang terbaca dan invoice masih kosong,
// supaya dua permintaan yang sama-sama melihat klaim basi tak bisa sama-sama menang.
export async function takeOverOrderIdempotencyKey(key: string, staleClaimedAt: string): Promise<boolean> {
  const supabase = createAdminClient()
  const { data, error } = await supabase
    .from(TABLE)
    .update({ claimed_at: new Date().toISOString() })
    .eq('key', key)
    .eq('claimed_at', staleClaimedAt)
    .is('invoice', null)
    .select('key')
  if (error) {
    console.error(`${LOG} gagal mengambil alih klaim basi: ${error.message}`)
    return false
  }
  return (data?.length ?? 0) > 0
}

// Mencatat invoice setelah pesanan tersimpan — sejak saat ini kunci menjawab invoice yang sama.
export async function completeOrderIdempotencyKey(key: string, invoice: string): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase.from(TABLE).update({ invoice }).eq('key', key)
  if (error) {
    // Pesanannya sudah nyata. Klaim yang tertinggal tanpa invoice akan menjawab 409 selama 2 menit,
    // lalu boleh diambil alih — celah yang didokumentasikan di lib/order-idempotency.ts.
    console.error(`${LOG} invoice=${invoice} GAGAL dicatat di kunci: ${error.message}`)
  }
}

// Melepas klaim saat pesanan GAGAL dibuat (stok habis, kuota promo, galat) — supaya pembeli bisa
// mencoba lagi dengan kunci yang sama. Hanya klaim tanpa invoice yang dihapus.
export async function releaseOrderIdempotencyKey(key: string): Promise<void> {
  const supabase = createAdminClient()
  const { error } = await supabase.from(TABLE).delete().eq('key', key).is('invoice', null)
  if (error) console.error(`${LOG} gagal melepas klaim: ${error.message}`)
}
