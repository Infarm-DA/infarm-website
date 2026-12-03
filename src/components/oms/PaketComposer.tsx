'use client'

// src/components/oms/PaketComposer.tsx
// Penyusun isi PRODUK PAKET (bundle) — dipakai form Upload Produk dan modal Edit Produk OMS.
//
// Admin mencari produk yang sudah ada, memilih varian bila produknya bervarian, lalu mengisi jumlah
// per paket. Stok paket TIDAK diketik: dihitung di sini dengan fungsi yang sama dengan server
// (lib/paket.ts) supaya admin langsung melihat "stok paket N, dibatasi oleh SKU X". Server tetap
// menghitung ulang & memvalidasi — layar ini bukan sumber kebenaran.
// Jumlah berat isi hanya PEMBANDING untuk kolom "Berat 1 Paket" yang diisi admin (sejak 4 Nov 2026
// berat paket tidak lagi dihitung dari isinya: kemasan & barang tanpa SKU ikut menambah berat).

import { useEffect, useMemo, useState } from 'react'
import { Search, Trash2 } from 'lucide-react'
import { formatWeight } from '@/lib/shipping-weight'
import {
  PAKET_MAX_QTY,
  bundleWeight,
  deriveBundleStock,
  paketItemKey,
  validatePaketComposition,
  type PaketItem,
} from '@/lib/paket'
import type { StoredProduct } from '@/types/product'
import type { ProductVariant } from '@/types/variant'

// Satu baris isi paket di form. quantity '' = input sedang dikosongkan admin.
export type PaketDraftItem = { productId: string; variantId?: string; quantity: number | '' }

// Ringkasan yang dilaporkan ke form induk: error validasi (null = valid) + angka turunan.
export type PaketComposerStatus = {
  error: string | null
  stock: number
  berat?: number
}

// Draf → payload `paketItems` untuk /api/products/{create,update}.
export function paketDraftToPayload(items: PaketDraftItem[]): PaketItem[] {
  return items.map((i) => ({
    productId: i.productId,
    ...(i.variantId ? { variantId: i.variantId } : {}),
    quantity: i.quantity === '' ? 0 : i.quantity,
  }))
}

