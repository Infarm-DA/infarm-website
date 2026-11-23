// src/lib/service-environment.ts
// Ringkasan "deployment ini tersambung ke lingkungan mana" untuk OMS (tab Pengaturan → Koneksi dan
// label di header). SERVER ONLY karena membaca env, tapi TIDAK PERNAH mengembalikan isi kunci —
// hanya status (sandbox/production/belum diatur) dan daftar metode bayar.
//
// ── Kenapa ada ──
// Nama env sandbox dan production sengaja SAMA (MIDTRANS_SERVER_KEY, MENGANTAR_API_KEY), dan kunci
// sandbox Midtrans akun baru berbentuk persis seperti kunci production (`Mid-server-…`, tanpa `SB-`).
// Env Sensitive di Vercel juga tak bisa dilihat ulang. Akibatnya pemilik tak punya cara memastikan
// "yang terpasang di deployment ini sandbox atau bukan" selain mencoba bertransaksi. Ringkasan ini
// membaca penentu lingkungan yang SAMA dengan yang dipakai kode pembayaran/kurir — bukan tebakan
// terpisah — sehingga yang tampil di OMS = yang benar-benar dipakai.
import 'server-only'

import { deploymentEnv, isProductionDeployment, type DeploymentEnv } from '@/lib/deployment-env'
import { parsePaymentProvider, type PaymentProvider } from '@/lib/payment-provider'
import { parseIsProduction } from '@/lib/midtrans/config'
import { enabledPaymentsFromEnv, ENABLED_PAYMENTS_ENV } from '@/lib/midtrans/snap'
import { isLiveKey } from '@/lib/xendit/config'
import { ALLOWED_CHANNELS_ENV } from '@/lib/xendit/session'

export type ServiceMode = 'sandbox' | 'production' | 'belum-diatur' | 'diblokir'

export type PaymentMethodInfo = { code: string; label: string; agreed: boolean }

export type ServiceEnvironment = {
  deployment: DeploymentEnv
  payment: {
    provider: PaymentProvider
    mode: ServiceMode
    // null = env daftar metode kosong → semua metode yang aktif di akun gateway tampil
    methods: PaymentMethodInfo[] | null
  }
  courier: {
    mode: ServiceMode | 'lain'
    host: string // hanya nama host (mis. sandbox.mengantar.com), bukan URL lengkap
    hostFromDefault: boolean // MENGANTAR_BASE_URL kosong → jatuh ke host produksi bawaan
    apiKeySet: boolean
  }
  // true bila ada yang BUKAN produksi sungguhan → OMS menampilkan label kuning di header
  showBanner: boolean
}

// === Metode bayar ===

// Kesepakatan metode bayar 20 Nov 2026 (dikonfirmasi tertulis tim marketing): QRIS, GoPay,
// ShopeePay, OVO, DANA, dan Virtual Account. Kartu kredit & direct debit TIDAK dipakai.
// 23 Nov 2026: VA BSI & SeaBank ditambahkan (diajukan aktivasinya di akun Midtrans production).
// Metode di env yang tak ada di daftar ini ditandai `agreed: false` supaya terlihat di OMS.
const MIDTRANS_METHOD_LABEL: Record<string, { label: string; agreed: boolean }> = {
  other_qris: { label: 'QRIS', agreed: true },
  gopay: { label: 'GoPay', agreed: true },
  shopeepay: { label: 'ShopeePay', agreed: true },
  ovo: { label: 'OVO', agreed: true },
  dana: { label: 'DANA', agreed: true },
  bca_va: { label: 'VA BCA', agreed: true },
  bni_va: { label: 'VA BNI', agreed: true },
  bri_va: { label: 'VA BRI', agreed: true },
  echannel: { label: 'VA Mandiri (Bill)', agreed: true },
  permata_va: { label: 'VA Permata', agreed: true },
  cimb_va: { label: 'VA CIMB', agreed: true },
  bsi_va: { label: 'VA BSI', agreed: true },
  seabank_va: { label: 'VA SeaBank', agreed: true },
  other_va: { label: 'VA bank lain', agreed: true },
  credit_card: { label: 'Kartu kredit', agreed: false },
}

