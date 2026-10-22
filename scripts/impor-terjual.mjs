// scripts/impor-terjual.mjs
// CSV "terjual di channel lain" → file SQL untuk dijalankan di Supabase SQL Editor.
//
//   node scripts/impor-terjual.mjs "<file.csv>"
//
// CSV: kolom `sku` dan `terjual` (pemisah ; atau ,), satu baris per produk. Angka = unit terjual
// NYATA di marketplace/mitra menurut laporan penjualan — bukan perkiraan. Template:
// scripts/templates/template-terjual-channel-lain.csv. Panduan: docs/terjual-channel-lain.md.
//
// Skrip ini TIDAK menyentuh database dan tak butuh kunci apa pun. Ia hanya menulis
// "<file>.sql" di sebelah CSV-nya; pemilik yang menjalankannya. SQL-nya:
//   - mengisi/menimpa angka produk yang ada di CSV (produk lain tidak berubah);
//   - diakhiri SELECT yang mendaftar SKU yang tak ditemukan di tabel products.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Membaca isi CSV → { baris: [{ sku, terjual }], galat: [pesan] }. Fungsi murni (diuji).
export function parseTerjualCsv(teks) {
  const lines = teks.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim() !== '')
  if (lines.length === 0) return { baris: [], galat: ['File kosong.'] }
  const sep = lines[0].includes(';') ? ';' : ','
  const head = lines[0].split(sep).map((h) => h.trim().toLowerCase())
  const iSku = head.indexOf('sku')
  const iJml = head.indexOf('terjual')
  if (iSku < 0 || iJml < 0) return { baris: [], galat: ['Baris pertama wajib berisi kolom "sku" dan "terjual".'] }

  const baris = []
  const galat = []
  const seen = new Map()
  lines.slice(1).forEach((line, i) => {
    const no = i + 2
    const cols = line.split(sep)
    const sku = (cols[iSku] ?? '').trim()
    const raw = (cols[iJml] ?? '').trim().replace(/\./g, '')
    if (!sku) return galat.push(`Baris ${no}: SKU kosong.`)
    if (!/^\d+$/.test(raw)) return galat.push(`Baris ${no} (${sku}): "terjual" harus angka bulat ≥ 0, bukan "${cols[iJml] ?? ''}".`)
    if (seen.has(sku)) return galat.push(`Baris ${no}: SKU ${sku} sudah ada di baris ${seen.get(sku)}.`)
    seen.set(sku, no)
    baris.push({ sku, terjual: Number(raw) })
  })
  return { baris, galat }
}

const q = (s) => `'${s.replace(/'/g, "''")}'`

// Baris → SQL (upsert per SKU + daftar SKU tak dikenal). Fungsi murni (diuji).
export function buildTerjualSql(baris) {
  const values = baris.map((b) => `  (${q(b.sku)}, ${b.terjual})`).join(',\n')
  return `-- Dihasilkan scripts/impor-terjual.mjs — ${baris.length} produk.
-- Mengisi/menimpa terjual_channel_lain untuk SKU di bawah; produk lain tidak berubah.
with data(sku, terjual) as (values
${values}
)
insert into public.terjual_channel_lain (product_id, terjual, updated_at)
select p.id, d.terjual, now()
from data d join public.products p on p.sku = d.sku
on conflict (product_id) do update set terjual = excluded.terjual, updated_at = now();

-- SKU yang TIDAK ditemukan di products (tidak diisi). Kosong = semua cocok.
select d.sku as sku_tidak_ditemukan
from (values
${values}
) d(sku, terjual)
left join public.products p on p.sku = d.sku
where p.id is null;
`
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2]
  if (!file) {
    console.error('Pakai: node scripts/impor-terjual.mjs "<file.csv>"')
    process.exit(1)
  }
  const { baris, galat } = parseTerjualCsv(readFileSync(file, 'utf8'))
  if (galat.length > 0) {
    console.error(`CSV belum bisa dipakai (${galat.length} masalah):`)
    for (const g of galat) console.error(`  - ${g}`)
    process.exit(1)
  }
  if (baris.length === 0) {
    console.error('Tidak ada baris data di CSV.')
    process.exit(1)
  }
  const out = file.replace(/\.csv$/i, '') + '.sql'
  writeFileSync(out, buildTerjualSql(baris), 'utf8')
  const total = baris.reduce((s, b) => s + b.terjual, 0)
  console.log(`${baris.length} produk, total ${total.toLocaleString('id-ID')} unit → ${out}`)
  console.log('Jalankan isi file itu di Supabase → SQL Editor. Cek hasil SELECT terakhir: SKU yang tidak ditemukan.')
}
