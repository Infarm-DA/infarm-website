// tests/e2e/checkout-payment-network-failure.spec.ts
// E2E: koneksi putus SETELAH pesanan tersimpan, saat menerbitkan tagihan. Pembeli harus diarahkan ke
// halaman pesanannya, bukan kembali ke tombol bayar yang bisa membuat pesanan kedua.
//
// ── Batas ──
// Tak ada pesanan dibuat dan tak ada tagihan diterbitkan: POST /api/orders/create dijawab tiruan dan
// POST /api/payments/invoice diputus di browser. Cek ongkir tetap sungguhan (gratis, tanpa efek).

import { test, expect } from '@playwright/test'
import { seedCheckoutCookie } from './helpers/checkout'

const INVOICE = 'INV-UJI-KONEKSI-PUTUS'

const DRAF = {
  address: {
    recipientName: 'Uji Koneksi Putus',
    phone: '081234567890',
    email: 'uji@gmail.com',
    destination_id: '5fc62f63f8f44b34aa4c0e0a',
    provinceName: 'DKI JAKARTA',
    cityName: 'JAKARTA PUSAT',
    districtName: 'GAMBIR',
    subdistrictName: 'GAMBIR',
    postalCode: '10110',
    street: 'Jl. Uji Koneksi Putus No. 1',
  },
  courier: null,
  savedAt: Date.now(),
}

test.setTimeout(180_000)

test('tagihan gagal karena koneksi putus → ke halaman pesanan, keranjang kosong, tanpa pesanan kedua', async ({
  page,
  baseURL,
}) => {
  expect(baseURL, 'baseURL wajib ada').toBeTruthy()

  let jumlahCreate = 0
  let jumlahTagihan = 0
  await page.route('**/api/orders/create', async (route) => {
    jumlahCreate++
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, invoice: INVOICE }),
    })
  })
  await page.route('**/api/payments/invoice', async (route) => {
    jumlahTagihan++
    await route.abort('internetdisconnected')
  })

  await seedCheckoutCookie(page, baseURL!)
  await page.addInitScript((draf) => {
    window.localStorage.setItem('checkout_draft', JSON.stringify(draf))
  }, DRAF)
  await page.goto('/checkout')
  await expect(page.getByRole('heading', { name: 'Alamat Pengiriman' })).toBeVisible({ timeout: 60_000 })

  // Sheet kurir bisa terbuka otomatis setelah alamat terisi; kalau tidak, dibuka lewat barisnya.
  const daftarKurir = page.getByRole('radiogroup', { name: 'Pilihan kurir' })
  if (!(await daftarKurir.isVisible({ timeout: 8_000 }).catch(() => false))) {
    await page.getByRole('button').filter({ hasText: 'Metode Pengiriman' }).first().click()
  }
  await expect(daftarKurir.getByRole('radio').first()).toBeVisible({ timeout: 60_000 })
  await daftarKurir.getByRole('radio').first().click()
  await page.getByRole('button', { name: 'Konfirmasi' }).click()

  await page.getByRole('button', { name: 'Bayar Sekarang' }).click()
  await page.getByRole('button', { name: 'Lanjutkan Checkout' }).click()

  await expect(page, 'pembeli harus diarahkan ke halaman pesanannya').toHaveURL(
    new RegExp(`/checkout/success\\?invoice=${INVOICE}&pay_error=1`),
    { timeout: 30_000 },
  )

  expect(jumlahCreate, 'pesanan hanya boleh dibuat sekali').toBe(1)
  expect(jumlahTagihan, 'tagihan memang dicoba').toBe(1)

  // Keranjang kosong berarti pembeli tak punya jalan untuk memesan barang yang sama dua kali.
  const cookies = await page.context().cookies()
  const checkout = cookies.find((c) => c.name === 'infarm_checkout')
  const isi = checkout?.value
    ? JSON.parse(Buffer.from(decodeURIComponent(checkout.value), 'base64').toString('utf-8'))
    : []
  expect(isi, 'cookie checkout harus sudah kosong').toEqual([])
})
