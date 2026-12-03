// src/lib/payment-settlement.ts
// EFEK pembayaran atas pesanan — sama untuk semua payment gateway. SERVER ONLY.
//
// Dipindah UTUH dari src/app/api/webhooks/xendit/route.ts (2026-10-21) saat Midtrans ditambahkan,
// supaya kedua webhook memakai satu salinan logika ini. Dua salinan yang menyimpan aturan "hanya satu
// callback yang boleh menandai Lunas", booking kurir, dan purchase GA4/Meta cepat atau lambat akan
// menyimpang — dan setiap penyimpangan di sini berarti paket dobel atau penjualan hilang dari laporan.
//
// Webhook masing-masing gateway hanya bertugas: memverifikasi asal notifikasi, menerjemahkan status
// gateway menjadi "lunas / gagal / abaikan", lalu memanggil fungsi di berkas ini. Satu-satunya yang
// berbeda per gateway adalah `log` (prefix log Vercel, mis. '[xendit-webhook]').

import 'server-only'
import { NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import {
  assignFatInvoiceNumber,
  claimPaidTransition,
  getOrderByOrderId,
  fillPaymentMethodIfEmpty,
  recordPaymentAfterCancel,
} from '@/lib/mock-db/orders'
import { expireOrder, revalidateAfterExpiry } from '@/lib/order-expiry'
import { getCachedProducts } from '@/lib/mock-db/cached-reads'
import { getComboById } from '@/lib/mock-db/combos'
import { sendPurchaseEvent, type ProductMeta } from '@/lib/analytics-server'
import { sendMetaPurchase } from '@/lib/meta-capi'
import { bookShipmentForPaidOrder } from '@/lib/shipment-booking'
import { needsBookingResume } from '@/lib/shipment-actions'
import type { Order } from '@/types/order'

// === Pembayaran berhasil ===

// `paymentMethod` HANYA ada di jalur ini — inilah satu-satunya titik di mana metode bayar bisa
// tercatat. Pembeli memilihnya di halaman gateway, jadi saat tagihan diterbitkan kita belum tahu
// apa pun (lihat api/payments/invoice/route.ts), dan callback gagal/kedaluwarsa tak membawanya
// karena tak pernah ada yang dibayar.
export async function handlePaid(
  order: Order,
  invoice: string,
  log: string,
  transactionId?: string,
  paymentMethod?: string,
  // Waktu settlement menurut gateway (ISO) → orders.paid_at. Kosong = waktu server saat ditandai.
  // Penting untuk cron expire-orders: ia bisa menemukan pembayaran berjam-jam kemudian, dan waktu
  // server di situ akan mencatat tanggal lunas yang salah.
  paidAt?: string,
) {
  // Pemeriksaan cepat dari baris yang sudah dibaca — menangani callback ulangan yang tiba jauh
  // setelahnya tanpa menulis apa pun. BUKAN penjaga balapan: dua callback serentak sama-sama lolos
  // dari sini. Yang memutuskan adalah claimPaidTransition di bawah.
  if (order.paymentStatus === 'Lunas') {
    // Callback ulangan untuk pesanan Lunas yang booking kurirnya tak pernah selesai: fungsi pemanggil
    // pertama mati setelah menandai Lunas (audit U5). Gateway mengirim ulang KARENA tak mendapat
    // balasan, jadi inilah kesempatan pertama — dan sering satu-satunya — untuk melanjutkannya.
    // Kunci booking (claimShipmentBooking) tetap yang memutuskan: kunci yang masih baru ditolak.
    if (needsBookingResume(order)) {
      console.log(`${log} invoice=${invoice} sudah Lunas tapi belum ber-resi — melanjutkan booking kurir`)
      const shipment = await bookShipmentForPaidOrder(order, log)
      const jawab = await respondAlreadyPaid(order, invoice, log, paymentMethod)
      const isi = (await jawab.json()) as Record<string, unknown>
      return NextResponse.json({ ...isi, shipment }, { status: jawab.status })
    }
    return respondAlreadyPaid(order, invoice, log, paymentMethod)
  }
  if (order.status === 'Dibatalkan') return respondPaidButCancelled(invoice, log, transactionId, paymentMethod, paidAt)

  // Hanya SATU callback yang bisa memindahkan pesanan ke Lunas — syaratnya dinilai database.
  // Sejak Payment Sessions Xendit, `payment_session.completed` dan `payment.capture` terukur tiba
  // 0,17 detik berselisih (INV-20261005-YV2GX0NS) dan dulu KEDUANYA membooking kurir. Midtrans pun
  // menyatakan notifikasi bisa terkirim ganda.
  const claim = await claimPaidTransition(invoice, {
    ...(transactionId ? { transactionId } : {}),
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(paidAt ? { paidAt } : {}),
  })

  if (claim.status === 'ERROR') {
    // Gagal tulis DB LAYAK diulang → balas 500 supaya gateway kirim lagi.
    console.error(`${log} invoice=${invoice} gagal menyimpan status Lunas`)
    return NextResponse.json({ error: 'Gagal memperbarui pesanan.' }, { status: 500 })
  }

  if (claim.status === 'NOT_CLAIMED') {
    // Kalah balapan: callback kembar sudah menandai Lunas, atau pesanan dibatalkan di antaranya.
    // Baca ulang untuk tahu yang mana — dan untuk melengkapi metode bayar bila callback inilah yang
    // membawanya (`payment.capture` Xendit sering kalah dari `payment_session.completed`).
    const fresh = await getOrderByOrderId(invoice)
    if (fresh?.paymentStatus === 'Lunas') {
      console.log(`${log} invoice=${invoice} kalah balapan dengan callback kembar — tak membooking ulang`)
      return respondAlreadyPaid(fresh, invoice, log, paymentMethod)
    }
    if (fresh?.status === 'Dibatalkan') return respondPaidButCancelled(invoice, log, transactionId, paymentMethod, paidAt)
    console.error(`${log} invoice=${invoice} status Lunas tak tertulis dan pesanan tak terbaca ulang`)
    return NextResponse.json({ error: 'Gagal memperbarui pesanan.' }, { status: 500 })
  }

  const updated = claim.order

  // Nomor invoice pembukuan FAT (SI.WEB.…), hanya pada perpindahan ke Lunas yang berhasil ini.
  // Tak pernah melempar dan TIDAK mengubah balasan ke gateway: uang sudah sah masuk, dan nomor yang
  // gagal diberi di sini diisi cron expire-orders pada jalan berikutnya.
  const nomorFat = await assignFatInvoiceNumber(invoice)
  if (nomorFat) updated.nomorInvoiceFat = nomorFat

  // Stok TIDAK disentuh: checkout sudah memotongnya saat pesanan dibuat (order PENDING = sudah
  // commit stok). Yang berubah hanya makna angka "terjual" bagi agregasi penjualan.
  revalidateTag('sales', 'max')
  revalidatePath('/oms/dashboard')

  console.log(
    `${log} invoice=${invoice} → Lunas / Diproses metode=${paymentMethod ?? 'tak disebut callback'}`,
  )

  // Booking kurir dipicu di sini — inilah titik "pembayaran sukses".
  // `updated` (bukan `order`) yang dipakai: ia hasil baca ulang setelah status berubah, jadi
  // memuat data terkini. Kegagalan booking TIDAK mengubah balasan ke gateway menjadi non-2xx:
  // pembayarannya memang sudah sah dan sudah tercatat: mengulang callback tak akan memperbaiki
  // alamat yang salah, dan retry berulang justru menumpuk percobaan booking.
  const shipment = await bookShipmentForPaidOrder(updated, log)

  // === GA4 purchase ===
  //
  // Dikirim DI SINI dan tak di tempat lain. Ini satu-satunya titik yang tahu uangnya benar-benar
  // masuk, dan halaman sukses bukan penggantinya: pembayaran VA/QRIS sering lunas berjam-jam
  // kemudian tanpa pembeli pernah kembali ke sana.
  //
  // Idempoten karena posisinya: callback kembar sudah berhenti di cabang ALREADY_PAID jauh di
  // atas, jadi baris ini hanya tercapai pada perpindahan status yang BERHASIL — sekali per
  // pesanan. `transaction_id` di payload jadi lapis keduanya.
  //
  // SETELAH booking kurir, bukan sebelum: keduanya di-await sebelum membalas gateway, dan yang
  // menyangkut paket sungguhan berhak jalan lebih dulu. Kegagalan di sini tak mengubah balasan —
  // pembayarannya sah dan sudah tercatat apa pun kata Google.
  const productMeta = await productMetaFor(updated, log)
  await sendPurchaseEvent(updated, productMeta, log, await comboNamesFor(updated, log))

  // === Meta Purchase (Conversions API) ===
  // Alasan dan posisinya sama persis dengan GA4 di atas; event_id = nomor invoice (lihat
  // lib/meta-capi.ts). Tak pernah melempar, tak mengubah balasan ke gateway.
  await sendMetaPurchase(updated, productMeta, log)

  return NextResponse.json({ received: true, handled: true, status: 'PAID', shipment })
}

// Callback untuk pesanan yang sudah Lunas. Status tak disentuh — menimpanya berpotensi menarik
// kembali alur yang sudah maju (mis. sudah Dikirim → Diproses).
//
// Satu-satunya pengecualian: metode bayar. Callback yang menandai Lunas bisa tiba tanpa metode
// bayar; callback yang menyusul membawanya. Hanya kolom itu yang diisi, dan hanya bila masih kosong.
export async function respondAlreadyPaid(order: Order, invoice: string, log: string, paymentMethod?: string) {
  if (paymentMethod && !order.paymentMethod) {
    const filled = await fillPaymentMethodIfEmpty(invoice, paymentMethod)
    console.log(
      `${log} invoice=${invoice} sudah Lunas — ${filled ? `metode=${paymentMethod} dilengkapi` : 'metode tak jadi diisi'}`,
    )
    return NextResponse.json({ received: true, handled: filled, reason: 'ALREADY_PAID' })
  }
  console.log(`${log} invoice=${invoice} sudah Lunas — dilewati (idempoten)`)
  return NextResponse.json({ received: true, handled: false, reason: 'ALREADY_PAID' })
}

// Pesanan yang sudah dibatalkan tak boleh hidup kembali oleh callback yang datang terlambat — tapi
// uangnya nyata dan harus dikembalikan. Pembayarannya dicatat & pesanan dimasukkan ke daftar
// Pengembalian Dana (recordPaymentAfterCancel). Dulu hanya dicatat log, jadi uangnya tak terlihat
// di OMS (terbukti INV-20261105-5TTTC6D8, DANA yang dibayar setelah pesanan dibatalkan).
//
// Gagal tulis → 500 supaya gateway mengirim ulang; 'no-row' = sudah dicatat callback sebelumnya.
export async function respondPaidButCancelled(
  invoice: string,
  log: string,
  transactionId?: string,
  paymentMethod?: string,
  paidAt?: string,
) {
  const result = await recordPaymentAfterCancel(invoice, {
    ...(transactionId ? { transactionId } : {}),
    ...(paymentMethod ? { paymentMethod } : {}),
    ...(paidAt ? { paidAt } : {}),
  })
  if (result === 'error') {
    console.error(`${log} invoice=${invoice} dibayar setelah DIBATALKAN — gagal dicatat, minta dikirim ulang`)
    return NextResponse.json({ error: 'Gagal memperbarui pesanan.' }, { status: 500 })
  }
  console.error(
    `${log} invoice=${invoice} PEMBAYARAN MASUK untuk pesanan yang sudah DIBATALKAN — ` +
      (result === 'written' ? 'dicatat & masuk daftar Pengembalian Dana' : 'sudah tercatat sebelumnya'),
  )
  revalidatePath('/oms/dashboard')
  return NextResponse.json({ received: true, handled: result === 'written', reason: 'ORDER_CANCELLED' })
}

// SKU & kategori tiap produk dalam pesanan — keduanya TIDAK tersimpan di order_items.
//
// SKU-nya yang penting: halaman detail produk mengirim `sku || id` sebagai item_id GA4, jadi
// purchase harus memakai aturan yang sama atau GA4 mencatat barang yang sama sebagai dua item
// berbeda, dan funnel view_item → purchase putus di langkah terakhir.
//
// Dibaca dari cache storefront yang memang sudah hangat (tag `products`), jadi ini bukan
// perjalanan tambahan ke database pada jalur webhook.
async function productMetaFor(order: Order, log: string): Promise<Map<string, ProductMeta>> {
  const meta = new Map<string, ProductMeta>()
  try {
    const dibutuhkan = new Set(order.items.map((it) => it.productId))
    for (const product of await getCachedProducts()) {
      if (!dibutuhkan.has(product.id)) continue
      meta.set(product.id, { sku: product.sku, category: product.category })
    }
  } catch (e) {
    // Gagal membaca produk TIDAK boleh membatalkan pengiriman event: payload tetap terkirim
    // dengan item_id jatuh ke productId. Laporannya jadi kurang rapi, bukan hilang.
    console.error(`${log} gagal membaca SKU produk untuk GA4:`, e instanceof Error ? e.message : e)
  }
  return meta
}

// Nama paket untuk item yang dibeli lewat combo (GA4 item_list_name, lib/ga-combo.ts). Pesanan
// tanpa paket = nol query. Gagal baca TIDAK membatalkan event: item tetap ditandai dengan id paket.
async function comboNamesFor(order: Order, log: string): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const ids = [...new Set(order.items.map((it) => it.comboId).filter((id): id is string => Boolean(id)))]
  for (const id of ids) {
    try {
      const combo = await getComboById(id)
      if (combo) names.set(id, combo.name)
    } catch (e) {
      console.error(`${log} gagal membaca nama paket ${id} untuk GA4:`, e instanceof Error ? e.message : e)
    }
  }
  return names
}

// === Pembayaran kedaluwarsa / gagal ===

export async function handleFailed(order: Order, invoice: string, transactionId?: string) {
  // Penutupan pesanan & pelepasan stok TIDAK ditulis di sini melainkan di expireOrder, karena
  // penyapu terjadwal (cron/expire-orders) harus melakukan hal yang sama persis. Callback ini
  // jalur tercepat, bukan satu-satunya — dan dua jalur yang menyalin logika stok cepat atau
  // lambat akan menyimpang.
  const outcome = await expireOrder(order, invoice, 'webhook', transactionId)

  if (!outcome.ok) {
    return NextResponse.json({ error: 'Gagal memperbarui pesanan.' }, { status: 500 })
  }
  if (!outcome.released) {
    return NextResponse.json({ received: true, handled: false, reason: outcome.reason })
  }

  // Stok kembali → segarkan cache storefront agar stok & jumlah terjual tampil akurat.
  revalidateAfterExpiry(order.items.map((i) => i.productId))

  return NextResponse.json({ received: true, handled: true, status: 'FAILED' })
}
