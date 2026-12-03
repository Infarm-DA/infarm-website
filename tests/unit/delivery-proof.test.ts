// tests/unit/delivery-proof.test.ts
// Penguraian bukti pengiriman dari GET /order Mengantar. Bentuk mengikuti dokumentasi get-orders.md
// dan simulate-order-status.md; tautan J&T mengikuti foto asli INV-20261201-V8FPYS67 (2 Des 2026).

import { describe, expect, it } from 'vitest'
import { parseDeliveryProofs } from '@/lib/delivery-proof'

const JT = 'https://jmsfile.jntexpress.id/oba365low730del/SYS_JMS_OPERATING_APP_BC_IDN/sign/20261202/x.jpg?AccessKeyId=a&Expires=1&Signature=b'

describe('parseDeliveryProofs', () => {
  it('proofHistory[] (respons ?order_id=) → foto & video', () => {
    const body = {
      success: true,
      data: [
        {
          ORDER_ID: '261201ABC',
          proofHistory: [
            { status: 'DELIVERED', date: '2026-12-02T03:31:09.000Z', photo: JT, video: 'https://example.com/v.mp4' },
          ],
        },
      ],
    }
    expect(parseDeliveryProofs(body)).toEqual([
      { kind: 'photo', url: JT, status: 'DELIVERED', date: '2026-12-02T03:31:09.000Z' },
      { kind: 'video', url: 'https://example.com/v.mp4', status: 'DELIVERED', date: '2026-12-02T03:31:09.000Z' },
    ])
  })

  it('history[].proofUrl ikut dibaca, tautan yang sama tak dicatat dua kali', () => {
    const body = {
      data: {
        proofHistory: [{ status: 'DELIVERED', photo: JT }],
        history: [
          { date: '02-12-2026 10:31', desc: 'DELIVERED TO [SITI]', code: 'D01', proofUrl: JT },
          { date: '02-12-2026 10:31', desc: 'x', code: 'D01', proofUrl: 'https://example.com/p.jpg' },
        ],
      },
    }
    expect(parseDeliveryProofs(body).map((p) => p.url)).toEqual([JT, 'https://example.com/p.jpg'])
  })

  it('isian contoh sandbox ("url.jpeg") & non-https dibuang', () => {
    const body = {
      data: [
        {
          history: [{ code: 'DELIVERED', proofUrl: 'url.jpeg' }],
          proofHistory: [{ photo: 'http://tidak-aman.example/p.jpg' }, { photo: '' }],
        },
      ],
    }
    expect(parseDeliveryProofs(body)).toEqual([])
  })

  it('respons kosong / tak dikenal → daftar kosong', () => {
    expect(parseDeliveryProofs(null)).toEqual([])
    expect(parseDeliveryProofs({ data: [] })).toEqual([])
    expect(parseDeliveryProofs({ data: [{ proofHistory: [] }] })).toEqual([])
  })
})
