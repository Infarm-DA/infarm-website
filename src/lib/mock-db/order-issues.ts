// src/lib/mock-db/order-issues.ts
// Membaca pesanan yang PERLU TINDAKAN manusia dari Supabase, lalu menilainya dengan aturan murni
// di src/lib/order-issues.ts. Dipakai kotak "Perlu tindakan" di dashboard OMS dan sumber
// notifikasi lonceng.
//
// Pola sama dengan notifications.ts: DIHITUNG dari keadaan terkini, bukan dari tabel peristiwa.
// Begitu kolomnya berubah (penjemputan terhapus, refund dicatat), pesanannya lenyap sendiri dari
// daftar — tak ada yang perlu "ditutup".
//
// SERVER-ONLY: memakai createAdminClient() (service_role). Jangan diimpor dari komponen 'use client'.

import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import {
  ORDER_ISSUE_CANDIDATE_FILTER,
  ORDER_ISSUE_CANDIDATE_FILTER_LEGACY,
  ORDER_ISSUE_ORDER,
  classifyOrderIssue,
  type OrderIssueInput,
  type OrderIssueKind,
} from '@/lib/order-issues'

export type OrderIssue = {
  kind: OrderIssueKind
  invoice: string
  customer: string
  total: number
  // Waktu acuan masalahnya — untuk mengurutkan & menampilkan "sejak kapan". Bukan created_at
  // pesanan untuk semua jenis: paket yang tak dijemput dihitung sejak resinya terbit.
  since: string
}

export type OrderIssueSummary = {
  total: number
  byKind: Partial<Record<OrderIssueKind, number>>
  items: OrderIssue[]
}

// Pagar, bukan paginasi: backlog yang menembus angka ini berarti ada yang jauh lebih salah
// daripada kotak ringkasan yang terpotong.
const SOURCE_LIMIT = 500

type IssueRow = OrderIssueInput & {
  nomor_invoice: string | null
  nama_customer: string | null
  jumlah_total: number | null
}

// Penyaringan KASAR di database (ORDER_ISSUE_CANDIDATE_FILTER), penilaian TEPAT di JS —
// kriteria yang bergantung waktu (15 menit, 2 hari) tak praktis ditulis sebagai filter PostgREST.
const ISSUE_COLUMNS =
  'nomor_invoice, nama_customer, jumlah_total, order_status, status_pembayaran, no_tracking, ' +
  'shipment_status, shipment_error, shipment_booked_at, refund_status, invoice_expire_error, invoice_expired_at, created_at'

export async function readOrderIssues(nowMs: number = Date.now()): Promise<OrderIssue[]> {
  const supabase = createAdminClient()
  const baca = (columns: string, filter: string) =>
    supabase
      .from('orders')
      .select(columns)
      .or(filter)
      .order('created_at', { ascending: false })
      .limit(SOURCE_LIMIT)
  const kolomHilang = (e: { code?: string } | null) => e?.code === '42703' || e?.code === 'PGRST204'

  // Kolom yang lahir dari migration belakangan diminta bertahap supaya bisa diulang tanpanya bila
  // belum ada — select/filter ke kolom yang tak dikenal menggagalkan SELURUH query (42703), dan
  // lonceng OMS tak boleh kosong hanya karena satu migration belum dijalankan.
  //   stock_restore_pending → migration 20261111120000 (alarm stok gagal kembali)
  //   pickup_date           → migration 20261009120000 (alarm jadwal jemput)
  //   pickup_failed_at      → migration 20261202120000 (alarm gagal pickup)
  let { data, error } = await baca(
    `${ISSUE_COLUMNS}, pickup_date, stock_restore_pending, pickup_failed_at`,
    ORDER_ISSUE_CANDIDATE_FILTER,
  )
  if (kolomHilang(error)) {
    console.error('[order-issues] kolom pickup_failed_at belum di-migrate — alarm gagal pickup nonaktif')
    ;({ data, error } = await baca(`${ISSUE_COLUMNS}, pickup_date, stock_restore_pending`, ORDER_ISSUE_CANDIDATE_FILTER))
  }
  if (kolomHilang(error)) {
    console.error('[order-issues] kolom stock_restore_pending belum di-migrate — alarm stok gagal kembali nonaktif')
    ;({ data, error } = await baca(`${ISSUE_COLUMNS}, pickup_date`, ORDER_ISSUE_CANDIDATE_FILTER_LEGACY))
  }
  if (kolomHilang(error)) {
    console.error('[order-issues] kolom pickup_date belum di-migrate — alarm jadwal jemput nonaktif')
    ;({ data, error } = await baca(ISSUE_COLUMNS, ORDER_ISSUE_CANDIDATE_FILTER_LEGACY))
  }

  if (error) {
    // Termasuk kolom yang belum di-migrate. Daftar kosong lebih jujur daripada halaman yang
    // gagal dimuat — tapi tetap dicatat, karena kosong di sini bisa berarti "tak ada masalah"
    // ATAU "tak bisa membaca", dan admin tak bisa membedakannya dari layar.
    console.error('[order-issues] gagal membaca kandidat:', error.message)
    return []
  }

  const items: OrderIssue[] = []
  // `as unknown as`: string select yang dirangkai membuat pembantu tipe Supabase menyerah, pola
  // sama dengan PendingReviewRow di notifications.ts.
  for (const row of (data as unknown as IssueRow[]) ?? []) {
    const kind = classifyOrderIssue(row, nowMs)
    if (!kind) continue
    items.push({
      kind,
      invoice: row.nomor_invoice ?? '(tanpa invoice)',
      customer: row.nama_customer?.trim() || 'Pembeli',
      total: row.jumlah_total ?? 0,
      since:
        kind === 'gagal_pickup' && row.pickup_failed_at
          ? row.pickup_failed_at
          : kind === 'jadwal_jemput_terlewat' && row.pickup_date
          ? row.pickup_date
          : kind === 'diproses_terlalu_lama' && row.shipment_booked_at
            ? row.shipment_booked_at
            : row.created_at,
    })
  }

  // Jenis paling mendesak dulu; di dalam satu jenis, yang paling lama menunggu dulu.
  const rank = new Map(ORDER_ISSUE_ORDER.map((k, i) => [k, i]))
  items.sort((a, b) => {
    const r = (rank.get(a.kind) ?? 99) - (rank.get(b.kind) ?? 99)
    return r !== 0 ? r : a.since.localeCompare(b.since)
  })
  return items
}

