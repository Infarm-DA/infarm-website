// src/lib/service-environment-client.ts
// Sisi-klien untuk status lingkungan OMS (GET /api/oms/environment): tipe respons, label tampilan,
// dan SATU permintaan bersama per muatan halaman. Bebas secret — boleh diimpor komponen 'use client'.
//
// Kenapa ada cache modul: label lingkungan dipasang di header SETIAP halaman OMS. Tanpa cache, tiap
// pindah halaman memanggil API lagi padahal env tak mungkin berubah tanpa redeploy (yang memuat
// ulang halaman sepenuhnya).

export type ServiceMode = 'sandbox' | 'production' | 'belum-diatur' | 'diblokir' | 'lain'

export type ServiceEnvironmentView = {
  deployment: 'production' | 'preview' | 'development'
  payment: {
    provider: 'xendit' | 'midtrans'
    mode: ServiceMode
    methods: { code: string; label: string; agreed: boolean }[] | null
  }
  courier: { mode: ServiceMode; host: string; hostFromDefault: boolean; apiKeySet: boolean }
  showBanner: boolean
}

export const DEPLOYMENT_LABEL: Record<ServiceEnvironmentView['deployment'], string> = {
  production: 'PRODUCTION',
  preview: 'PREVIEW',
  development: 'LOKAL',
}

export const MODE_LABEL: Record<ServiceMode, string> = {
  sandbox: 'SANDBOX',
  production: 'PRODUCTION',
  'belum-diatur': 'BELUM DIATUR',
  diblokir: 'DIBLOKIR',
  lain: 'HOST TAK DIKENAL',
}

export const PROVIDER_LABEL: Record<ServiceEnvironmentView['payment']['provider'], string> = {
  midtrans: 'Midtrans',
  xendit: 'Xendit',
}

let pending: Promise<ServiceEnvironmentView | null> | null = null

// Status lingkungan; null bila gagal dimuat (mis. sesi habis). Gagal tidak di-cache, supaya
// percobaan berikutnya (setelah login ulang) mencoba lagi.
export function loadServiceEnvironment(): Promise<ServiceEnvironmentView | null> {
  if (!pending) {
    pending = fetch('/api/oms/environment', { cache: 'no-store' })
      .then((res) => (res.ok ? (res.json() as Promise<ServiceEnvironmentView>) : null))
      .catch(() => null)
      .then((data) => {
        if (!data) pending = null
        return data
      })
  }
  return pending
}