export default function PaketComposer({
  value,
  onChange,
  onStatusChange,
  excludeProductId,
}: {
  value: PaketDraftItem[]
  onChange: (next: PaketDraftItem[]) => void
  onStatusChange?: (status: PaketComposerStatus) => void
  excludeProductId?: string // produk yang sedang diedit (paket tak boleh berisi dirinya sendiri)
}) {
  const [products, setProducts] = useState<StoredProduct[]>([])
  const [variantCount, setVariantCount] = useState<Record<string, number>>({})
  const [variantsOf, setVariantsOf] = useState<Record<string, ProductVariant[]>>({})
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  // Katalog produk (fresh) + jumlah varian per produk, sekali saat komponen dibuka.
  useEffect(() => {
    let batal = false
    Promise.all([
      fetch('/api/products/list?fresh=1').then((r) => r.json() as Promise<{ products?: StoredProduct[] }>),
      fetch('/api/variants/summary').then(
        (r) => r.json() as Promise<{ summaries?: Record<string, { count: number }> }>,
      ),
    ])
      .then(([list, summary]) => {
        if (batal) return
        setProducts(list.products ?? [])
        setVariantCount(
          Object.fromEntries(Object.entries(summary.summaries ?? {}).map(([id, s]) => [id, s.count])),
        )
      })
      .catch(() => {
        if (!batal) setLoadError('Daftar produk gagal dimuat. Tutup lalu buka lagi.')
      })
    return () => {
      batal = true
    }
  }, [])

  // Varian produk bervarian yang ada di isi paket — diambil sekali per produk (stok & SKU varian).
  const neededVariantProducts = useMemo(
    () => [...new Set(value.map((i) => i.productId))].filter((id) => (variantCount[id] ?? 0) > 0),
    [value, variantCount],
  )
  useEffect(() => {
    const belum = neededVariantProducts.filter((id) => !variantsOf[id])
    if (belum.length === 0) return
    let batal = false
    Promise.all(
      belum.map((id) =>
        fetch(`/api/variants/list?productId=${encodeURIComponent(id)}`)
          .then((r) => r.json() as Promise<{ variants?: ProductVariant[] }>)
          .then((d) => [id, d.variants ?? []] as const)
          .catch(() => [id, []] as const),
      ),
    ).then((pairs) => {
      if (!batal) setVariantsOf((prev) => ({ ...prev, ...Object.fromEntries(pairs) }))
    })
    return () => {
      batal = true
    }
  }, [neededVariantProducts, variantsOf])

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])

  // Hasil pencarian: produk aktif, bukan paket, bukan produk yang sedang diedit.
  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return products
      .filter((p) => !p.archived && !p.isPaket && p.id !== excludeProductId)
      .filter((p) => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q))
      .slice(0, 8)
  }, [products, query, excludeProductId])

  // Validasi & angka turunan — fungsi yang SAMA dengan server.
  const status = useMemo<PaketComposerStatus & { limitingSku: string | null }>(() => {
    const payload = paketDraftToPayload(value)
    const productOf = (id: string) => {
      const p = byId.get(id)
      if (!p) return undefined
      if ((variantCount[id] ?? 0) === 0) return { isPaket: Boolean(p.isPaket), variantIds: [] }
      const loaded = variantsOf[id]
      // Daftar varian belum termuat: varian yang dipilih dianggap sah dulu (server memeriksa ulang);
      // penanda '…' memastikan produk bervarian tanpa pilihan varian tetap ditolak.
      const chosen = payload.filter((x) => x.productId === id && x.variantId).map((x) => x.variantId as string)
      return { isPaket: Boolean(p.isPaket), variantIds: loaded ? loaded.map((v) => v.id) : [...chosen, '…'] }
    }
    const error =
      products.length === 0
        ? 'Memuat daftar produk…'
        : value.some((i) => i.quantity === '')
          ? 'Jumlah tiap isi paket wajib diisi.'
          : validatePaketComposition(payload, { paketId: excludeProductId, productOf })

    // Stok efektif isi: varian dari daftar varian (sudah stok gudang), produk dari katalog.
    const variantOf = (item: PaketItem) =>
      item.variantId ? variantsOf[item.productId]?.find((v) => v.id === item.variantId) : undefined
    const { stock, limitingKey } = deriveBundleStock(payload, (item) => {
      const p = byId.get(item.productId)
      if (!p || p.archived) return 0
      return item.variantId ? (variantOf(item)?.stock ?? 0) : p.stock
    })
    const limiting = payload.find((i) => paketItemKey(i) === limitingKey)
    const limitingSku = limiting
      ? (variantOf(limiting)?.sku ?? byId.get(limiting.productId)?.sku ?? null)
      : null
    const berat = bundleWeight(payload, (id) => byId.get(id)?.berat)
    return { error, stock, berat, limitingSku }
  }, [value, byId, variantCount, variantsOf, excludeProductId, products.length])

  useEffect(() => {
    onStatusChange?.({ error: status.error, stock: status.stock, berat: status.berat })
  }, [status, onStatusChange])

  // Isi tanpa berat — ditunjukkan supaya admin tahu produk mana yang harus dilengkapi.
  const tanpaBerat = [
    ...new Set(
      value.flatMap((i) => {
        const p = byId.get(i.productId)
        return p && !p.berat ? [p.sku] : []
      }),
    ),
  ]

  function addProduct(p: StoredProduct) {
    setQuery('')
    const hasVariants = (variantCount[p.id] ?? 0) > 0
    // Produk tanpa varian yang sudah ada di isi → tambah jumlahnya saja, jangan baris ganda.
    if (!hasVariants) {
      const idx = value.findIndex((i) => i.productId === p.id && !i.variantId)
      if (idx !== -1) {
        onChange(
          value.map((i, n) =>
            n === idx ? { ...i, quantity: Math.min(PAKET_MAX_QTY, (i.quantity || 0) + 1) } : i,
          ),
        )
        return
      }
    }
    onChange([...value, { productId: p.id, quantity: 1 }])
  }

  function update(index: number, patch: Partial<PaketDraftItem>) {
    onChange(value.map((item, n) => (n === index ? { ...item, ...patch } : item)))
  }

  return (
    <div className="space-y-3">
      {/* Pencarian produk isi */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari produk isi paket (nama / SKU)…"
          className="w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
        />
        {results.length > 0 && (
          <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
            {results.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => addProduct(p)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-emerald-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-gray-800">{p.name}</span>
                    <span className="block text-xs text-gray-400">
                      {p.sku}
                      {(variantCount[p.id] ?? 0) > 0 ? ' · bervarian' : ''}
                    </span>
                  </span>
                  <span className="flex-none text-xs text-gray-500">Stok {p.stock}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {loadError && <p className="text-xs font-medium text-red-600">{loadError}</p>}

      {/* Daftar isi */}
      {value.length === 0 ? (
        <p className="rounded-lg border border-dashed border-gray-300 px-3 py-4 text-center text-xs text-gray-400">
          Belum ada isi. Cari lalu pilih produk yang dijual di dalam paket ini.
        </p>
      ) : (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {value.map((item, index) => {
            const p = byId.get(item.productId)
            const hasVariants = (variantCount[item.productId] ?? 0) > 0
            const variants = variantsOf[item.productId] ?? []
            return (
              <li key={`${paketItemKey(item)}-${index}`} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-800">{p?.name ?? 'Memuat…'}</p>
                  <p className="text-xs text-gray-400">
                    {p?.sku}
                    {p?.archived ? ' · diarsipkan (dihitung stok 0)' : ''}
                  </p>
                </div>
                {hasVariants && (
                  <select
                    value={item.variantId ?? ''}
                    onChange={(e) => update(index, { variantId: e.target.value || undefined })}
                    aria-label="Varian isi paket"
                    className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900"
                  >
                    <option value="">Pilih varian…</option>
                    {variants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.sku})
                      </option>
                    ))}
                  </select>
                )}
                <label className="flex items-center gap-1.5 text-xs text-gray-500">
                  ×
                  <input
                    type="text"
                    inputMode="numeric"
                    value={item.quantity}
                    onChange={(e) => {
                      const d = e.target.value.replace(/\D/g, '')
                      update(index, { quantity: d === '' ? '' : Math.min(PAKET_MAX_QTY, Number(d)) })
                    }}
                    aria-label="Jumlah per paket"
                    className="w-16 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => onChange(value.filter((_, n) => n !== index))}
                  aria-label="Keluarkan dari paket"
                  className="rounded-md p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {/* Angka turunan (read-only) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
          <p className="text-xs text-gray-500">Stok paket (otomatis)</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums text-gray-800">{status.stock}</p>
          {status.limitingSku && value.length > 1 && (
            <p className="text-xs text-gray-500">dibatasi oleh {status.limitingSku}</p>
          )}
        </div>
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
          <p className="text-xs text-gray-500">Jumlah berat isi (pembanding)</p>
          <p className="mt-0.5 text-lg font-bold tabular-nums text-gray-800">
            {status.berat !== undefined ? formatWeight(status.berat) : '—'}
          </p>
          {tanpaBerat.length > 0 && (
            <p className="text-xs text-orange-700">Berat belum diisi: {tanpaBerat.join(', ')}</p>
          )}
        </div>
      </div>
      {status.error && value.length > 0 && <p className="text-xs font-medium text-red-600">{status.error}</p>}
      <p className="text-xs text-gray-400">
        Paket tidak punya stok sendiri: stoknya mengikuti isi yang paling sedikit, dan berkurang dari
        stok isinya saat dibeli.
      </p>
    </div>
  )
}
