// tests/unit/mengantar-webhook-route.test.ts
// Route POST /api/webhooks/mengantar dari ujung ke ujung, dengan database dipalsukan. Aturan
// kenaikan status (lib/courier-status-sync.ts + lib/tracking.ts) memakai kode ASLI.
//
// Yang dijaga:
//   - kiriman tanpa tanda tangan sah / basi TIDAK PERNAH menyentuh database;
//   - DELIVERED mengunci tanggal terima dan menaikkan 'Diproses' → 'Dikirim', tak pernah 'Selesai';
//   - UNDELIVERED tak pernah dianggap diterima;
//   - kiriman sah yang tak relevan dijawab 200 (tak menghitung menuju jeda otomatis Mengantar).

import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'rahasia-uji'
const AWB = 'JO3454107089'
const INVOICE = 'INV-20261129-908DG26G'

const readTrackingSyncCandidateByTracking = vi.fn()
const markOrderDelivered = vi.fn(async () => true)
const updateOrderStatus = vi.fn(async () => ({ orderId: INVOICE }))
const markPickupFailed = vi.fn(async () => true)

vi.mock('@/lib/mock-db/orders', () => ({
  readTrackingSyncCandidateByTracking,
  markOrderDelivered,
  markPickupFailed,
  updateOrderStatus,
}))
type Riwayat = { ok: true; events: { timestamp: string; label: string }[] } | { ok: false }
const fetchTrackingDetail = vi.fn(async (): Promise<Riwayat> => ({ ok: true, events: [] }))
vi.mock('@/lib/mengantar-tracking', () => ({
  fetchTrackingDetail,
  trackingLabelsOf: (r: Riwayat) => (r.ok ? r.events.map((e) => e.label) : []),
}))
const revalidatePath = vi.fn()
vi.mock('next/cache', () => ({ revalidatePath }))

function kiriman(
  fields: Record<string, unknown>,
  opts: { secret?: string; timestamp?: string; signature?: string; raw?: string } = {},
) {
  const raw = opts.raw ?? JSON.stringify(fields)
  const timestamp = opts.timestamp ?? String(Date.now())
  const signature =
    opts.signature ?? createHmac('sha256', opts.secret ?? SECRET).update(`${timestamp}.${raw}`).digest('hex')
  return new Request('http://localhost/api/webhooks/mengantar', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-timestamp': timestamp, 'x-signature': signature },
    body: raw,
  })
}

const status = (status_category: string) => ({
  cnote_no: AWB,
  order_id: '261129136679EA',
  courier: 'JT',
  service_code: 'EZ',
  status_category,
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MENGANTAR_WEBHOOK_SECRET = SECRET
  readTrackingSyncCandidateByTracking.mockResolvedValue({ orderId: INVOICE, status: 'Diproses', trackingNumber: AWB })
})

