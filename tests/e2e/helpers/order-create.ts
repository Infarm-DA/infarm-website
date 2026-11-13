// tests/e2e/helpers/order-create.ts
// Mengirim POST /api/orders/create dari uji E2E dengan TOTAL YANG BENAR. BUKAN berkas uji.
//
// ── Kenapa perlu ──
// Sejak PR #121 server menolak pesanan yang `totalAmount`-nya berbeda dari hitungan server dengan
// 409 PRICE_CHANGED (perilaku keamanan yang benar: pembeli tak boleh membayar angka yang tak pernah
// ia lihat). Uji lama mengirim total karangan (0, atau tanpa ongkir/diskon), sehingga ditolak di
// titik itu dan tak pernah sampai ke hal yang sebenarnya diuji — beberapa malah "lulus" karena
// alasan yang salah (mis. uji stok habis yang cukup menuntut "bukan 201").
//
// ── Caranya ──
// Meniru tombol Bayar: kirim sekali; bila server membalas PRICE_CHANGED dengan `newTotal`, kirim
// ulang dengan total resmi itu (seperti pembeli yang menyetujui harga baru). Menghitung total sendiri
// di uji berarti menyalin aturan promo, paket, dan ongkir — salinan yang cepat atau lambat menyimpang.

import type { APIRequestContext } from '@playwright/test'

export type OrderCreateResult = {
  status: number
  body: Record<string, unknown>
  // true = permintaan pertama ditolak PRICE_CHANGED lalu dikirim ulang dengan total server.
  totalDisesuaikan: boolean
}

function urai(teks: string): Record<string, unknown> {
  try {
    return teks ? (JSON.parse(teks) as Record<string, unknown>) : {}
  } catch {
    return { raw: teks.slice(0, 200) }
  }
}

// Kirim pesanan; total klien dianggap tebakan dan disesuaikan sekali ke total server.
export async function postOrderWithServerTotal(
  request: APIRequestContext,
  baseURL: string,
  payload: Record<string, unknown>,
  // `sebelumKirim` dipanggil sebelum TIAP permintaan — dipakai uji yang menjatah ORDER_CREATE_IP
  // (3/menit/IP), karena penyesuaian total memakai satu jatah lagi.
  opts: { timeout?: number; sebelumKirim?: () => Promise<void> } = {},
): Promise<OrderCreateResult> {
  const kirim = async (data: Record<string, unknown>) => {
    await opts.sebelumKirim?.()
    const res = await request.post(`${baseURL}/api/orders/create`, {
      data,
      failOnStatusCode: false,
      ...(opts.timeout ? { timeout: opts.timeout } : {}),
    })
    return { status: res.status(), body: urai(await res.text()) }
  }

  const pertama = await kirim(payload)
  const newTotal = pertama.body.newTotal
  if (pertama.status === 409 && pertama.body.code === 'PRICE_CHANGED' && typeof newTotal === 'number') {
    const kedua = await kirim({ ...payload, totalAmount: newTotal })
    return { ...kedua, totalDisesuaikan: true }
  }
  return { ...pertama, totalDisesuaikan: false }
}
