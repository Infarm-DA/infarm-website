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
// ── Host ditentukan KUNCINYA ──
// Berbeda dari Xendit (satu host untuk test & live), Midtrans punya host sandbox terpisah. Server
// key sandbox berawalan `SB-Mid-server-`; production `Mid-server-`. Host dipilih dari awalan itu
// supaya kunci dan host tak mungkin tertukar — kunci sandbox ke host production (atau sebaliknya)
// hanya menghasilkan 401 yang membingungkan.
import 'server-only'

const HOSTS = {
  sandbox: { snap: 'https://app.sandbox.midtrans.com', api: 'https://api.sandbox.midtrans.com' },
  production: { snap: 'https://app.midtrans.com', api: 'https://api.midtrans.com' },
} as const

// true bila kunci ini kunci PRODUCTION (uang sungguhan). Hanya awalan sandbox yang dianggap uji;
// format tak dikenal dianggap production — menolak-dengan-aman, sama seperti isLiveKey Xendit.
export function isProductionKey(serverKey: string): boolean {
  return !/^SB-/i.test(serverKey.trim())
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
// PENJAGA LINGKUNGAN: kunci PRODUCTION hanya boleh dipakai dari deployment produksi — lihat
// CLAUDE.md → "Panggilan API Berbayar". Tanpa jalan pintas.
export function midtransCredentials(): MidtransCredentials {
  const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim()
  if (!serverKey) {
    return { ok: false, reason: 'not-configured', detail: 'MIDTRANS_SERVER_KEY belum di-set di environment' }
  }

  const production = isProductionKey(serverKey)
  if (production && !isProductionDeployment()) {
    return {
      ok: false,
      reason: 'blocked-environment',
      detail:
        'MIDTRANS_SERVER_KEY adalah kunci PRODUCTION (uang sungguhan), tapi ini bukan deployment produksi. ' +
        'Panggilan diblokir. Pakai kunci sandbox (SB-Mid-server-...) untuk pengembangan.',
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
