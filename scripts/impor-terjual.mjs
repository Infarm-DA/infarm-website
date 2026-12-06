// scripts/impor-terjual.mjs
// Mengisi src/data/terjual-channel-lain.json — angka "terjual" produk di channel lain (marketplace,
// mitra) yang ikut ditampilkan di toko saat saklar nyala. TANPA database (keputusan pemilik
// 2026-10-22): datanya di kode, berlaku setelah di-commit & di-deploy. Panduan:
// docs/terjual-channel-lain.md.
//
//   node scripts/impor-terjual.mjs "<file.csv>"     isi angka dari CSV (menimpa seluruh daftar)
//   node scripts/impor-terjual.mjs --saklar nyala    tampilkan angka gabungan
//   node scripts/impor-terjual.mjs --saklar mati     kembali ke angka website saja
//
// CSV: kolom `sku` dan `terjual` (pemisah ; atau ,). Angka = unit terjual NYATA menurut laporan
// penjualan — bukan perkiraan. Template: scripts/templates/template-terjual-channel-lain.csv.

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DATA = fileURLToPath(new URL('../src/data/terjual-channel-lain.json', import.meta.url))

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

// Isi file data baru dari baris CSV. Saklar dipertahankan dari data lama. Fungsi murni (diuji).
export function buildTerjualData(baris, lama, tanggal) {
  const terjual = {}
  for (const b of [...baris].sort((a, b) => a.sku.localeCompare(b.sku))) if (b.terjual > 0) terjual[b.sku] = b.terjual
  return { tampilkan: lama?.tampilkan === true, diperbarui: tanggal, terjual }
}

const tulis = (data) => writeFileSync(DATA, JSON.stringify(data, null, 2) + '\n', 'utf8')
const baca = () => JSON.parse(readFileSync(DATA, 'utf8'))

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [arg, nilai] = process.argv.slice(2)
  if (arg === '--saklar') {
    if (nilai !== 'nyala' && nilai !== 'mati') {
      console.error('Pakai: --saklar nyala | --saklar mati')
      process.exit(1)
    }
    const data = baca()
    data.tampilkan = nilai === 'nyala'
    tulis(data)
    console.log(`Saklar ${nilai.toUpperCase()} → ${DATA}. Berlaku di toko setelah di-commit & di-deploy.`)
  } else if (arg) {
    const { baris, galat } = parseTerjualCsv(readFileSync(arg, 'utf8'))
    if (galat.length > 0) {
      console.error(`CSV belum bisa dipakai (${galat.length} masalah):`)
      for (const g of galat) console.error(`  - ${g}`)
      process.exit(1)
    }
    if (baris.length === 0) {
      console.error('Tidak ada baris data di CSV.')
      process.exit(1)
    }
    const tanggal = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })
    const data = buildTerjualData(baris, baca(), tanggal)
    tulis(data)
    const total = baris.reduce((s, b) => s + b.terjual, 0)
    console.log(`${Object.keys(data.terjual).length} SKU, total ${total.toLocaleString('id-ID')} unit → ${DATA}`)
    console.log(`Saklar: ${data.tampilkan ? 'NYALA' : 'MATI'}. Berlaku di toko setelah di-commit & di-deploy.`)
  } else {
    console.error('Pakai: node scripts/impor-terjual.mjs "<file.csv>"  |  --saklar nyala|mati')
    process.exit(1)
  }
}
