// src/app/api/oms/stock-restore/retry/route.ts
// Tombol "Coba kembalikan stok" di OMS Pesanan: mencoba lagi mengembalikan stok pesanan batal yang
// sebagian stoknya gagal kembali ke gudang (audit U4). Wajib sesi admin (bukan staff) — ia
// menulis stok gudang, wewenang yang sama dengan Kelola Stok.
//
// Aman ditekan berkali-kali: yang dikembalikan hanya sisa yang tercatat di
// orders.stock_restore_pending, dan percobaan diklaim bersyarat sehingga cron pagi dan admin yang
// menekan tombol bersamaan tak bisa sama-sama mengembalikan stok yang sama.

import { NextResponse } from 'next/server'
import { requireAdminRole } from '@/lib/oms-guard'
import { logAdminActivity } from '@/lib/admin-activity'
import { normalizeInvoiceId } from '@/lib/invoice-id'
import { retryStockRestore } from '@/lib/order-stock-return'
import { revalidateAfterExpiry } from '@/lib/order-expiry'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const denied = await requireAdminRole('Akun Anda tidak berwenang mengubah stok.')
  if (denied) return denied

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON yang valid.' }, { status: 400 })
  }

  const invoice = normalizeInvoiceId(body.invoice)
  if (!invoice) {
    return NextResponse.json({ error: 'Nomor invoice tidak valid.' }, { status: 400 })
  }

  const hasil = await retryStockRestore(invoice)

  if (hasil.outcome === 'RESTORED' || hasil.outcome === 'STILL_FAILING') {
    if (hasil.productIds.length > 0) revalidateAfterExpiry(hasil.productIds)
    await logAdminActivity({
      action: 'stock.restore_retry',
      entityType: 'order',
      entityId: invoice,
      entityLabel: invoice,
      details: {
        hasil: hasil.outcome,
        ...(hasil.outcome === 'STILL_FAILING' ? { sisaUnit: hasil.remainingUnits } : {}),
      },
    })
  }

  // 200 untuk semua hasil yang terdefinisi: "tak ada yang tertunda" dan "sedang dicoba pemicu lain"
  // bukan galat — UI membedakannya dari `outcome`.
  return NextResponse.json(hasil)
}