const XENDIT_METHOD_LABEL: Record<string, { label: string; agreed: boolean }> = {
  qris: { label: 'QRIS', agreed: true },
  gopay: { label: 'GoPay', agreed: true },
  shopeepay: { label: 'ShopeePay', agreed: true },
  ovo: { label: 'OVO', agreed: true },
  dana: { label: 'DANA', agreed: true },
  cards: { label: 'Kartu kredit', agreed: false },
}

function describeMethods(
  codes: string[] | undefined,
  table: Record<string, { label: string; agreed: boolean }>,
): PaymentMethodInfo[] | null {
  if (!codes || codes.length === 0) return null
  return codes.map((raw) => {
    const code = raw.trim().toLowerCase()
    const known = table[code]
    // Kode tak dikenal tetap ditampilkan apa adanya (bisa saja VA baru) tapi ditandai di luar
    // kesepakatan, supaya pemilik memeriksanya — bukan disembunyikan diam-diam.
    return known ? { code, ...known } : { code, label: raw.trim(), agreed: false }
  })
}

// === Pembayaran ===

function describePayment(env: Record<string, string | undefined>): ServiceEnvironment['payment'] {
  const provider = parsePaymentProvider(env.PAYMENT_PROVIDER)

  if (provider === 'midtrans') {
    const key = env.MIDTRANS_SERVER_KEY?.trim()
    const production = parseIsProduction(env.MIDTRANS_IS_PRODUCTION)
    // Urutan sama dengan midtransCredentials(): kunci kosong → belum diatur; production di luar
    // deployment produksi → diblokir (tagihan ditolak).
    const mode: ServiceMode = !key
      ? 'belum-diatur'
      : production && !isProductionDeployment(env)
        ? 'diblokir'
        : production
          ? 'production'
          : 'sandbox'
    return {
      provider,
      mode,
      methods: describeMethods(enabledPaymentsFromEnv(env[ENABLED_PAYMENTS_ENV]), MIDTRANS_METHOD_LABEL),
    }
  }

  const key = env.XENDIT_SECRET_KEY?.trim()
  const live = key ? isLiveKey(key) : false
  const mode: ServiceMode = !key
    ? 'belum-diatur'
    : live && !isProductionDeployment(env)
      ? 'diblokir'
      : live
        ? 'production'
        : 'sandbox'
  const channels = (env[ALLOWED_CHANNELS_ENV] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return { provider, mode, methods: describeMethods(channels, XENDIT_METHOD_LABEL) }
}

// === Kurir (Mengantar) ===

const DEFAULT_MENGANTAR_HOSTNAME = 'app.mengantar.com'

function describeCourier(env: Record<string, string | undefined>): ServiceEnvironment['courier'] {
  const raw = env.MENGANTAR_BASE_URL?.trim()
  let host = DEFAULT_MENGANTAR_HOSTNAME
  if (raw) {
    try {
      host = new URL(raw).hostname.toLowerCase()
    } catch {
      host = raw
    }
  }
  const production = /(^|\.)app\.mengantar\.com$/i.test(host)
  const sandbox = /(^|\.)sandbox\.mengantar\.com$/i.test(host)
  // Host produksi di luar deployment produksi → booking diblokir mengantarWriteHost(), meski cek
  // ongkir (baca) tetap ke produksi. Ditampilkan "diblokir" supaya keadaan campuran itu terlihat.
  const mode: ServiceEnvironment['courier']['mode'] = production
    ? isProductionDeployment(env)
      ? 'production'
      : 'diblokir'
    : sandbox
      ? 'sandbox'
      : 'lain'
  return { mode, host, hostFromDefault: !raw, apiKeySet: Boolean(env.MENGANTAR_API_KEY?.trim()) }
}

// Ringkasan lingkungan deployment ini. Parameter env hanya untuk unit test.
export function describeServiceEnvironment(
  env: Record<string, string | undefined> = process.env,
): ServiceEnvironment {
  const deployment = deploymentEnv(env)
  const payment = describePayment(env)
  const courier = describeCourier(env)
  // Label kuning muncul selama ADA yang belum produksi sungguhan — termasuk deployment production
  // yang masih memakai kunci sandbox (masa uji sebelum launching). Hilang sendiri begitu ketiganya
  // production, jadi tim yang bekerja harian tak terganggu setelah go-live.
  const showBanner = deployment !== 'production' || payment.mode !== 'production' || courier.mode !== 'production'
  return { deployment, payment, courier, showBanner }
}
