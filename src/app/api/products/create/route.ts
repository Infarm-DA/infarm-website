// src/app/api/products/create/route.ts
// API menulis produk baru ke mock database.
// Dipanggil POST dari form Upload Produk OMS.

import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/oms-guard'
import { revalidatePath, revalidateTag } from 'next/cache'
import { saveProduct } from '@/lib/mock-db/products'
import { paketItemLabels, parseAndValidatePaket } from '@/lib/mock-db/paket'
import { parseStockPerWarehouse, writeStockPerWarehouse } from '@/lib/warehouse'
import { recordAdminStockChanges } from '@/lib/stock-audit'
import { PRODUCT_CATEGORIES } from '@/lib/data/categories'
import {
  validateName,
  validateSkuFormat,
  validatePrice,
  validateOriginalPrice,
  validateStock,
  validateMinOrderQty,
  validateBerat,
  validateDescription,
  validateImages,
  MAX_PRODUCT_IMAGES,
} from '@/lib/product-validation'
import { validateProductImages } from '@/lib/product-image-validation'
import type { CreateProductInput, ProductCategory } from '@/types/product'
import { logAdminActivity } from '@/lib/admin-activity'

// 'fs' butuh runtime Node.js (bukan Edge)
export const runtime = 'nodejs'

const VALID_CATEGORIES = PRODUCT_CATEGORIES.map((c) => c.slug) as string[]

// Validasi payload di server (jangan percaya input client). Kembalikan pesan error atau null.
// Aturan sama dengan client (src/lib/product-validation.ts) — pertahanan berlapis.
//
// `isPaket`: produk paket tak punya stok sendiri (turunan dari isinya), jadi stok tak diwajibkan.
// Beratnya TETAP wajib: berat 1 paket utuh yang diisi admin. Isi paketnya divalidasi terpisah.
function validatePayload(body: unknown, isPaket = false): { input: CreateProductInput } | { error: string } {
  if (typeof body !== 'object' || body === null) return { error: 'Body tidak valid.' }
  const b = body as Record<string, unknown>

  if (typeof b.sku !== 'string') return { error: 'SKU wajib diisi.' }
  const skuErr = validateSkuFormat(b.sku)
  if (skuErr) return { error: skuErr }

  if (typeof b.name !== 'string') return { error: 'Nama produk wajib diisi.' }
  const nameErr = validateName(b.name)
  if (nameErr) return { error: nameErr }

  if (typeof b.category !== 'string' || !VALID_CATEGORIES.includes(b.category)) {
    return { error: 'Pilih kategori produk.' }
  }

  const priceErr = validatePrice(typeof b.price === 'number' ? b.price : '')
  if (priceErr) return { error: priceErr }

  // Harga asli opsional; bila diisi wajib > harga jual
  const originalPrice = typeof b.originalPrice === 'number' ? b.originalPrice : undefined
  const origErr = validateOriginalPrice(originalPrice ?? '', typeof b.price === 'number' ? b.price : '')
  if (origErr) return { error: origErr }

  const stockErr = isPaket ? undefined : validateStock(typeof b.stock === 'number' ? b.stock : '')
  if (stockErr) return { error: stockErr }

  // Minimum pembelian: opsional di payload (produk lama/klien lama) → default 1 = tanpa batasan
  const minOrderQty = typeof b.minOrderQty === 'number' ? b.minOrderQty : 1
  const minQtyErr = validateMinOrderQty(minOrderQty)
  if (minQtyErr) return { error: minQtyErr }

  // Berat (gram): WAJIB untuk produk baru — tak ada alasan produk baru lahir tanpa berat, dan
  // membiarkannya kosong berarti buyer dikutip ongkir dari berat cadangan, bukan berat sebenarnya.
  // Berlaku juga untuk paket (berat 1 paket, termasuk kemasan & barang tanpa SKU).
  const beratErr = validateBerat(typeof b.berat === 'number' ? b.berat : '')
  if (beratErr) return { error: beratErr }

  if (typeof b.description !== 'string') return { error: 'Deskripsi wajib diisi.' }
  const descErr = validateDescription(b.description)
  if (descErr) return { error: descErr }

  // Galeri: wajib array string; minimal 1, maksimal MAX_PRODUCT_IMAGES
  if (!Array.isArray(b.images) || !b.images.every((s) => typeof s === 'string')) {
    return { error: 'Gambar produk tidak valid.' }
  }
  if (b.images.length > MAX_PRODUCT_IMAGES) return { error: `Maksimal ${MAX_PRODUCT_IMAGES} gambar per produk` }
  const imgErr = validateImages(b.images.length)
  if (imgErr) return { error: imgErr }

  return {
    input: {
      name: (b.name as string).trim(),
      sku: (b.sku as string).trim(),
      category: b.category as ProductCategory,
      price: b.price as number,
      originalPrice,
      stock: isPaket ? 0 : (b.stock as number),
      minOrderQty,
      berat: b.berat as number,
      description: (b.description as string).trim(),
      imageUrl: typeof b.imageUrl === 'string' ? b.imageUrl : undefined,
      images: b.images as string[],
      // Penanda PPN (opsional; hanya untuk ekspor FAT). Selain boolean true dianggap tidak kena.
      kenaPpn: b.kenaPpn === true,
    },
  }
}

