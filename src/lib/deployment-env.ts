// src/lib/deployment-env.ts
// SATU pintu untuk menjawab "ini deployment apa?" — dipakai penjaga API berbayar (Mengantar,
// Xendit, Midtrans) dan pengalih notifikasi Midtrans preview. Murni, tanpa secret.
//
// ── Kenapa ada modul ini ──
// Dulu ketiga penjaga masing-masing membaca `VERCEL_ENV` dan menganggap "VERCEL_ENV kosong" sebagai
// produksi. Akibatnya `npm run build && npm run start` di laptop (NODE_ENV=production, tanpa
// VERCEL_ENV) boleh menulis ke host produksi — lubang yang dulu hanya ditutup oleh "kunci produksi
// tak disimpan di laptop". Sekarang bawaannya MENOLAK: di luar Vercel, sebuah mesin baru dianggap
// produksi bila operatornya sengaja menulis `APP_ENV=production`.
//
// ── Urutan sumber ──
// 1. `VERCEL_ENV` (production | preview | development) — diisi Vercel sendiri, jadi di Vercel ia
//    SELALU menang. Sengaja: env produksi biasanya diwarisi preview, dan APP_ENV=production yang
//    ikut terwariskan tak boleh mengubah preview menjadi produksi.
// 2. `APP_ENV` — variabel netral untuk hosting di luar Vercel (VPS, Docker). Nilai sama.
// 3. Tak ada keduanya / nilai tak dikenal → 'development' (menolak).
//
// Di luar Vercel, produksi yang lupa mengisi APP_ENV TIDAK gagal senyap: booking kurir ditandai
// FAILED beserta alasannya di OMS, dan penerbitan tagihan menolak dengan pesan yang menyebut env-nya.

export type DeploymentEnv = 'production' | 'preview' | 'development'

const KNOWN: readonly DeploymentEnv[] = ['production', 'preview', 'development']

function parse(raw: string | undefined): DeploymentEnv | null {
  const v = raw?.trim().toLowerCase()
  return v && (KNOWN as readonly string[]).includes(v) ? (v as DeploymentEnv) : null
}

// Jenis deployment saat ini. Lihat urutan sumber di atas.
export function deploymentEnv(env: Record<string, string | undefined> = process.env): DeploymentEnv {
  if (env.VERCEL_ENV !== undefined) return parse(env.VERCEL_ENV) ?? 'development'
  return parse(env.APP_ENV) ?? 'development'
}

// true HANYA di deployment produksi sungguhan: build produksi (NODE_ENV) DAN deployment produksi.
// `NODE_ENV === 'production'` sendirian tak cukup — `next build` lokal dan semua preview Vercel juga
// ber-NODE_ENV production.
export function isProductionDeployment(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV === 'production' && deploymentEnv(env) === 'production'
}
