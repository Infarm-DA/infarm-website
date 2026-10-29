// src/app/api/orders/cancel-by-phone/route.ts
// LANGKAH akhir pembatalan: batalkan pesanan setelah RE-VERIFIKASI DUA IDENTITAS ke DB
// (defense-in-depth — tidak percaya hasil verify sisi client) + cek status di server.
// Set status 'Dibatalkan' + kembalikan stok. Aturan status = sama dengan alur token (/api/orders/cancel).
//
// ── DUA IDENTITAS, keduanya diverifikasi di sini (menutup SEC-037) ──
// Endpoint ini dulu hanya menuntut nomor invoice + no_telepon. Halaman /cancel-order memang
// meminta email lebih dulu lalu no_telepon sebagai konfirmasi, tetapi properti "dua identitas"
// itu HANYA hidup di UI: siapa pun yang memanggil endpoint ini langsung tak perlu tahu email
// pemilik pesanan sama sekali. Dibuktikan saat audit — satu request berisi orderId dan phone saja
// membatalkan pesanan sungguhan.
//
// Kini `email` WAJIB ada di payload dan dicocokkan ke orders.email. Jadi pembatalan benar-benar
// menuntut dua data berbeda dari pesanan yang sama, dan keduanya diperiksa SERVER, bukan UI.
// Jangan melonggarkan ini kembali menjadi telepon saja: sendirian, no_telepon hanya menyembunyikan
// 4 digit tengah (lihat maskPhone di /track) sehingga ruang tebaknya cuma 10.000.
//
// Perlindungan: honeypot `website` + rate limit per-IP & per-nomor (threshold lebih ketat
// karena ini aksi destruktif — lihat @/lib/rate-limit). Menutup temuan K-1 audit keamanan
// 2026-07-24 (docs/security/audit-2026-07-24.md).

import { NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import {
  getOrderByOrderId,
  getOrderUuidByInvoice,
  markRefundNeeded,
  updateOrderStatus,
} from '@/lib/mock-db/orders'
import { restoreStock } from '@/lib/mock-db/products'
import { recordOrderStockChanges } from '@/lib/stock-audit'
import { normalizePhone, isValidPhone } from '@/lib/phone'
import { normalizeEmail, isValidEmail } from '@/lib/email'
import { evaluateBuyerCancel } from '@/lib/order-cancellation'
import { expireInvoiceForCancelledOrder } from '@/lib/order-invoice-expiry'
import type { OrderFulfillmentStatus } from '@/types/order'
import { RATE_LIMITS, enforceRateLimit, getClientIp } from '@/lib/rate-limit'
import { releasePromoQuota } from '@/lib/mock-db/promotions'

export const runtime = 'nodejs'

const CANCELLABLE: OrderFulfillmentStatus[] = ['Menunggu Pembayaran', 'Diproses']

export async function POST(request: Request) {
  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  // Honeypot → tolak senyap (anggap gagal biasa)
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return NextResponse.json({ error: 'Permintaan tidak valid.' }, { status: 400 })
  }

  // Rate limit per-IP: aksi destruktif → threshold lebih ketat dari endpoint baca
  const ip = getClientIp(request)
  const limitedByIp = enforceRateLimit(`cancel-by-phone:ip:${ip}`, RATE_LIMITS.PHONE_WRITE_IP)
  if (limitedByIp) return limitedByIp

  const orderId = typeof body.orderId === 'string' ? body.orderId.trim().replace(/^#/, '') : ''
  const rawPhone = typeof body.phone === 'string' ? body.phone : ''
  const rawEmail = typeof body.email === 'string' ? body.email : ''
  if (!orderId) return NextResponse.json({ error: 'Pesanan tidak valid.' }, { status: 400 })
  if (!isValidEmail(rawEmail)) {
    return NextResponse.json({ error: 'Email tidak valid.' }, { status: 400 })
  }
  if (!isValidPhone(rawPhone)) {
    return NextResponse.json({ error: 'Nomor telepon tidak valid.' }, { status: 400 })
  }

  // Rate limit per-pesanan untuk aksi destruktif. Dikunci pada NOMOR PESANAN dengan alasan yang
  // sama seperti verify-cancel (SEC-038): mengunci pada nilai yang ditebak berarti penebak selalu
  // mendapat ember baru. Bedanya di sini SETIAP percobaan dihitung, bukan hanya yang gagal —
  // membatalkan pesanan yang sama berkali-kali memang bukan perilaku wajar.
  const normalizedPhone = normalizePhone(rawPhone)
  const email = normalizeEmail(rawEmail)
  const limitedByOrder = enforceRateLimit(
    `cancel-by-phone:order:${orderId}`,
    RATE_LIMITS.PHONE_WRITE_PHONE,
  )
  if (limitedByOrder) return limitedByOrder

  // Query ULANG dari DB
  const order = await getOrderByOrderId(orderId)

  // === RE-VERIFIKASI kepemilikan — DUA identitas, keduanya wajib cocok ===
  //
  // Lihat catatan di kepala berkas: sebelum SEC-037 ditutup, hanya no_telepon yang diperiksa.
  //
  // Pesanan lama ber-email NULL tak akan pernah lolos: normalizeEmail(undefined) menghasilkan
  // string kosong sementara `email` dijamin tidak kosong oleh isValidEmail di atas. Itu memang
  // diinginkan — pesanan tanpa email tak punya pemilik yang bisa dibuktikan lewat jalur ini, dan
  // pemiliknya masih bisa memakai tautan pembatalan bertoken.
  //
  // ── SATU respons untuk KETIGA kegagalan (menutup SEC-040) ──
  // Sebelumnya perbedaannya terus terang: 404 "Pesanan tidak ditemukan" versus 403 yang menyebut
  // persis identitas mana yang tak cocok. Pemanggil karena itu bisa memastikan sebuah invoice
  // nyata tanpa tahu apa pun tentang pemiliknya, lalu memusatkan tebakannya hanya ke invoice yang
  // sudah terbukti ada. Lebih buruk lagi, pesan yang memisahkan "email salah" dari "telepon salah"
  // mengubah satu tebakan gabungan menjadi dua tebakan terpisah yang jauh lebih murah.
  //
  // Kini ketiganya menghasilkan status DAN kalimat yang sama persis. Harga yang dibayar disadari:
  // pemilik sah yang salah ketik tak lagi diberi tahu field mana yang keliru. Itu trade-off yang
  // sama yang sudah diterima /api/oms/login, dan pada aksi destruktif seperti ini nilainya lebih
  // besar daripada di form biasa.
  const ownershipOk =
    !!order &&
    email === normalizeEmail(order.customerEmail ?? '') &&
    normalizedPhone === normalizePhone(order.customerPhone ?? '')
  if (!order || !ownershipOk) {
    return NextResponse.json(
      { error: 'Email atau nomor telepon tidak cocok dengan pesanan ini.' },
      { status: 403 },
    )
  }

  // Validasi di SERVER, memakai aturan yang SAMA dengan /api/orders/cancel dan dengan halaman
  // pembatalan (`evaluateBuyerCancel`). Termasuk pagar terpenting: pesanan yang resinya sudah
  // terbit tak bisa dibatalkan sendiri meski statusnya masih 'Diproses' — booking kurir dijalankan
  // saat pembayaran masuk, jauh sebelum admin menandainya 'Dikirim'.
  const verdict = evaluateBuyerCancel(order)
  if (!verdict.ok) {
    return NextResponse.json({ error: verdict.message, code: verdict.code }, { status: 409 })
  }

  // COMPARE-AND-SWAP: status lama ikut menjadi syarat UPDATE (SEC-020). Pemeriksaan `current` di
  // atas hanya melihat keadaan pada SAAT ITU; di antara pemeriksaan dan penulisan, permintaan
  // kembar bisa menyelinap. Hanya satu yang akan mendapat baris kembali dari sini.
  const updated = await updateOrderStatus(orderId, 'Dibatalkan', undefined, CANCELLABLE)
  if (!updated) {
    // Kalah lomba (atau statusnya berubah dari sisi OMS sejak pemeriksaan di atas). Jangan
    // meneruskan ke pengembalian stok — pemenangnya sudah melakukannya.
    return NextResponse.json(
      { error: 'Pesanan ini sudah dibatalkan atau statusnya berubah. Muat ulang halaman.' },
      { status: 409 },
    )
  }

  // Kembalikan stok yang dialokasikan untuk pesanan ini, ke gudang pemenuhnya
  await restoreStock(
    order.items.map((i) => ({
      productId: i.productId,
      quantity: i.quantity,
      variantId: i.variantId ?? undefined,
      komponenPaket: i.komponenPaket,
    })),
    order.warehouseId,
  )
  // Kembalikan juga kuota promo yang dipakai pesanan ini (idempoten, lihat releasePromoQuota)
  await releasePromoQuota(order.orderId)

  // Riwayat mutasi: stok kembali karena pembatalan oleh pembeli (lihat catatan di orders/cancel).
  const orderUuid = await getOrderUuidByInvoice(order.orderId)
  await recordOrderStockChanges({
    items: order.items.map((i) => ({
      productId: i.productId,
      ...(i.variantId ? { variantId: i.variantId } : {}),
      quantity: i.quantity,
      ...(i.komponenPaket ? { komponenPaket: i.komponenPaket } : {}),
    })),
    ...(order.warehouseId ? { warehouseId: order.warehouseId } : {}),
    orderInvoice: order.orderId,
    ...(orderUuid ? { orderId: orderUuid } : {}),
    direction: 'in',
  })

  // Matikan tagihan Xendit yang mungkin masih hidup — alasan & perilaku sama persis dengan
  // alur cancel token; lihat catatan lengkapnya di src/app/api/orders/cancel/route.ts.
  await expireInvoiceForCancelledOrder(order)

  // Tandai perlu pengembalian dana bila pesanannya sudah lunas — alasan sama dengan alur token.
  if (order.paymentStatus === 'Lunas') await markRefundNeeded(order.orderId)

  // Stok kembali → segarkan cache storefront (sama seperti alur cancel token)
  revalidatePath('/')
  revalidatePath('/products')
  for (const i of order.items) revalidatePath(`/produk/${i.productId}`)
  revalidateTag('products', 'max')
  // Stok varian dibaca dari cache bertanda 'variants' (cached-reads.ts) — ikut disegarkan.
  revalidateTag('variants', 'max')
  revalidateTag('sales', 'max')

  return NextResponse.json({ success: true, orderId: order.orderId, status: 'Dibatalkan' })
}