// Menyimpan produk baru dari OMS
export async function POST(request: Request) {
  // Guard: endpoint OMS — wajib sesi admin (K-1)
  const unauthorized = await requireAdmin()
  if (unauthorized) return unauthorized

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  // Produk paket = `paketItems` dikirim (toggle "Produk paket" di form OMS).
  const paketRaw = (body as Record<string, unknown> | null)?.paketItems
  const isPaket = paketRaw !== undefined && paketRaw !== null

  const result = validatePayload(body, isPaket)
  if ('error' in result) {
    return NextResponse.json({ error: result.error }, { status: 422 })
  }

  // Isi paket: bentuk + aturan (tak kosong, jumlah bulat ≥ 1, tak ganda, tak bersarang, varian wajib
  // untuk produk bervarian). Database menjaga aturan struktural yang sama lewat trigger.
  let paket: Awaited<ReturnType<typeof parseAndValidatePaket>> | undefined
  if (isPaket) {
    paket = await parseAndValidatePaket(paketRaw)
    if ('error' in paket) return NextResponse.json({ error: paket.error }, { status: 422 })
    result.input.paketItems = paket.items
  }

  // Tipe, ukuran, dan ISI tiap gambar diperiksa di server (menutup SEC-019). validatePayload di
  // atas hanya memastikan gambar berupa array string dan jumlahnya wajar — ia sama sekali tidak
  // melihat APA isi string itu.
  const imageError = validateProductImages(result.input)
  if (imageError) return NextResponse.json({ error: imageError }, { status: 422 })

  // Rincian stok per gudang (mode multi). Divalidasi SEBELUM produk dibuat agar payload cacat
  // tidak meninggalkan produk tanpa stok yang benar.
  const perWarehouse = parseStockPerWarehouse((body as Record<string, unknown>).stockPerWarehouse)
  if (perWarehouse.error) {
    return NextResponse.json({ error: perWarehouse.error }, { status: 422 })
  }

  let saved: Awaited<ReturnType<typeof saveProduct>>
  try {
    saved = await saveProduct(result.input)
  } catch (e) {
    if (!isPaket) throw e
    // Isi paket ditolak database (mis. trigger cek_komponen_paket) — produknya sudah dihapus lagi
    // oleh saveProduct, jadi aman diulang.
    console.error('Gagal menyimpan produk paket:', e)
    return NextResponse.json(
      { error: 'Gagal menyimpan isi paket. Periksa isinya lalu coba lagi.' },
      { status: 500 },
    )
  }

  // saveProduct sudah menaruh `stock` ke gudang default; rincian per gudang menimpanya bila ada.
  // Produk paket tak punya stok sendiri → rincian per gudang diabaikan.
  if (!isPaket && perWarehouse.entries && perWarehouse.entries.length > 0) {
    await writeStockPerWarehouse(saved.id, perWarehouse.entries)

    // Stok AWAL produk baru ikut dicatat ke riwayat: tanpa ini, baris pertama riwayat sebuah produk
    // akan seolah muncul dari angka yang tak pernah diisi siapa pun. Produk baru → stok sebelum = 0.
    await recordAdminStockChanges(
      perWarehouse.entries.map((entry) => ({
        productId: saved.id,
        warehouseId: entry.warehouseId,
        stokBefore: 0,
        stokAfter: entry.stok,
      })),
      'product_form',
    )
  }

  // Segarkan cache halaman storefront agar produk baru langsung tampil saat navigasi.
  // '/produk/[id]' butuh arg 'page' karena route dinamis (revalidasi semua halaman detail).
  await logAdminActivity({
    action: 'product.create',
    entityType: 'product',
    entityId: saved.id,
    entityLabel: saved.name,
    details: {
      sku: result.input.sku,
      category: result.input.category,
      price: result.input.price,
      ...(paket && 'items' in paket
        ? { isiPaket: paketItemLabels(paket.items, paket.info), berat: saved.berat ?? null }
        : {
            stock: result.input.stock,
            berat: result.input.berat,
            ...(perWarehouse.entries?.length ? { stokPerGudang: perWarehouse.entries } : {}),
          }),
    },
  })

  revalidatePath('/')
  revalidatePath('/products')
  revalidatePath('/produk/[id]', 'page')
  // Invalidasi cache baca storefront (cached-reads) agar produk baru langsung muncul
  revalidateTag('products', 'max')

  return NextResponse.json({ success: true, product: saved }, { status: 201 })
}