describe('POST /api/webhooks/mengantar', () => {
  it('secret belum di-set → 500, tak menyentuh database', async () => {
    delete process.env.MENGANTAR_WEBHOOK_SECRET
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    expect((await POST(kiriman(status('DELIVERED')))).status).toBe(500)
    expect(readTrackingSyncCandidateByTracking).not.toHaveBeenCalled()
  })

  it('tanda tangan salah → 401, tak menyentuh database', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const res = await POST(kiriman(status('DELIVERED'), { secret: 'bukan-secret-kita' }))
    expect(res.status).toBe(401)
    expect(readTrackingSyncCandidateByTracking).not.toHaveBeenCalled()
    expect(markOrderDelivered).not.toHaveBeenCalled()
  })

  it('kiriman basi (diputar ulang) → 401 walau tanda tangannya sah', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const basi = String(Date.now() - 10 * 60 * 1000)
    expect((await POST(kiriman(status('DELIVERED'), { timestamp: basi }))).status).toBe(401)
    expect(readTrackingSyncCandidateByTracking).not.toHaveBeenCalled()
  })

  it('isi diubah setelah ditandatangani → 401', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const ts = String(Date.now())
    const sig = createHmac('sha256', SECRET).update(`${ts}.${JSON.stringify(status('PICKED UP'))}`).digest('hex')
    const res = await POST(kiriman({}, { raw: JSON.stringify(status('DELIVERED')), timestamp: ts, signature: sig }))
    expect(res.status).toBe(401)
  })

  it('DELIVERED → tanggal terima dikunci, Diproses → Dikirim (bukan Selesai), /track direvalidasi', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const res = await POST(kiriman(status('DELIVERED')))
    expect(res.status).toBe(200)
    expect(readTrackingSyncCandidateByTracking).toHaveBeenCalledWith(AWB)
    expect(markOrderDelivered).toHaveBeenCalledWith(INVOICE)
    expect(updateOrderStatus).toHaveBeenCalledTimes(1)
    expect(updateOrderStatus).toHaveBeenCalledWith(INVOICE, 'Dikirim', undefined, ['Diproses'])
    expect(revalidatePath).toHaveBeenCalledWith('/track')
    expect(await res.json()).toMatchObject({ ok: true, orderId: INVOICE, result: 'advanced', delivered: true })
  })

  it('ON DELIVERY → Dikirim tanpa tanggal terima', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    await POST(kiriman(status('ON DELIVERY')))
    expect(markOrderDelivered).not.toHaveBeenCalled()
    expect(updateOrderStatus).toHaveBeenCalledWith(INVOICE, 'Dikirim', undefined, ['Diproses'])
  })

  it('UNDELIVERED tak pernah dianggap diterima', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    readTrackingSyncCandidateByTracking.mockResolvedValue({ orderId: INVOICE, status: 'Dikirim', trackingNumber: AWB })
    const res = await POST(kiriman(status('UNDELIVERED')))
    expect(res.status).toBe(200)
    expect(markOrderDelivered).not.toHaveBeenCalled()
    expect(updateOrderStatus).not.toHaveBeenCalled()
  })

  it('PENDING PICKUP tak menggerakkan status', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const res = await POST(kiriman(status('PENDING PICKUP')))
    expect(res.status).toBe(200)
    expect(updateOrderStatus).not.toHaveBeenCalled()
    expect(revalidatePath).not.toHaveBeenCalled()
  })

  it('pembatalan dari kurir → 200, tak mengubah pesanan (keputusan admin)', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    for (const s of ['CANCELED', 'CANCELLED']) {
      const res = await POST(kiriman(status(s)))
      expect(res.status).toBe(200)
    }
    expect(readTrackingSyncCandidateByTracking).not.toHaveBeenCalled()
    expect(updateOrderStatus).not.toHaveBeenCalled()
  })

  it('resi bukan milik toko / pesanan tak relevan → 200 diabaikan', async () => {
    readTrackingSyncCandidateByTracking.mockResolvedValue(null)
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const res = await POST(kiriman(status('DELIVERED')))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ignored: 'pesanan-tak-relevan' })
    expect(markOrderDelivered).not.toHaveBeenCalled()
  })

  it('kiriman sah berbentuk aneh → 200 diabaikan, bukan galat', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const res = await POST(kiriman({}, { raw: 'bukan json' }))
    expect(res.status).toBe(200)
    expect(readTrackingSyncCandidateByTracking).not.toHaveBeenCalled()
  })

  it('penulisan status gagal → 500 agar Mengantar mengulang', async () => {
    updateOrderStatus.mockResolvedValueOnce(null as never)
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    expect((await POST(kiriman(status('ON DELIVERY')))).status).toBe(500)
  })

  it('isi terlalu besar → 413 sebelum tanda tangan dihitung', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const res = await POST(kiriman({}, { raw: 'x'.repeat(20 * 1024) }))
    expect(res.status).toBe(413)
  })
})

describe('PENDING PICKUP → deteksi penjemputan gagal dari riwayat', () => {
  it('riwayat memuat "gagal di-pick up" → pesanan ditandai gagal pickup, status tetap', async () => {
    fetchTrackingDetail.mockResolvedValueOnce({
      ok: true,
      events: [
        { timestamp: '1 Des 13.03', label: 'Pesanan gagal di-pick up . Segera jadwalkan ulang pick up pesanan.' },
        { timestamp: '1 Des 09.29', label: 'Pengirim telah mengatur pengiriman. Menunggu pesanan diserahkan ke pihak jasa kirim.' },
      ],
    })
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    const res = await POST(kiriman(status('PENDING PICKUP')))
    expect(res.status).toBe(200)
    expect(fetchTrackingDetail).toHaveBeenCalledWith(AWB, { fresh: true })
    expect(markPickupFailed).toHaveBeenCalledWith(INVOICE)
    expect(updateOrderStatus).not.toHaveBeenCalled()
  })

  it('riwayat normal → tak ditandai; riwayat gagal dibaca tak menggagalkan webhook', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    expect((await POST(kiriman(status('PENDING PICKUP')))).status).toBe(200)
    fetchTrackingDetail.mockResolvedValueOnce({ ok: false })
    expect((await POST(kiriman(status('PENDING PICKUP')))).status).toBe(200)
    expect(markPickupFailed).not.toHaveBeenCalled()
  })

  it('status lain tak membaca riwayat', async () => {
    const { POST } = await import('@/app/api/webhooks/mengantar/route')
    await POST(kiriman(status('ON DELIVERY')))
    expect(fetchTrackingDetail).not.toHaveBeenCalled()
  })
})
