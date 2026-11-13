// tests/e2e/helpers/test-env.ts
// Satu pintu kredensial untuk uji E2E: SELALU dari `.env.development.local` (database preview),
// TIDAK PERNAH dari `.env.local` (database production). BUKAN berkas uji.
//
// ── Kenapa ──
// Beberapa spec memakai service_role untuk MENULIS langsung ke Supabase: menyisipkan promo,
// mengubah stok, menghapus pesanan uji. Spec-spec itu ditulis sebelum `.env.local` berubah fungsi
// menjadi kredensial production (4 Nov 2026), jadi menjalankannya dari folder utama berarti menulis
// ke toko sungguhan. Aturan localhost di CLAUDE.md sudah mewajibkan `.env.development.local`; helper
// ini menegakkannya juga untuk alat uji.
//
// ── Penjaga ──
// Bila `.env.development.local` ternyata menunjuk project Supabase yang SAMA dengan `.env.local`
// (salah salin), pembacaan ditolak dengan galat — uji berhenti sebelum menyentuh data apa pun.

import { existsSync, readFileSync } from 'node:fs'

export const BERKAS_ENV_UJI = '.env.development.local'
const BERKAS_ENV_PRODUCTION = '.env.local'

function supabaseUrlDari(isi: string): string {
  const baris = isi.split(/\r?\n/).find((l) => l.startsWith('NEXT_PUBLIC_SUPABASE_URL='))
  return baris ? baris.slice('NEXT_PUBLIC_SUPABASE_URL='.length).trim().replace(/^"|"$/g, '') : ''
}

// Isi mentah berkas env uji. Melempar bila berkas tak ada atau menunjuk database production.
export function bacaBerkasEnvUji(): string {
  const isi = readFileSync(BERKAS_ENV_UJI, 'utf-8')
  const urlUji = supabaseUrlDari(isi)
  if (urlUji && existsSync(BERKAS_ENV_PRODUCTION)) {
    const urlProduction = supabaseUrlDari(readFileSync(BERKAS_ENV_PRODUCTION, 'utf-8'))
    if (urlProduction && urlProduction === urlUji) {
      throw new Error(
        `${BERKAS_ENV_UJI} menunjuk database yang sama dengan ${BERKAS_ENV_PRODUCTION} (production). ` +
          'Uji E2E dihentikan supaya tak menulis ke toko sungguhan.',
      )
    }
  }
  return isi
}
