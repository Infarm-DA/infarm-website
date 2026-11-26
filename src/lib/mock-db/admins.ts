// src/lib/mock-db/admins.ts
// Akses data akun admin OMS (tabel public.admin_users) + verifikasi password.
// SERVER-ONLY: memakai createAdminClient() (service_role) & node:crypto. Jangan diimpor dari 'use client'.
//
// Password disimpan sebagai hash scrypt berformat "saltHex:hashHex" (tanpa dependency eksternal).
// Login memverifikasi via verifyPassword; seed admin awal lewat SQL (lihat supabase/migrations).

import 'server-only'
import { createHash, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/server'

const SCRYPT_KEYLEN = 64

// === Daftar hitam kredensial yang sudah bocor (temuan SEC-011) ===
//
// Migration 20260708120000 dulu men-seed akun OMS pertama dengan password lemah BESERTA hash-nya,
// keduanya tertulis polos di file yang ikut ter-commit. Password itu sudah dirotasi di database,
// tapi rotasi saja belum menutup lubangnya: hash lama masih hidup di riwayat Git, di setiap klon
// repo, dan di setiap backup database. Satu `git revert`, satu restore, atau satu migration yang
// dijalankan ulang sudah cukup untuk menghidupkannya kembali tanpa ada yang sadar.
//
// Karena itu penolakannya dipasang di sini, di jalur login — bukan hanya di data. Selama hash
// tersimpan cocok dengan salah satu entri di bawah, login DITOLAK berapa pun kali password yang
// benar dimasukkan.
//
// Yang disimpan SIDIK JARI SHA-256 dari password_hash-nya, bukan hash itu sendiri. Sengaja: menaruh
// hash aslinya di sini sama saja memindahkan kebocoran dari satu file ke file lain. Sidik jari
// cukup untuk mencocokkan, tapi tak bisa dipakai menyerang apa pun.
//
// Menambah entri baru bila suatu saat ada kredensial bocor lagi:
//   node -e "console.log(require('node:crypto').createHash('sha256').update('<password_hash>').digest('hex'))"
const KNOWN_COMPROMISED_HASHES = new Set<string>([
  // Seed 'admin@infarm.id' dari migration 20260708120000 versi awal (bocor via Git).
  '80348f571c757ae8021f21f59f331228034c7d02ba7be99510ab5fb24eb2d797',
])

// true bila password_hash tersimpan adalah kredensial yang sudah diketahui bocor.
function isCompromisedHash(storedHash: string): boolean {
  return KNOWN_COMPROMISED_HASHES.has(createHash('sha256').update(storedHash).digest('hex'))
}

type AdminRow = {
  id: string
  username: string
  password_hash: string
  name: string | null
  is_active: boolean
  role?: string | null
  boleh_refund?: boolean | null
}

// Peran akun OMS (kolom admin_users.role, migration 20260814120000).
// 'admin' = akses penuh termasuk menulis stok; 'staff' = hanya melihat stok.
export type AdminRole = 'admin' | 'staff'

// Identitas admin yang dipakai guard & pencatatan riwayat.
// canRefund = izin pengembalian dana (kolom admin_users.boleh_refund), TERPISAH dari peran.
// Keputusan pemilik 26 Nov 2026: hanya akun tim FAT yang boleh "Kembalikan lewat Midtrans" dan
// "Catat pengembalian", walau admin lain juga berperan 'admin'.
export type AdminIdentity = { id: string; name: string; role: AdminRole; canRefund: boolean }

// Menormalkan nilai kolom role. Nilai tak dikenal / kolom belum di-migrate → 'admin', supaya
// menambahkan fitur role TIDAK pernah mengunci admin yang sudah ada dari pekerjaannya.
function toRole(value: string | null | undefined): AdminRole {
  return value?.trim().toLowerCase() === 'staff' ? 'staff' : 'admin'
}

// === Baca baris admin_users dengan jalur cadangan kolom ===
//
// Kolom yang lahir belakangan (role 14 Agu, boleh_refund 26 Nov 2026) bisa belum di-migrate di
// sebuah database. 42703 (kolom tak ada) → coba set berikutnya. Urutannya PENTING: kalau hanya
// boleh_refund yang belum ada, set kedua masih membaca role — melompat langsung ke set tanpa role
// akan memperlakukan akun 'staff' sebagai 'admin'. boleh_refund yang tak terbaca = TIDAK boleh
// refund (gagal-tertutup, karena izin ini memindahkan uang).
const ADMIN_COLUMN_SETS = [
  'id, username, name, is_active, role, boleh_refund',
  'id, username, name, is_active, role',
  'id, username, name, is_active',
] as const

type AdminLookup = { by: 'id' | 'username'; value: string }
type DbError = { code?: string; message: string }

async function readAdminRow(
  lookup: AdminLookup,
  withPassword: boolean,
): Promise<{ data: AdminRow | null; error: DbError | null }> {
  const supabase = createAdminClient()
  let lastError: DbError | null = null
  for (const cols of ADMIN_COLUMN_SETS) {
    const query = supabase.from('admin_users').select(withPassword ? `${cols}, password_hash` : cols)
    const { data, error } =
      lookup.by === 'id'
        ? await query.eq('id', lookup.value).maybeSingle()
        : await query.ilike('username', lookup.value).maybeSingle()
    if (error?.code === '42703') {
      lastError = error
      continue
    }
    return { data: (data as unknown as AdminRow | null) ?? null, error }
  }
  return { data: null, error: lastError }
}

function toIdentity(row: AdminRow): AdminIdentity {
  // admin_users TIDAK punya kolom email; nama tampilan = name, fallback ke username.
  return {
    id: row.id,
    name: row.name ?? row.username,
    role: toRole(row.role),
    canRefund: row.boleh_refund === true,
  }
}

// Membuat hash password scrypt berformat "saltHex:hashHex" (dipakai saat seeding/ganti password).
export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN)
  return `${salt.toString('hex')}:${hash.toString('hex')}`
}

