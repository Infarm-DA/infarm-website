// src/lib/midtrans/config.ts
// Konfigurasi terpusat API Midtrans. SERVER ONLY — memegang MIDTRANS_SERVER_KEY.
//
// ⚠️ JANGAN pernah diimpor dari komponen 'use client', dan JANGAN pernah memberi env ini prefix
// NEXT_PUBLIC_. Server key Midtrans bisa membuat transaksi, membatalkan, dan mengembalikan dana.
//
// Autentikasi Midtrans = HTTP Basic dengan server key sebagai USERNAME dan password KOSONG:
// `Base64Encode("{SERVER_KEY}:")` (docs Snap → "Authorization: Basic AUTH_STRING"). Sama persis
// dengan Xendit.
//
// ── Lingkungan dipilih EKSPLISIT lewat MIDTRANS_IS_PRODUCTION, bukan ditebak dari kunci ──
// Midtrans punya host sandbox terpisah (berbeda dari Xendit). Versi pertama (PR #94) menebak
// lingkungan dari awalan kunci (`SB-Mid-server-` = sandbox) mengikuti dokumentasi lama. Terbukti
// salah di production 2026-10-21: akun Midtrans baru memakai kunci sandbox TANPA awalan `SB-`
// (`Mid-server-…`), sehingga kunci sandbox dikirim ke host production dan dijawab 401
// {"error":"Unauthorized"} (INV-20261021-S6W6VGX9). Bentuk kunci tak bisa diandalkan — library resmi
// Midtrans pun memakai flag `isProduction` eksplisit.
//
// Bawaannya SANDBOX: production (uang sungguhan) hanya dipakai bila MIDTRANS_IS_PRODUCTION persis
// 'true'. Kosong / salah ketik → sandbox; paling buruk itu berarti 401 (kunci production ke host
// sandbox) — terlihat di log, dan tak pernah memindahkan uang sungguhan tanpa sengaja.
import 'server-only'

const HOSTS = {
  sandbox: { snap: 'https://app.sandbox.midtrans.com', api: 'https://api.sandbox.midtrans.com' },
  production: { snap: 'https://app.midtrans.com', api: 'https://api.midtrans.com' },
} as const

// Nilai env MIDTRANS_IS_PRODUCTION → true hanya untuk 'true' (huruf besar/kecil bebas).
export function parseIsProduction(raw: string | undefined): boolean {
  return raw?.trim().toLowerCase() === 'true'
}

// true HANYA di deployment produksi sungguhan. Aturannya sama dengan lib/xendit/config.ts &
// lib/mengantar-host.ts: `next build` lokal dan preview Vercel juga ber-NODE_ENV production.
function isProductionDeployment(): boolean {
  if (process.env.NODE_ENV !== 'production') return false
  const vercelEnv = process.env.VERCEL_ENV
  return !vercelEnv || vercelEnv === 'production'
}

export type MidtransCredentials =
  | { ok: true; serverKey: string; authHeader: string; production: boolean; snapBase: string; apiBase: string }
  | { ok: false; reason: 'not-configured' | 'blocked-environment'; detail: string }

// Kredensial + host Midtrans, atau penolakan beserta alasannya.
//
// SETIAP panggilan ke Midtrans WAJIB lewat fungsi ini dan berhenti bila `ok === false`.
// PENJAGA LINGKUNGAN: production hanya boleh dipakai dari deployment produksi — lihat
// CLAUDE.md → "Panggilan API Berbayar". Tanpa jalan pintas.
export function midtransCredentials(): MidtransCredentials {
  const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim()
  if (!serverKey) {
    return { ok: false, reason: 'not-configured', detail: 'MIDTRANS_SERVER_KEY belum di-set di environment' }
  }

  const production = parseIsProduction(process.env.MIDTRANS_IS_PRODUCTION)

  // Kunci berawalan `SB-` PASTI kunci sandbox (format lama). Memaksanya ke host production hanya
  // menghasilkan 401 — lebih jelas ditolak di sini dengan pesan yang menyebut penyebabnya.
  if (production && /^SB-/i.test(serverKey)) {
    return {
      ok: false,
      reason: 'not-configured',
      detail: 'MIDTRANS_IS_PRODUCTION=true tapi MIDTRANS_SERVER_KEY adalah kunci sandbox (SB-…). Samakan keduanya.',
    }
  }

  if (production && !isProductionDeployment()) {
    return {
      ok: false,
      reason: 'blocked-environment',
      detail:
        'MIDTRANS_IS_PRODUCTION=true (uang sungguhan), tapi ini bukan deployment produksi. ' +
        'Panggilan diblokir. Kosongkan MIDTRANS_IS_PRODUCTION dan pakai kunci sandbox untuk pengembangan.',
    }
  }

  const hosts = production ? HOSTS.production : HOSTS.sandbox
  return {
    ok: true,
    serverKey,
    authHeader: `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`,
    production,
    snapBase: hosts.snap,
    apiBase: hosts.api,
  }
}
