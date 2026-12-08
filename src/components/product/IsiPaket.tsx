// src/components/product/IsiPaket.tsx
// Seksi "Isi Paket" di halaman detail PRODUK PAKET (bundle, SKU tetap — lihat docs/produk-paket.md).
// BUKAN rekomendasi "Paket Combo" (BundleOffer): paket di sini dijual sebagai satu produk, isinya
// hanya informasi apa saja yang diterima pembeli.
//
// Server Component: data isi sudah disusun di page.tsx (susunIsiPaket), tak ada interaksi.

import ThumbImage from '@/components/ui/ThumbImage'
import Link from 'next/link'
import { formatRupiah } from '@/lib/format'
import { productPath } from '@/lib/product-url'
import { hitungHematPaket, type IsiPaketTampil } from '@/lib/paket'

export default function IsiPaket({ isi, paketPrice }: { isi: IsiPaketTampil[]; paketPrice: number }) {
  if (isi.length === 0) return null
  const hemat = hitungHematPaket(isi, paketPrice)

  return (
    <section className="bg-white px-4 py-4">
      <h2 className="mb-2 text-sm font-bold text-zinc-800">Isi Paket</h2>

      <ul className="divide-y divide-zinc-100">
        {isi.map((item) => {
          const isiBaris = (
            <>
              <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-zinc-100 bg-brand-surface">
                {item.imageUrl && (
                  <ThumbImage src={item.imageUrl} alt={item.name} fill unoptimized sizes="48px" className="object-cover" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm text-zinc-700">{item.name}</p>
                {item.variantName && <p className="text-xs text-zinc-500">{item.variantName}</p>}
              </div>
              <span className="shrink-0 text-sm font-semibold text-zinc-800">× {item.quantity}</span>
            </>
          )
          return (
            <li key={item.key}>
              {item.linkable ? (
                <Link
                  href={productPath(item.productId, item.name)}
                  className="flex items-center gap-3 py-2 transition hover:bg-brand-surface"
                >
                  {isiBaris}
                </Link>
              ) : (
                <div className="flex items-center gap-3 py-2">{isiBaris}</div>
              )}
            </li>
          )
        })}
      </ul>

      {/* Hanya tampil bila memang lebih murah daripada membeli isinya satu per satu */}
      {hemat && (
        <p className="mt-2 border-t border-zinc-100 pt-2 text-xs text-zinc-500">
          Total harga satuan <span className="line-through">{formatRupiah(hemat.totalSatuan)}</span>
          {' · '}
          <span className="font-semibold text-brand-primary">Hemat {formatRupiah(hemat.hemat)}</span>
        </p>
      )}
    </section>
  )
}