// Memverifikasi password terhadap hash tersimpan. Perbandingan waktu-konstan (anti timing attack).
export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(':')
  if (!saltHex || !hashHex) return false
  try {
    const salt = Buffer.from(saltHex, 'hex')
    const expected = Buffer.from(hashHex, 'hex')
    const actual = scryptSync(password, salt, expected.length)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

// Mengambil identitas admin (termasuk peran) dari id sesi — dipakai guard otorisasi dan untuk
// mengisi kolom "diubah oleh" pada riwayat mutasi stok.
// null bila tak ditemukan (mis. akun sudah dihapus tapi cookie sesinya masih ada di browser),
// bila akunnya NONAKTIF, atau bila database tak terbaca.
//
// Kenapa is_active ikut diperiksa di sini (SEC-064): cookie sesi hanya membuktikan "server pernah
// memberi tiket ini", bukan "pemiliknya masih boleh masuk". Dulu akun yang dinonaktifkan tetap
// bisa memakai sesinya sampai cookie kedaluwarsa (12 jam, atau 30 hari dengan "Ingat Saya"), dan
// satu-satunya cara memutusnya adalah merotasi OMS_SESSION_SECRET — yang ikut mengeluarkan semua
// admin lain. Sekarang menonaktifkan akun langsung memutus sesinya pada permintaan berikutnya.
// Galat database → null (gagal-tertutup): area admin lebih baik menolak sesaat daripada
// meloloskan akun yang statusnya tak bisa dipastikan.
export async function getAdminById(id: string): Promise<AdminIdentity | null> {
  // Kolom yang belum di-migrate dilewati lewat jalur cadangan readAdminRow — tanpa itu halaman OMS
  // mati total sebelum migration dijalankan.
  const { data: row, error } = await readAdminRow({ by: 'id', value: id }, false)

  if (error) {
    console.error('Gagal membaca admin by id dari Supabase:', error.message)
    return null
  }
  // `!== true`, bukan `=== false`: nilai NULL juga ditolak — akun yang statusnya tak jelas
  // tidak dianggap aktif.
  if (!row || row.is_active !== true) return null
  return toIdentity(row)
}

// === Batas panjang input login (menutup separuh SEC-023) ===
//
// Tanpa batas, kolom identitas login menerima string sepanjang apa pun. Untuk password itu bukan
// sekadar kotor: verifyPassword menjalankan scrypt, yang biayanya ikut naik bersama panjang
// masukan — permintaan login berisi password beberapa megabyte adalah cara murah membebani CPU
// server. Ambangnya sengaja longgar (254 = batas panjang alamat email pada RFC 5321) supaya tak
// ada kredensial sah yang tertolak; yang ditolak hanyalah masukan yang jelas bukan kredensial.
const USERNAME_MAX_LENGTH = 254
const PASSWORD_MAX_LENGTH = 1024

// Meng-escape karakter yang bermakna WILDCARD pada pattern matching Postgres, agar ilike kembali
// berperilaku sebagai pencocokan persis (menutup separuh SEC-023).
//
// Ini BUKAN soal SQL injection — query-nya sudah terparametrisasi. Masalahnya kontrak: ilike
// memperlakukan '%' sebagai "berapa pun karakter" dan '_' sebagai "tepat satu karakter", jadi
// username berisi satu tanda persen tunggal cocok dengan baris admin MANA PUN. Baris pertama yang
// terambil itu lalu diadu passwordnya — penyerang tak perlu tahu satu pun username yang sah.
//
// '*' ikut di-escape karena PostgREST menerjemahkannya menjadi '%' sebelum query sampai ke SQL.
// Konsekuensi kecil yang disadari: sesudah terjemahan itu, '*' yang kita escape menjadi '%'
// literal, jadi mengetik '*' akan mencari username yang benar-benar mengandung '%'. Tidak ada
// dampaknya di sini karena username berupa alamat email, dan yang penting sudah tercapai: tak ada
// lagi input yang berperilaku sebagai wildcard.
//
// ilike (bukan eq) DIPERTAHANKAN dengan sengaja: akun admin hanya dibuat lewat SQL manual oleh
// operator, jadi kapitalisasi username yang tersimpan tidak bisa dijamin, dan beralih ke
// pencocokan case-sensitive berisiko mengunci admin yang sah di luar sistemnya sendiri.
function escapeLikeWildcards(value: string): string {
  return value.replace(/[\\%_*]/g, (ch) => `\\${ch}`)
}

// Mencari admin aktif berdasarkan username (case-insensitive) & memverifikasi password.
// Mengembalikan { id, name } bila cocok, atau null bila tidak ada / password salah / nonaktif.
export async function authenticateAdmin(
  username: string,
  password: string,
): Promise<AdminIdentity | null> {
  const trimmed = username.trim()

  // Tolak sebelum menyentuh DB maupun scrypt — lihat catatan batas panjang di atas.
  if (!trimmed || trimmed.length > USERNAME_MAX_LENGTH) return null
  if (password.length > PASSWORD_MAX_LENGTH) return null

  const lookup = escapeLikeWildcards(trimmed)

  // Kolom yang belum di-migrate → login tetap harus bisa jalan (lihat readAdminRow).
  const { data: row, error } = await readAdminRow({ by: 'username', value: lookup }, true)

  if (error) {
    console.error('Gagal membaca admin dari Supabase:', error.message)
    return null
  }
  if (!row || !row.is_active) return null

  // Kredensial yang sudah diketahui bocor ditolak SEBELUM password diperiksa — tak peduli
  // passwordnya benar. Lihat KNOWN_COMPROMISED_HASHES di atas.
  if (isCompromisedHash(row.password_hash)) {
    console.error(
      `[admins] Login ditolak: password_hash akun "${row.username}" masih kredensial yang bocor ` +
        `(SEC-011). Rotasi passwordnya lewat SQL — lihat supabase/migrations/20260708120000_init_admin_users.sql.`,
    )
    return null
  }

  if (!verifyPassword(password, row.password_hash)) return null

  return toIdentity(row)
}
