// tests/unit/mengantar-webhook.test.ts
// Aturan murni webhook Mengantar: tanda tangan (contoh resmi dokumentasi), kesegaran waktu, dan
// pembacaan isi kiriman. Endpoint ini terbuka ke internet dan menulis status pesanan — kiriman
// tanpa tanda tangan sah tak boleh pernah diterima.

import { describe, expect, it } from 'vitest'
import {
  WEBHOOK_MAX_AGE_MS,
  isCourierCancellation,
  isFreshMengantarTimestamp,
  parseMengantarWebhook,
  signMengantarWebhook,
  verifyMengantarSignature,
} from '@/lib/mengantar-webhook'

// Contoh uji dari https://api-public.mengantar.com/docs/en/webhook.md (bagian tanda tangan).
const DOC_SECRET = 'testsecret'
const DOC_TIMESTAMP = '1787548800000'
const DOC_BODY = '{"cnote_no":"JNE1234567890","order_id":"ORD-000123","courier":"JNE","status_category":"DELIVERED"}'
const DOC_SIGNATURE = '05826dec707ea7164801d952cb7eaf7ce9adc0c8aa0b93366480434164a1a111'

describe('tanda tangan webhook', () => {
  it('cocok dengan contoh resmi dokumentasi Mengantar', () => {
    expect(signMengantarWebhook(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY)).toBe(DOC_SIGNATURE)
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY, DOC_SIGNATURE)).toBe(true)
  })

  it('menerima huruf kapital & spasi di sekitar tanda tangan', () => {
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY, ` ${DOC_SIGNATURE.toUpperCase()} `)).toBe(true)
  })

  it('menolak bila isi, waktu, atau secret berbeda satu karakter pun', () => {
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY.replace('DELIVERED', 'DELIVERED '), DOC_SIGNATURE)).toBe(false)
    expect(verifyMengantarSignature(DOC_SECRET, '1787548800001', DOC_BODY, DOC_SIGNATURE)).toBe(false)
    expect(verifyMengantarSignature('testsecreT', DOC_TIMESTAMP, DOC_BODY, DOC_SIGNATURE)).toBe(false)
  })

  it('menolak JSON yang sama tapi diserialisasi ulang (spasi) — wajib isi mentah', () => {
    const pretty = JSON.stringify(JSON.parse(DOC_BODY), null, 2)
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, pretty, DOC_SIGNATURE)).toBe(false)
  })

  it('menolak tanda tangan kosong, pendek, atau bukan heksadesimal tanpa melempar', () => {
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY, null)).toBe(false)
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY, '')).toBe(false)
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY, DOC_SIGNATURE.slice(0, 63))).toBe(false)
    expect(verifyMengantarSignature(DOC_SECRET, DOC_TIMESTAMP, DOC_BODY, `${DOC_SIGNATURE.slice(0, 63)}z`)).toBe(false)
    expect(verifyMengantarSignature(DOC_SECRET, null, DOC_BODY, DOC_SIGNATURE)).toBe(false)
    expect(verifyMengantarSignature('', DOC_TIMESTAMP, DOC_BODY, DOC_SIGNATURE)).toBe(false)
  })
})

describe('kesegaran x-timestamp', () => {
  const now = 1787548800000

  it('menerima kiriman dalam jendela, termasuk jam pengirim sedikit di depan', () => {
    expect(isFreshMengantarTimestamp(String(now), now)).toBe(true)
    expect(isFreshMengantarTimestamp(String(now - WEBHOOK_MAX_AGE_MS), now)).toBe(true)
    expect(isFreshMengantarTimestamp(String(now + 30_000), now)).toBe(true)
  })

  it('menolak kiriman basi (putar ulang) dan yang jauh di masa depan', () => {
    expect(isFreshMengantarTimestamp(String(now - WEBHOOK_MAX_AGE_MS - 1), now)).toBe(false)
    expect(isFreshMengantarTimestamp(String(now + WEBHOOK_MAX_AGE_MS + 1), now)).toBe(false)
  })

  it('menolak nilai bukan angka atau kosong', () => {
    expect(isFreshMengantarTimestamp(null, now)).toBe(false)
    expect(isFreshMengantarTimestamp('', now)).toBe(false)
    expect(isFreshMengantarTimestamp('abc', now)).toBe(false)
    expect(isFreshMengantarTimestamp('1.7e12', now)).toBe(false)
  })
})

describe('parseMengantarWebhook', () => {
  it('membaca field kiriman dan menormalkan status', () => {
    expect(parseMengantarWebhook(JSON.parse(DOC_BODY))).toEqual({
      trackingNumber: 'JNE1234567890',
      mengantarOrderId: 'ORD-000123',
      courier: 'JNE',
      statusCategory: 'DELIVERED',
    })
    expect(
      parseMengantarWebhook({ cnote_no: ' JO123 ', status_category: 'on  delivery', service_code: null })
        ?.statusCategory,
    ).toBe('ON DELIVERY')
  })

  it('null bila bukan objek, tanpa resi, atau tanpa status', () => {
    expect(parseMengantarWebhook(null)).toBeNull()
    expect(parseMengantarWebhook([])).toBeNull()
    expect(parseMengantarWebhook('DELIVERED')).toBeNull()
    expect(parseMengantarWebhook({ status_category: 'DELIVERED' })).toBeNull()
    expect(parseMengantarWebhook({ cnote_no: 'JO1', status_category: '' })).toBeNull()
    expect(parseMengantarWebhook({ cnote_no: 123, status_category: 'DELIVERED' })).toBeNull()
  })
})

describe('isCourierCancellation', () => {
  it('mengenali kedua ejaan dari dokumentasi', () => {
    expect(isCourierCancellation('CANCELED')).toBe(true)
    expect(isCourierCancellation('CANCELLED')).toBe(true)
    expect(isCourierCancellation('DELIVERED')).toBe(false)
  })
})
