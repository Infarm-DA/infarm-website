'use client'

// src/app/oms/dashboard/orders/page.tsx
// Halaman Manajemen Pesanan OMS Infarm dengan filter tanggal, kurir, status pembayaran, & sorting.
// Membaca pesanan via GET /api/orders/list dengan query params untuk filter server-side.
// Filter tersimpan di URL query params untuk persistence saat reload/share link.

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Download, ChevronLeft, ChevronRight, Inbox, Eye, AlertTriangle, CalendarClock, XCircle } from 'lucide-react'
import OmsHeader from '@/components/oms/OmsHeader'
import BulkCancelModal from '@/components/oms/BulkCancelModal'
import OrderStatusModal from '@/components/oms/OrderStatusModal'
import PickupScheduleCard from '@/components/oms/PickupScheduleCard'
import WarehouseMultiFilter from '@/components/oms/WarehouseMultiFilter'
import DateRangePicker from '@/components/oms/DateRangePicker'
import { paymentMethodLabel } from '@/lib/payment-method'
import { ORDER_ITEM_EXPORT_HEADERS, orderExportFileName, orderItemExportRows } from '@/lib/order-export'
import { ORDER_ISSUE_META, isOrderIssueKind } from '@/lib/order-issues'
import {
  canCheckMengantarAwb,
  canPayUnpaid,
  canRebook,
  canRecordManualShipment,
  type ManualShipmentInput,
} from '@/lib/shipment-actions'
import { isUnpaidBalanceError, UNPAID_BALANCE_STEPS } from '@/lib/mengantar-order-doc'
import ManualShipmentModal from '@/components/oms/ManualShipmentModal'
import type {
  Order,
  OrderFulfillmentStatus,
  OrderPaymentStatus,
  RefundStatus,
} from '@/types/order'
import { formatDateTime, formatRupiah } from '@/lib/format'
import { ARRIVED_LABEL, isArrived } from '@/lib/order-arrival'
import {
  applyStatusSnapshots,
  shouldRefreshOnFocus,
  type StatusSnapshot,
} from '@/lib/order-status-refresh'

// Jeda penyegaran status (baca DB, /api/oms/orders/statuses) selama tab OMS dibuka.
// 90 detik: cukup rapat untuk terasa hidup bagi admin yang sedang memantau. Sejak 30 Nov 2026 yang
// dipanggil tiap putaran hanya query DB kecil, bukan lagi API kurir — perubahan dari webhook
// Mengantar muncul paling lambat satu putaran, atau seketika saat admin kembali ke tab.
const SYNC_INTERVAL_MS = 90_000

// === Konfigurasi Tab & Pagination ===

// Tab filter; 'Semua' = tanpa filter, sisanya cocokkan dengan Order.status
const TABS: Array<'Semua' | OrderFulfillmentStatus> = [
  'Semua',
  'Menunggu Pembayaran',
  'Diproses',
  'Dikirim',
  'Selesai',
  'Dibatalkan',
]

const PAGE_SIZE = 10

// Nilai filter gudang untuk pesanan lama yang belum punya gudang pemenuh (warehouse_id NULL).
// Harus sama dengan WAREHOUSE_FILTER_NONE di src/lib/mock-db/orders.ts.
const WAREHOUSE_NONE = 'none'

// Label kolom Gudang untuk pesanan tanpa gudang pemenuh (pesanan sebelum fitur multi-gudang,
// atau gudangnya sudah dihapus).
const WAREHOUSE_UNSET_LABEL = 'Belum ditentukan'

// Wrapper: useSearchParams (di OrdersContent) wajib dibungkus <Suspense> agar build Next.js tidak error.
export default function OrdersPage() {
  return (
    <Suspense fallback={<OmsHeader title="Pesanan" />}>
      <OrdersContent />
    </Suspense>
  )
}

function OrdersContent() {
  const router = useRouter()
  const searchParams = useSearchParams()

  // === State ===
  const [orders, setOrders] = useState<Order[]>([])
  const [couriers, setCouriers] = useState<string[]>([])
  // Gudang aktif untuk dropdown filter (dari endpoint list, bukan /api/warehouses/list — supaya
  // halaman ini tetap satu request).
  const [warehouses, setWarehouses] = useState<{ id: string; nama: string }[]>([])
  // Kolom Gudang hanya berguna bila ada lebih dari satu gudang aktif. Dengan satu gudang isinya
  // selalu sama dan hanya mendorong kolom Aksi keluar layar (keputusan pemilik 10 Nov 2026). Muncul
  // lagi otomatis begitu gudang kedua diaktifkan — jangan diganti penghapusan permanen.
  const showWarehouseColumn = warehouses.length > 1
  // +1 untuk kolom kotak centang di paling kiri.
  const columnCount = showWarehouseColumn ? 11 : 10
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  // Pesanan yang dicentang untuk aksi massal (nomor invoice). Bertahan saat pindah halaman tabel,
  // dikosongkan saat filter berubah — pilihan yang tak lagi terlihat di daftar tak boleh ikut diproses.
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [bulkCancelOpen, setBulkCancelOpen] = useState(false)
  const [toast, setToast] = useState('')
  // Waktu sinkronisasi terakhir dengan kurir. null = belum pernah (atau gagal terus).
  const [syncedAt, setSyncedAt] = useState<Date | null>(null)

  // === Filter State (baca dari URL searchParams) ===
  const activeTab = (searchParams.get('status') as (typeof TABS)[number]) || 'Semua'
  const dari = searchParams.get('dari') || ''
  const sampai = searchParams.get('sampai') || ''
  const kurir = searchParams.get('kurir') || ''
  // Gudang = MULTI-SELECT. Di URL disimpan sebagai daftar berkoma (`gudang=id1,id2`), pola sama
  // dengan `?category=a,b` di katalog. Array kosong = "Semua gudang" (tanpa filter).
  const gudang = searchParams.get('gudang') || ''
  const gudangList = gudang ? gudang.split(',').filter(Boolean) : []
  const pembayaran = (searchParams.get('pembayaran') as OrderPaymentStatus | null) || null
  const sortBy = (searchParams.get('sortBy') as 'total' | 'tanggal' | null) || null
  const order = (searchParams.get('order') as 'asc' | 'desc' | null) || null
  // Pesanan bermasalah — tujuan tautan dari kotak "Perlu tindakan" di dashboard & notifikasi.
  // Nilai asing diabaikan di sini juga (bukan hanya di server) supaya chip-nya tak menampilkan
  // label kosong untuk URL yang usang.
  const rawMasalah = searchParams.get('masalah')
  const masalah = isOrderIssueKind(rawMasalah) ? rawMasalah : null
  // Paket tanpa jadwal jemput tercatat — tujuan tombol kuning di kartu penjemputan.
  const tanpaJadwal = searchParams.get('jadwal') === 'belum'

  // Auto-sembunyikan toast
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 3000)
    return () => clearTimeout(t)
  }, [toast])

  // Invoice yang penghapusan penjemputannya sedang dicoba ulang (tombol di kolom No. Resi).
  const [mengulangHapus, setMengulangHapus] = useState('')

  // Mencoba menghapus lagi penjemputan pesanan ber-CANCEL_FAILED (MGT-66).
  //
  // Sampai 22 Sep 2026 satu-satunya jalan keluar dari keadaan ini adalah menjalankan curl DELETE
  // dari terminal — jadi pesanan yang penjemputannya masih hidup bergantung pada seseorang yang
  // ingat membaca kolom galat, lalu tahu perintahnya. Endpointnya sudah ada sejak lama; yang belum
  // ada hanyalah tombolnya, dan pencatatan hasilnya ke database.
  async function cobaHapusLagi(target: Order) {
    if (mengulangHapus) return
    setMengulangHapus(target.orderId)
    try {
      const res = await fetch('/api/oms/shipments/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: target.orderId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        hasil?: { ok?: boolean; reason?: string; detail?: string; attempts?: number }
      }

      if (res.ok && data.hasil?.ok) {
        // Baris diperbarui di tempat, tanpa memuat ulang seluruh tabel: filter, halaman, dan posisi
        // gulir admin tetap seperti semula.
        setOrders((prev) =>
          prev.map((o) =>
            o.orderId === target.orderId
              ? { ...o, shipmentStatus: 'CANCELLED', shipmentError: undefined }
              : o,
          ),
        )
        setToast(`Penjemputan ${target.orderId} berhasil dihapus di Mengantar.`)
        return
      }

      const alasan = data.hasil?.reason ?? data.error ?? 'tidak diketahui'
      setToast(
        `Penghapusan ${target.orderId} masih gagal (${alasan}). Hapus manual di dashboard Mengantar, lalu tekan "Sudah dihapus manual".`,
      )
    } catch {
      setToast('Gagal menghubungi server. Coba lagi.')
    } finally {
      setMengulangHapus('')
    }
  }

  // Menandai bahwa admin sudah menghapus pengirimannya sendiri di dashboard Mengantar.
  //
  // KENAPA ini tak bisa disimpulkan sistem: Mengantar menjawab "Orders already deleted" untuk
  // pengiriman yang sudah terhapus MAUPUN untuk `_id` yang tak pernah ada (terukur 9 Sep 2026), jadi
  // jawabannya tak membuktikan apa pun. Tanpa tombol ini, penghapusan manual — jalan terakhir yang
  // disarankan sistem sendiri — tak punya cara membersihkan tandanya, dan baris yang sudah beres
  // terus menampilkan alarm. Alarm palsu yang dibiarkan membuat alarm berikutnya ikut diabaikan.
  // Invoice yang stok tertundanya sedang dicoba kembalikan (tombol di kolom Status).
  const [mengulangStok, setMengulangStok] = useState('')

  // Mencoba lagi mengembalikan stok pesanan batal yang sebagian stoknya gagal kembali (audit U4).
  // Cron pagi juga mencobanya; tombol ini untuk admin yang tak mau menunggu sampai besok.
  async function cobaKembalikanStok(target: Order) {
    if (mengulangStok) return
    setMengulangStok(target.orderId)
    try {
      const res = await fetch('/api/oms/stock-restore/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: target.orderId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        outcome?: 'NONE' | 'IN_PROGRESS' | 'RESTORED' | 'STILL_FAILING'
        remainingUnits?: number
      }
      if (!res.ok) {
        setToast(data.error ?? 'Gagal mencoba mengembalikan stok.')
        return
      }
      if (data.outcome === 'RESTORED' || data.outcome === 'NONE') {
        setOrders((prev) =>
          prev.map((o) => (o.orderId === target.orderId ? { ...o, stockRestorePendingUnits: undefined } : o)),
        )
        setToast(
          data.outcome === 'RESTORED'
            ? `Stok ${target.orderId} berhasil dikembalikan ke gudang.`
            : `Stok ${target.orderId} sudah tidak tertunda.`,
        )
        return
      }
      if (data.outcome === 'IN_PROGRESS') {
        setToast('Stok pesanan ini sedang dicoba dikembalikan oleh proses lain. Muat ulang sebentar lagi.')
        return
      }
      setOrders((prev) =>
        prev.map((o) =>
          o.orderId === target.orderId ? { ...o, stockRestorePendingUnits: data.remainingUnits } : o,
        ),
      )
      setToast(`Masih gagal: ${data.remainingUnits ?? '?'} unit belum kembali. Cek Kelola Stok sebelum menambah manual.`)
    } catch {
      setToast('Gagal menghubungi server. Coba lagi.')
    } finally {
      setMengulangStok('')
    }
  }

  async function tandaiSudahDihapus(target: Order) {
    if (mengulangHapus) return
    const yakin = window.confirm(
      `Tandai penjemputan ${target.orderId} sudah dihapus?\n\n` +
        'Tekan OK hanya kalau Anda SUDAH memastikan pengirimannya hilang di dashboard Mengantar. ' +
        'Sistem tidak memeriksanya — yang dicatat adalah pernyataan Anda.',
    )
    if (!yakin) return

    setMengulangHapus(target.orderId)
    try {
      const res = await fetch('/api/oms/shipments/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: target.orderId, tandaiManual: true }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }

      if (!res.ok) {
        setToast(data.error ?? 'Gagal menandai penjemputan.')
        return
      }

      setOrders((prev) =>
        prev.map((o) =>
          o.orderId === target.orderId ? { ...o, shipmentStatus: 'CANCELLED' } : o,
        ),
      )
      setToast(`Penjemputan ${target.orderId} ditandai sudah dihapus manual.`)
    } catch {
      setToast('Gagal menghubungi server. Coba lagi.')
    } finally {
      setMengulangHapus('')
    }
  }

  // Invoice yang sedang dibooking ulang (tombol di kolom No. Resi).
  const [membookingUlang, setMembookingUlang] = useState('')

  // Membooking ulang kurir untuk pesanan Lunas yang booking-nya gagal atau tak pernah berjalan.
  //
  // Sampai 10 Nov 2026 notifikasi "Booking kurir gagal" menyuruh admin booking ulang tanpa ada
  // tombolnya. Konfirmasi wajib: booking yang berhasil memotong saldo Mengantar.
  async function bookingUlang(target: Order) {
    if (membookingUlang) return
    const yakin = window.confirm(
      `Booking ulang kurir untuk ${target.orderId}?\n\n` +
        'Bila berhasil, saldo Mengantar terpotong dan resi terbit. ' +
        'Kalau kurir sebelumnya menolak rute, booking ulang akan gagal lagi — booking kurir lain di dashboard Mengantar.',
    )
    if (!yakin) return

    setMembookingUlang(target.orderId)
    try {
      const res = await fetch('/api/oms/shipments/rebook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: target.orderId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        outcome?:
          | { status: 'BOOKED'; trackingNumber: string; service: string }
          | { status: 'DEFERRED'; pickupDate: string }
          | { status: 'FAILED'; reason: string; detail: string }
          | { status: 'ALREADY_BOOKED' | 'IN_PROGRESS' | 'BOOKED_BUT_NOT_SAVED'; trackingNumber?: string }
      }

      if (!res.ok || !data.outcome) {
        setToast(data.error ?? 'Booking ulang gagal diproses.')
        return
      }

      const o = data.outcome
      if (o.status === 'BOOKED') {
        setOrders((prev) =>
          prev.map((x) =>
            x.orderId === target.orderId
              ? { ...x, trackingNumber: o.trackingNumber, shipmentStatus: 'BOOKED', shipmentError: undefined }
              : x,
          ),
        )
        setToast(`Resi ${o.trackingNumber} terbit untuk ${target.orderId}.`)
      } else if (o.status === 'DEFERRED') {
        setOrders((prev) =>
          prev.map((x) =>
            x.orderId === target.orderId ? { ...x, shipmentStatus: 'DEFERRED', pickupDate: o.pickupDate } : x,
          ),
        )
        setToast(`Jemput ${formatPickupDay(o.pickupDate)} di luar jendela Mengantar — dibooking otomatis nanti.`)
      } else if (o.status === 'FAILED') {
        setOrders((prev) =>
          prev.map((x) =>
            x.orderId === target.orderId
              ? { ...x, shipmentStatus: 'FAILED', shipmentError: `${o.reason}: ${o.detail}` }
              : x,
          ),
        )
        setToast(`Booking ${target.orderId} masih gagal (${o.reason}). Booking di dashboard Mengantar, lalu catat resinya manual.`)
      } else if (o.status === 'BOOKED_BUT_NOT_SAVED') {
        setToast(`Resi ${o.trackingNumber} terbit tapi GAGAL disimpan. Catat resinya manual.`)
      } else {
        setToast(`${target.orderId} sedang/sudah dibooking. Muat ulang halaman.`)
      }
    } catch {
      setToast('Gagal menghubungi server. Coba lagi.')
    } finally {
      setMembookingUlang('')
    }
  }

  // "Cek resi di Mengantar" — pesanan tertahan karena saldo Mengantar kurang (MGT-91). Hanya
  // MEMBACA pesanan di Mengantar (GET, gratis), jadi tanpa konfirmasi biaya seperti Booking ulang.
  const [mengecekResi, setMengecekResi] = useState('')
  async function cekResiMengantar(target: Order) {
    if (mengecekResi) return
    setMengecekResi(target.orderId)
    try {
      const res = await fetch('/api/oms/shipments/check-awb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: target.orderId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        found?: boolean
        message?: string
        trackingNumber?: string
        courier?: string
        service?: string
      }
      if (!res.ok) {
        setToast(data.error ?? 'Cek resi gagal diproses.')
        return
      }
      if (!data.found || !data.trackingNumber) {
        setToast(data.message ?? 'Resi belum terbit di Mengantar.')
        return
      }
      catatResiDiBaris(target, data.trackingNumber, data.courier, data.service)
    } catch {
      setToast('Gagal menghubungi server. Coba lagi.')
    } finally {
      setMengecekResi('')
    }
  }

  // Baris pesanan diperbarui di tempat setelah resi tercatat (Cek resi / Bayar & terbitkan resi).
  function catatResiDiBaris(target: Order, resi: string, courier?: string, service?: string) {
    setOrders((prev) =>
      prev.map((x) =>
        x.orderId === target.orderId
          ? {
              ...x,
              trackingNumber: resi,
              shipmentStatus: 'BOOKED',
              shipmentError: undefined,
              logistics: { courier: courier ?? x.logistics?.courier ?? '', service: service ?? x.logistics?.service ?? '' },
            }
          : x,
      ),
    )
    setToast(`Resi ${resi} tercatat untuk ${target.orderId}.`)
  }

  // "Bayar & terbitkan resi" — membayar pesanan Belum Dibayar yang SUDAH ada di Mengantar (saldo
  // kurang saat booking, MGT-91) tanpa membuka dashboard Mengantar. Konfirmasi wajib: memotong saldo.
  const [membayarMengantar, setMembayarMengantar] = useState('')
  async function bayarTerbitkanResi(target: Order) {
    if (membayarMengantar) return
    const yakin = window.confirm(
      `Bayar pengiriman ${target.orderId} di Mengantar?\n\n` +
        'Saldo Mengantar dipotong sebesar ongkir pesanan ini, lalu resi terbit. ' +
        'Pastikan saldo sudah diisi. Tidak membuat pesanan baru dan tidak akan ditagih dua kali.',
    )
    if (!yakin) return
    setMembayarMengantar(target.orderId)
    try {
      const res = await fetch('/api/oms/shipments/pay-unpaid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice: target.orderId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        trackingNumber?: string
        courier?: string
        service?: string
      }
      if (!res.ok || !data.trackingNumber) {
        setToast(data.error ?? 'Pembayaran ke Mengantar gagal diproses.')
        return
      }
      catatResiDiBaris(target, data.trackingNumber, data.courier, data.service)
    } catch {
      setToast('Gagal menghubungi server. Coba lagi.')
    } finally {
      setMembayarMengantar('')
    }
  }

  // Pesanan yang sedang dibuka di form "Catat resi manual".
  const [manualOrder, setManualOrder] = useState<Order | null>(null)

  // Resi manual tersimpan → perbarui baris di tempat (status tetap Diproses), tutup form + toast.
  function handleManualSaved(input: ManualShipmentInput) {
    const target = manualOrder
    if (!target) return
    setOrders((prev) =>
      prev.map((o) =>
        o.orderId === target.orderId
          ? {
              ...o,
              trackingNumber: input.trackingNumber,
              shipmentStatus: 'BOOKED',
              shipmentError: undefined,
              pickupDate: input.pickupDate,
              logistics: { courier: input.courier, service: input.service },
            }
          : o,
      ),
    )
    setManualOrder(null)
    setToast(`Resi ${input.trackingNumber} dicatat untuk ${target.orderId}.`)
  }

  // Ganti data order di tabel (in-place) setelah update sukses, lalu tutup modal + toast
  function handleUpdated(updated: Order) {
    setOrders((prev) => prev.map((o) => (o.orderId === updated.orderId ? updated : o)))
    setSelectedOrder(null)
    setToast(`Status pesanan ${updated.orderId} diperbarui menjadi "${updated.status}".`)
  }

  // Ambil pesanan dengan filter dari URL params
  useEffect(() => {
    let active = true
    setLoading(true)

    // Build query string dari filter state
    const params = new URLSearchParams()
    if (dari) params.set('dari', dari)
    if (sampai) params.set('sampai', sampai)
    if (kurir) params.set('kurir', kurir)
    if (gudang) params.set('gudang', gudang)
    if (pembayaran) params.set('pembayaran', pembayaran)
    if (sortBy) params.set('sortBy', sortBy)
    if (order) params.set('order', order)
    if (activeTab !== 'Semua') params.set('status', activeTab)
    if (masalah) params.set('masalah', masalah)
    if (tanpaJadwal) params.set('jadwal', 'belum')

    const queryString = params.toString()
    const url = `/api/orders/list${queryString ? '?' + queryString : ''}`

    fetch(url)
      .then((res) => res.json())
      .then((data: { orders?: Order[]; couriers?: string[]; warehouses?: { id: string; nama: string }[] }) => {
        if (active) {
          setOrders(data.orders ?? [])
          setChecked(new Set())
          if (data.couriers) setCouriers(data.couriers)
          if (data.warehouses) setWarehouses(data.warehouses)
        }
      })
      .catch(() => {
        if (active) setOrders([])
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [dari, sampai, kurir, gudang, pembayaran, sortBy, order, activeTab, masalah, tanpaJadwal])

  // Pesanan untuk halaman saat ini (orders sudah di-filter di server)
  const totalPages = Math.max(1, Math.ceil(orders.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages)
  const pageOrders = orders.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  )

  // === Sinkronisasi status dari kurir ===
  //
  // Dipicu otomatis saat baris yang tampil berubah (buka halaman, refresh, ganti halaman/filter) —
  // TANPA tombol manual. Admin butuh data benar saat ia melihat layar, dan menyuruhnya mengklik
  // untuk itu hanya memindahkan pekerjaan ke orangnya.
  //
  // Dependensi effect ini sengaja `pageInvoices` (string nomor invoice), BUKAN `pageOrders`:
  // sinkronisasi mengubah `orders` → `pageOrders` jadi objek baru → effect jalan lagi → tak
  // berujung. Nomor invoice tak berubah saat status naik, jadi rantai itu putus.
  const pageInvoices = pageOrders.map((o) => o.orderId).join(',')

  useEffect(() => {
    if (!pageInvoices) return
    let active = true
    let lastRefreshMs: number | null = null

    // Bertanya ke API KURIR (lambat, sampai 4 dtk per resi) lalu menaikkan status yang tertinggal.
    // Sejak webhook Mengantar mendorong status langsung ke DB, ini hanya CADANGAN untuk webhook
    // yang hilang — cukup sekali saat baris yang tampil berubah, tidak lagi tiap 90 detik.
    async function sync() {
      try {
        const res = await fetch('/api/orders/sync-tracking', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ invoices: pageInvoices.split(',') }),
        })
        if (!res.ok || !active) return
        const data: { updated?: { orderId: string; status: OrderFulfillmentStatus }[] } =
          await res.json()
        if (!active) return

        setSyncedAt(new Date())
        const changes = data.updated ?? []
        if (changes.length === 0) return

        // Baris di-patch di tempat, bukan memuat ulang seluruh tabel: memuat ulang akan
        // mengembalikan scroll & membuat layar berkedip untuk perubahan beberapa sel saja.
        // Konsekuensi yang disengaja: baris yang naik status bisa jadi tak lagi cocok dengan tab
        // filter aktif dan tetap tampil sampai muat ulang berikutnya — itu lebih jujur daripada
        // membuatnya hilang tepat saat admin sedang melihatnya.
        setOrders((prev) =>
          prev.map((o) => {
            const hit = changes.find((c) => c.orderId === o.orderId)
            return hit ? { ...o, status: hit.status } : o
          }),
        )
      } catch {
        // Gangguan jaringan: biarkan tabel apa adanya. Data DB tetap tampil, cuma tak sesegar
        // mungkin — jauh lebih baik daripada pesan error untuk sesuatu yang tak bisa
        // ditindaklanjuti admin.
      }
    }

    // Membaca status/pembayaran/resi TERKINI dari DB kita (satu query kecil, tanpa panggilan kurir).
    // Inilah yang membuat perubahan dari webhook Mengantar, webhook pembayaran, atau admin lain
    // muncul tanpa admin me-refresh halaman.
    async function refreshStatuses() {
      lastRefreshMs = Date.now()
      try {
        const res = await fetch('/api/oms/orders/statuses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ invoices: pageInvoices.split(',') }),
        })
        if (!res.ok || !active) return
        const data: { orders?: StatusSnapshot[] } = await res.json()
        if (!active) return
        setSyncedAt(new Date())
        // Sama seperti sync(): baris di-patch di tempat, tidak dimuat ulang (lihat komentar di
        // atas) — baris yang kini tak cocok dengan tab filter tetap tampil sampai muat ulang.
        setOrders((prev) => applyStatusSnapshots(prev, data.orders ?? []))
      } catch {
        // Gangguan jaringan: tabel dibiarkan apa adanya, dicoba lagi di putaran berikutnya.
      }
    }

    sync()

    // Penyegaran berkala selama tab terlihat. Dilewati saat tab tersembunyi: tak ada yang melihat.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refreshStatuses()
    }, SYNC_INTERVAL_MS)

    // Kembali ke tab OMS → segarkan saat itu juga, tak perlu menunggu putaran berikutnya.
    function onVisibilityChange() {
      if (document.visibilityState === 'visible' && shouldRefreshOnFocus(lastRefreshMs, Date.now())) {
        refreshStatuses()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [pageInvoices])

  // === Helper: Check if ANY filter is active ===
  function hasActiveFilters() {
    return !!(
      dari ||
      sampai ||
      kurir ||
      gudang ||
      pembayaran ||
      sortBy ||
      masalah ||
      tanpaJadwal ||
      activeTab !== 'Semua'
    )
  }

  // Nama gudang untuk ditampilkan di kolom tabel. warehouseName di-resolve server; kosong berarti
  // pesanan lama (warehouse_id NULL) atau gudangnya sudah dihapus.
  function warehouseLabel(o: Order): string {
    return o.warehouseName ?? WAREHOUSE_UNSET_LABEL
  }

  // === Helper: Reset all filters ===
  function resetFilters() {
    router.push('/oms/dashboard/orders', { scroll: false })
    setPage(1)
  }

  // === Helper: Update URL with new filter values ===
  function updateFilters(newFilters: Record<string, string | null | undefined>) {
    const params = new URLSearchParams(searchParams)

    Object.entries(newFilters).forEach(([key, value]) => {
      if (value === null || value === '') {
        params.delete(key)
      } else if (value !== undefined) {
        params.set(key, value)
      }
    })

    const queryString = params.toString()
    const href = `/oms/dashboard/orders${queryString ? '?' + queryString : ''}`
    router.push(href, { scroll: false })
    setPage(1)
  }

  // === Helper: Select tab (update URL) ===
  function selectTab(tab: (typeof TABS)[number]) {
    updateFilters({ status: tab === 'Semua' ? null : tab })
  }

  // === Helper: Pilih banyak pesanan ===
  const checkedOrders = orders.filter((o) => checked.has(o.orderId))
  const pageAllChecked = pageOrders.length > 0 && pageOrders.every((o) => checked.has(o.orderId))
  const pageSomeChecked = pageOrders.some((o) => checked.has(o.orderId))

  function toggleChecked(invoice: string) {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(invoice)) next.delete(invoice)
      else next.add(invoice)
      return next
    })
  }

  // Centang/lepas semua baris di HALAMAN tabel yang sedang tampil saja — bukan seluruh hasil filter,
  // supaya admin hanya memproses baris yang benar-benar ia lihat.
  function togglePageChecked() {
    setChecked((prev) => {
      const next = new Set(prev)
      for (const o of pageOrders) {
        if (pageAllChecked) next.delete(o.orderId)
        else next.add(o.orderId)
      }
      return next
    })
  }

  // Pesanan yang berhasil dibatalkan massal: ganti barisnya di tabel & lepaskan centangnya.
  function handleBulkCancelled(updated: Order[]) {
    if (updated.length === 0) return
    const byId = new Map(updated.map((o) => [o.orderId, o]))
    setOrders((prev) => prev.map((o) => byId.get(o.orderId) ?? o))
    setChecked((prev) => {
      const next = new Set(prev)
      for (const id of byId.keys()) next.delete(id)
      return next
    })
  }

  // === Helper: Ekspor pesanan ter-filter ke CSV ===
  // Mengekspor `orders` (sudah difilter server-side sesuai filter aktif) sebagai file CSV, SATU
  // BARIS PER PRODUK — kolom & aturannya di lib/order-export.ts (pesanan Dibatalkan tidak ikut,
  // data pembeli tidak ikut untuk peran apa pun).
  // `list` = pesanan yang diekspor; bawaan seluruh hasil filter, atau hanya yang dicentang.
  function exportCsv(list: Order[] = orders) {
    const rows = orderItemExportRows(list, (iso) => formatDateTime(iso, iso), warehouseLabel)
    if (rows.length === 0) {
      // Pesanan Dibatalkan tak ikut laporan, jadi tab "Dibatalkan" atau filter yang hanya berisi
      // pesanan batal menghasilkan 0 baris. Dulu tombol utama berhenti diam-diam di sini dan admin
      // mengira tombolnya rusak — kini selalu diberi tahu.
      setToast(
        list !== orders
          ? 'Pesanan terpilih semuanya Dibatalkan — tidak ada yang diekspor.'
          : 'Tidak ada pesanan yang bisa diekspor. Pesanan Dibatalkan tidak ikut laporan.',
      )
      return
    }

    // Bungkus nilai dengan tanda kutip + escape kutip ganda (aman untuk koma/newline)
    const esc = (val: string | number): string => `"${String(val).replace(/"/g, '""')}"`
    const lines = [ORDER_ITEM_EXPORT_HEADERS, ...rows].map((r) => r.map(esc).join(','))

    // BOM (﻿) agar Excel membaca UTF-8 dengan benar (karakter Indonesia)
    const csv = '﻿' + lines.join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)

    // Nama file selalu bertanggal: rentang filter, atau tanggal ekspor (lib/order-export.ts)
    const link = document.createElement('a')
    link.href = url
    link.download = orderExportFileName(dari, sampai)
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <OmsHeader title="Pesanan" />

      <main className="p-6 md:p-8">
        {/* === Header Section === */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-2xl font-bold text-gray-900">Manajemen Pesanan</h2>
            <p className="mt-1 text-sm text-gray-500">
              Kelola seluruh alur pesanan masuk dari berbagai channel penjualan.
            </p>
            {/* Penanda kesegaran data — menggantikan tombol "perbarui": admin cukup tahu data ini
                sesegar apa, tak perlu disuruh mengkliknya. */}
            {syncedAt && (
              <p className="mt-1 text-xs text-gray-400">
                Status diperbarui {formatClock(syncedAt)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => exportCsv()}
            disabled={loading || orders.length === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            Ekspor Laporan
          </button>
        </div>

        {/* === Jadwal penjemputan kurir (hari ini / Minggu / libur) ===
            Informasi rutin ditaruh di kartu, bukan di lonceng — lonceng hanya untuk penyimpangan
            (keputusan pemilik 2026-10-09). */}
        <PickupScheduleCard />

        {/* === Filter Section === */}
        <div className="mt-6 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Rentang tanggal — SATU kalender, bukan lagi dua kolom terpisah.
                Pintasan (Hari ini / 7 hari / 30 hari / Bulan ini) kini hidup di dalam kalender,
                jadi deretan chip yang dulu menempel di bawah kolom "Tanggal Dari" tak perlu lagi. */}
            <DateRangePicker
              label="Rentang Tanggal"
              from={dari}
              to={sampai}
              onApply={(f, t) => updateFilters({ dari: f || null, sampai: t || null })}
            />

            {/* Filter Kurir */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Kurir
              </label>
              <select
                value={kurir}
                onChange={(e) => updateFilters({ kurir: e.target.value || null })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
              >
                <option value="">Semua Kurir</option>
                {couriers.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {/* Filter Pembayaran */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Status Pembayaran
              </label>
              <select
                value={pembayaran || ''}
                onChange={(e) => updateFilters({ pembayaran: e.target.value || null })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900"
              >
                <option value="">Semua Status</option>
                <option value="Menunggu">Menunggu</option>
                <option value="Lunas">Lunas</option>
                <option value="Gagal">Gagal</option>
              </select>
            </div>

            {/* Filter Gudang — MULTI-SELECT, bisa dikombinasikan dengan filter lain
                (semua disaring di server). Bukan <select> native: elemen itu tak bisa memuat
                checkbox dan highlight opsinya digambar OS (biru), tak bisa diwarnai lewat CSS. */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">Gudang</label>
              <WarehouseMultiFilter
                warehouses={warehouses}
                value={gudangList}
                onChange={(next) => updateFilters({ gudang: next.length > 0 ? next.join(',') : null })}
                noneValue={WAREHOUSE_NONE}
                noneLabel={WAREHOUSE_UNSET_LABEL}
              />
            </div>
          </div>

          {/* Sorting & Reset */}
          <div className="mt-4 flex items-center gap-3 pt-4 border-t border-gray-100">
            <label className="text-sm font-semibold text-gray-700">Urutkan:</label>
            <select
              value={sortBy || 'tanggal'}
              onChange={(e) => updateFilters({ sortBy: e.target.value })}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-900"
            >
              <option value="tanggal">Tanggal</option>
              <option value="total">Total Pesanan</option>
            </select>

            <button
              type="button"
              onClick={() => updateFilters({ order: order === 'asc' ? 'desc' : 'asc' })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 transition"
              title={order === 'asc' ? 'Ascending' : 'Descending'}
            >
              {order === 'asc' ? '↑' : '↓'}
              <span className="text-xs">{order === 'asc' ? 'Naik' : 'Turun'}</span>
            </button>

            {/* Reset Button - hanya tampil jika ada filter aktif */}
            {hasActiveFilters() && (
              <button
                type="button"
                onClick={resetFilters}
                className="ml-auto rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-100 transition"
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>

        {/* === Chip filter "pesanan bermasalah" ===
            Filter ini tidak punya kontrol di panel filter di atas — ia hanya bisa datang dari
            tautan (dashboard/notifikasi). Tanpa chip, admin yang mendarat di sini melihat daftar
            pendek tanpa tahu kenapa, dan mengira pesanan lainnya hilang. */}
        {masalah && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-900">
            <AlertTriangle className="h-4 w-4 flex-none text-orange-600" aria-hidden />
            <span>
              Hanya menampilkan: <span className="font-semibold">{ORDER_ISSUE_META[masalah].label}</span>
              <span className="text-orange-800/80"> — {ORDER_ISSUE_META[masalah].tindakan}</span>
            </span>
            <button
              type="button"
              onClick={() => updateFilters({ masalah: null })}
              className="ml-auto rounded-full border border-orange-300 px-2.5 py-0.5 text-xs font-semibold text-orange-800 transition hover:bg-orange-100"
            >
              Tampilkan semua
            </button>
          </div>
        )}

        {/* === Chip filter "tanpa jadwal tercatat" — dari tombol kuning kartu penjemputan === */}
        {tanpaJadwal && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-[#F2DD8C] bg-[#FFF3C4] px-3 py-2 text-sm text-[#7A5A00]">
            <CalendarClock className="h-4 w-4 flex-none" aria-hidden />
            <span>
              Hanya menampilkan: <span className="font-semibold">Paket tanpa jadwal jemput tercatat</span>
              <span className="opacity-80">
                {' '}
                — sudah dibooking ke Mengantar sebelum jadwal dicatat per pesanan; cek jadwalnya di dashboard Mengantar.
              </span>
            </span>
            <button
              type="button"
              onClick={() => updateFilters({ jadwal: null })}
              className="ml-auto rounded-full border border-[#E5C766] px-2.5 py-0.5 text-xs font-semibold transition hover:bg-[#FBE7A1]"
            >
              Tampilkan semua
            </button>
          </div>
        )}

        {/* === Tabs Status === */}
        <div className="mt-6 flex gap-6 overflow-x-auto border-b border-gray-200">
          {TABS.map((tab) => {
            const active = tab === activeTab
            return (
              <button
                key={tab}
                type="button"
                onClick={() => selectTab(tab)}
                className={`whitespace-nowrap border-b-2 pb-3 text-sm font-medium transition-colors ${
                  active
                    ? 'border-emerald-600 text-emerald-700'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                }`}
              >
                {tab}
              </button>
            )
          })}
        </div>

        {/* === Tabel Pesanan === */}
        <div className="mt-6 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          {/* Bilah aksi massal — muncul hanya saat ada pesanan yang dicentang */}
          {checked.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-emerald-100 bg-emerald-50 px-5 py-3 text-sm">
              <span className="font-semibold text-emerald-800">{checkedOrders.length} pesanan dipilih</span>
              <button
                type="button"
                onClick={() => exportCsv(checkedOrders)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
              >
                <Download className="h-3.5 w-3.5" />
                Ekspor terpilih
              </button>
              <button
                type="button"
                onClick={() => setBulkCancelOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
              >
                <XCircle className="h-3.5 w-3.5" />
                Batalkan yang belum dibayar
              </button>
              <button
                type="button"
                onClick={() => setChecked(new Set())}
                className="ml-auto text-xs font-semibold text-gray-500 hover:text-gray-800"
              >
                Hapus pilihan
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-emerald-50/60 text-xs font-semibold uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="w-8 py-3 pl-4 pr-0">
                    <input
                      type="checkbox"
                      aria-label="Pilih semua pesanan di halaman ini"
                      checked={pageAllChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = pageSomeChecked && !pageAllChecked
                      }}
                      onChange={togglePageChecked}
                      disabled={loading || pageOrders.length === 0}
                      className="h-4 w-4 cursor-pointer rounded border-gray-300 accent-emerald-700"
                    />
                  </th>
                  <th className="px-3 py-3">No. Pesanan</th>
                  <th className="px-3 py-3">Customer</th>
                  <th className="px-3 py-3">Total</th>
                  <th className="px-3 py-3">Logistik</th>
                  <th className="px-3 py-3">No. Resi</th>
                  <th className="px-3 py-3">Pembayaran</th>
                  <th className="px-3 py-3">Status</th>
                  {/* Ditaruh setelah Status agar status pesanan & gudang pemenuhnya terbaca sekali scan */}
                  {showWarehouseColumn && <th className="px-3 py-3">Gudang</th>}
                  <th className="px-3 py-3">Tanggal</th>
                  <th className="px-3 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {/* Loading / kosong */}
                {loading ? (
                  <tr>
                    <td colSpan={columnCount} className="px-3 py-12 text-center text-sm text-gray-400">
                      Memuat pesanan…
                    </td>
                  </tr>
                ) : pageOrders.length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className="px-3 py-16 text-center">
                      <Inbox className="mx-auto h-8 w-8 text-gray-300" />
                      <p className="mt-2 text-sm font-medium text-gray-500">
                        Belum ada pesanan
                      </p>
                      <p className="text-xs text-gray-400">
                        Pesanan dari checkout ecommerce akan muncul di sini.
                      </p>
                    </td>
                  </tr>
                ) : (
                  pageOrders.map((order) => (
                    <tr
                      key={order.orderId}
                      className={checked.has(order.orderId) ? 'bg-emerald-50/50' : 'hover:bg-gray-50/70'}
                    >
                      {/* Kotak centang aksi massal */}
                      <td className="w-8 py-3 pl-4 pr-0">
                        <input
                          type="checkbox"
                          aria-label={`Pilih pesanan ${order.orderId}`}
                          checked={checked.has(order.orderId)}
                          onChange={() => toggleChecked(order.orderId)}
                          className="h-4 w-4 cursor-pointer rounded border-gray-300 accent-emerald-700"
                        />
                      </td>
                      {/* No. Pesanan */}
                      <td className="px-3 py-3 font-semibold text-emerald-700">
                        {formatInvoice(order.orderId)}
                      </td>
                      {/* Customer + telepon */}
                      <td className="px-3 py-3">
                        <p className="font-semibold text-gray-900">{order.customerName}</p>
                        {order.customerPhone && (
                          <p className="text-xs text-gray-400">{order.customerPhone}</p>
                        )}
                      </td>
                      {/* Total */}
                      <td className="px-3 py-3 font-semibold text-gray-900">
                        {formatRupiah(order.totalAmount)}
                      </td>
                      {/* Logistik */}
                      <td className="px-3 py-3">
                        {order.logistics ? (
                          <>
                            <p className="font-medium text-gray-700">
                              {order.logistics.courier}
                            </p>
                            <p className="text-xs text-gray-400">
                              {order.logistics.service}
                            </p>
                          </>
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                      {/* No. Resi — plus penanda bila booking kurir GAGAL.
                          Pembayaran sudah masuk pada titik itu, jadi baris seperti ini WAJIB
                          terlihat: tanpa penanda, resi kosong tak bisa dibedakan dari pesanan
                          yang memang belum waktunya dibooking. */}
                      <td className="px-3 py-3 font-mono text-xs text-gray-500">
                        {order.trackingNumber ? (
                          // Tautan ke halaman lacak INTERNAL, bukan ke situs J&T (menutup API-MGT-034).
                          //
                          // Tiga alasan memilih halaman sendiri:
                          //   1. Admin melihat PERSIS yang dilihat pembeli, jadi ia bisa menjawab
                          //      pertanyaan tanpa menebak apa yang tampil di layar penanya.
                          //   2. Tak bergantung pada URL pelacakan pihak ketiga yang bisa berubah
                          //      sewaktu-waktu tanpa pemberitahuan.
                          //   3. Sejak 2026-09-07 halaman itu membaca `status` paket terkini dari
                          //      Mengantar (bukan cuma riwayat scan), jadi tautannya langsung
                          //      berguna tanpa integrasi tambahan apa pun.
                          //
                          // Kuncinya nomor invoice, BUKAN nomor resi: /track mencari pesanan lewat
                          // `?order=`, lalu resinya diambil dari baris pesanan itu.
                          <a
                            href={`/track?order=${encodeURIComponent(order.orderId)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Lacak paket ${order.trackingNumber}`}
                            className="text-brand-primary underline decoration-dotted underline-offset-2 transition hover:decoration-solid"
                          >
                            {order.trackingNumber}
                          </a>
                        ) : order.shipmentStatus === 'FAILED' && isUnpaidBalanceError(order.shipmentError) ? (
                          // Saldo Mengantar kurang (MGT-91): penyebabnya disebut langsung, bukan
                          // "Booking gagal" yang membuat admin menebak server atau saldo.
                          <span
                            title={UNPAID_BALANCE_STEPS}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-1 font-sans text-[11px] font-semibold text-amber-800"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            Saldo Mengantar kurang
                          </span>
                        ) : order.shipmentStatus === 'FAILED' ? (
                          <span
                            title={order.shipmentError ?? 'Booking kurir gagal'}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-50 px-2 py-1 font-sans text-[11px] font-semibold text-red-700"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            Booking gagal
                          </span>
                        ) : order.shipmentStatus === 'DEFERRED' ? (
                          // Ditunda karena tanggal jemputnya di luar jendela H+2 Mengantar (libur
                          // panjang). Bukan masalah: cron mengantar-pickup membookingnya sendiri.
                          <span
                            title="Mengantar hanya menerima penjemputan sampai lusa. Resi terbit otomatis saat tanggalnya masuk jendela (cron 06.00 WIB)."
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-sky-50 px-2 py-1 font-sans text-[11px] font-semibold text-sky-800"
                          >
                            <CalendarClock className="h-3 w-3" />
                            Dibooking otomatis{order.pickupDate ? ` · jemput ${formatPickupDay(order.pickupDate)}` : ''}
                          </span>
                        ) : (
                          '—'
                        )}

                        {/* Booking ulang: pesanan Lunas yang booking-nya gagal (FAILED) atau tak
                            pernah berjalan. Aturannya sama dengan server (lib/shipment-actions.ts). */}
                        {(canRebook(order) ||
                          canCheckMengantarAwb(order) ||
                          (order.shipmentStatus && canRecordManualShipment(order))) && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            {/* Saldo kurang: pengganti Booking ulang (yang diblokir untuk kasus ini).
                                Jalur utama = bayar dari OMS; Cek resi = cadangan bila dibayar di
                                dashboard Mengantar atau batch-nya tak tersimpan. */}
                            {canPayUnpaid(order) && (
                              <button
                                type="button"
                                onClick={() => bayarTerbitkanResi(order)}
                                disabled={Boolean(membayarMengantar)}
                                title={UNPAID_BALANCE_STEPS}
                                className="whitespace-nowrap rounded-full bg-amber-500 px-2 py-1 font-sans text-[11px] font-semibold text-white transition hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {membayarMengantar === order.orderId ? 'Membayar…' : 'Bayar & terbitkan resi'}
                              </button>
                            )}
                            {canCheckMengantarAwb(order) && (
                              <button
                                type="button"
                                onClick={() => cekResiMengantar(order)}
                                disabled={Boolean(mengecekResi)}
                                title="Membaca pesanan di Mengantar (gratis). Pakai bila pesanan sudah dibayar di dashboard Mengantar."
                                className={canPayUnpaid(order)
                                  ? 'whitespace-nowrap rounded-full px-2 py-1 font-sans text-[11px] font-medium text-gray-500 underline decoration-dotted underline-offset-2 transition hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-50'
                                  : 'whitespace-nowrap rounded-full border border-amber-400 px-2 py-1 font-sans text-[11px] font-semibold text-amber-800 transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-50'}
                              >
                                {mengecekResi === order.orderId ? 'Mengecek…' : 'Cek resi di Mengantar'}
                              </button>
                            )}
                            {canRebook(order) && (
                              <button
                                type="button"
                                onClick={() => bookingUlang(order)}
                                disabled={Boolean(membookingUlang)}
                                className="whitespace-nowrap rounded-full border border-red-300 px-2 py-1 font-sans text-[11px] font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {membookingUlang === order.orderId ? 'Membooking…' : 'Booking ulang'}
                              </button>
                            )}
                            {/* Jalan keluar bila sistem tak bisa membooking (kurir menolak rute,
                                saldo kurang, Mengantar bermasalah). Lebih pucat: booking lewat
                                sistem selalu dicoba lebih dulu. Untuk pesanan yang belum pernah
                                dibooking sama sekali (shipmentStatus kosong) sengaja tak
                                ditampilkan — pada detik-detik pertama setelah bayar, webhook
                                mungkin sedang membookingnya. */}
                            {order.shipmentStatus && canRecordManualShipment(order) && (
                              <button
                                type="button"
                                onClick={() => setManualOrder(order)}
                                className="whitespace-nowrap rounded-full px-2 py-1 font-sans text-[11px] font-medium text-gray-500 underline decoration-dotted underline-offset-2 transition hover:text-gray-700"
                              >
                                Catat resi manual
                              </button>
                            )}
                          </div>
                        )}

                        {/* Penjemputan yang GAGAL DIHAPUS saat pesanan dibatalkan (MGT-66).
                            Ditampilkan TERPISAH dari cabang di atas, bukan sebagai gantinya:
                            pesanan seperti ini justru PUNYA nomor resi, jadi di cabang itu ia
                            tampil sebagai baris yang tampak normal — dan satu-satunya jejak
                            masalahnya hanya ada di kolom database yang tak pernah dibuka.
                            Akibatnya nyata: kurir tetap datang menjemput paket yang stoknya sudah
                            dikembalikan, dan saldo Mengantar tetap terpotong. */}
                        {order.shipmentStatus === 'CANCEL_FAILED' && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span
                              title={order.shipmentError ?? 'Penghapusan penjemputan gagal'}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-1 font-sans text-[11px] font-semibold text-amber-800"
                            >
                              <AlertTriangle className="h-3 w-3" />
                              Penjemputan belum dihapus
                            </span>
                            <button
                              type="button"
                              onClick={() => cobaHapusLagi(order)}
                              disabled={Boolean(mengulangHapus)}
                              className="whitespace-nowrap rounded-full border border-amber-300 px-2 py-1 font-sans text-[11px] font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {mengulangHapus === order.orderId ? 'Menghapus…' : 'Coba hapus lagi'}
                            </button>
                            {/* Jalan keluar terakhir. Sengaja lebih pucat daripada tombol di
                                sebelahnya: mencoba lewat sistem selalu lebih dulu, karena hanya
                                jalur itu yang benar-benar menghapus di Mengantar. */}
                            <button
                              type="button"
                              onClick={() => tandaiSudahDihapus(order)}
                              disabled={Boolean(mengulangHapus)}
                              title="Pakai hanya kalau Anda sudah menghapusnya sendiri di dashboard Mengantar"
                              className="whitespace-nowrap rounded-full px-2 py-1 font-sans text-[11px] font-medium text-gray-500 underline decoration-dotted underline-offset-2 transition hover:text-gray-700 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Sudah dihapus manual
                            </button>
                          </div>
                        )}
                      </td>
                      {/* Pembayaran — status DAN metodenya.
                          Metodenya ikut ditampilkan karena itulah yang menentukan bagaimana uang
                          bisa dikembalikan saat pesanan dibatalkan: transfer bank tak bisa
                          di-refund Xendit dan menuntut transfer manual ke rekening pembeli,
                          sedangkan e-wallet/QRIS/kartu bisa kembali ke sumbernya. Sebelum ini
                          nilainya tersimpan tapi tak pernah terlihat di OMS mana pun.
                          Hanya ditampilkan bila ADA — 'belum tercatat' pada pesanan yang belum
                          dibayar cuma mengulang apa yang sudah dikatakan badge di atasnya. */}
                      <td className="px-3 py-3">
                        <PaymentBadge status={order.paymentStatus} />
                        {order.refundStatus && <RefundTag status={order.refundStatus} />}
                        {paymentMethodLabel(order.paymentMethod) && (
                          <p className="mt-1 text-xs text-gray-500">
                            {paymentMethodLabel(order.paymentMethod)}
                          </p>
                        )}
                      </td>
                      {/* Status alur */}
                      <td className="px-3 py-3">
                        {order.status ? (
                          <StatusBadge status={order.status} />
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                        {/* Paket sudah diterima pembeli, tinggal ditandai Selesai. Label tampilan
                            saja — status DB tetap Dikirim (lib/order-arrival.ts). */}
                        {isArrived(order) && (
                          <span className="mt-1 block w-fit whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 font-sans text-[11px] font-semibold text-emerald-700">
                            {ARRIVED_LABEL}
                          </span>
                        )}
                        {/* Stok pesanan batal yang gagal kembali ke gudang (audit U4). Tanpa tanda
                            ini stoknya hilang diam-diam: tak terjual dan tak tersedia di toko. */}
                        {order.stockRestorePendingUnits ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-1 font-sans text-[11px] font-semibold text-amber-800">
                              <AlertTriangle className="h-3 w-3" />
                              {order.stockRestorePendingUnits} unit stok belum kembali
                            </span>
                            <button
                              type="button"
                              onClick={() => cobaKembalikanStok(order)}
                              disabled={Boolean(mengulangStok)}
                              className="whitespace-nowrap rounded-full border border-amber-300 px-2 py-1 font-sans text-[11px] font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {mengulangStok === order.orderId ? 'Mengembalikan…' : 'Coba kembalikan stok'}
                            </button>
                          </div>
                        ) : null}
                      </td>
                      {/* Gudang pemenuh — pesanan lama (warehouse_id NULL) tampil netral, tak kosong */}
                      {showWarehouseColumn && (
                        <td className="px-3 py-3">
                          {order.warehouseName ? (
                            <span className="text-gray-700">{order.warehouseName}</span>
                          ) : (
                            <span className="text-xs italic text-gray-400">{WAREHOUSE_UNSET_LABEL}</span>
                          )}
                        </td>
                      )}
                      {/* Tanggal */}
                      {/* Boleh turun baris (tanggal / jam) — satu baris panjang ini yang paling
                          banyak memaksa tabel digulir ke samping. */}
                      <td className="min-w-[6.5rem] px-3 py-3 text-xs text-gray-500">
                        {formatDateTime(order.date, order.date)}
                      </td>
                      {/* Aksi: buka modal update status */}
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedOrder(order)}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-semibold text-gray-600 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Detail
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* === Footer: info jumlah + pagination === */}
          <div className="flex flex-col gap-3 border-t border-gray-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-gray-400">
              Menampilkan {pageOrders.length} dari {orders.length} pesanan
            </p>
            <div className="flex items-center gap-1.5">
              <PagerButton
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Halaman sebelumnya"
              >
                <ChevronLeft className="h-4 w-4" />
              </PagerButton>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg text-sm font-semibold transition ${
                    p === currentPage
                      ? 'bg-emerald-700 text-white'
                      : 'border border-gray-200 text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {p}
                </button>
              ))}
              <PagerButton
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Halaman berikutnya"
              >
                <ChevronRight className="h-4 w-4" />
              </PagerButton>
            </div>
          </div>
        </div>
      </main>

      {/* === Modal update status pesanan === */}
      {selectedOrder && (
        <OrderStatusModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          onUpdated={handleUpdated}
        />
      )}

      {/* === Modal batalkan pesanan terpilih === */}
      {bulkCancelOpen && (
        <BulkCancelModal
          orders={checkedOrders}
          onClose={() => setBulkCancelOpen(false)}
          onCancelled={handleBulkCancelled}
        />
      )}

      {/* === Modal catat resi manual === */}
      {manualOrder && (
        <ManualShipmentModal
          order={manualOrder}
          onClose={() => setManualOrder(null)}
          onSaved={handleManualSaved}
        />
      )}

      {/* === Toast sukses === */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2" role="status">
          <p className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white shadow-lg">
            {toast}
          </p>
        </div>
      )}
    </>
  )
}

// === Sub-komponen & Helper ===

function PagerButton({
  children,
  disabled,
  onClick,
  ...rest
}: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 text-gray-500 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
      {...rest}
    >
      {children}
    </button>
  )
}

// Badge pembayaran: Lunas=hijau, Menunggu=kuning, Gagal=merah
function PaymentBadge({ status }: { status: OrderPaymentStatus }) {
  const styles: Record<OrderPaymentStatus, string> = {
    Lunas: 'bg-emerald-50 text-emerald-700',
    Menunggu: 'bg-amber-50 text-amber-600',
    Gagal: 'bg-red-50 text-red-600',
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${styles[status]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {status}
    </span>
  )
}

// Keadaan pengembalian dana di bawah badge pembayaran. Tanpa ini pesanan Dibatalkan yang uangnya
// masih harus dikembalikan dan yang sudah dikembalikan sama-sama hanya berbunyi "Lunas" — badge
// itu menjawab "pernah dibayar?", bukan "uangnya masih di kita?". refundStatus hanya terisi pada
// pesanan lunas yang dibatalkan, jadi pesanan normal tak mendapat label apa pun.
// Yang masih menuntut tindakan ditautkan ke halaman Pengembalian Dana.
const REFUND_TAG: Record<RefundStatus, { label: string; className: string; actionable: boolean }> = {
  PERLU_REFUND: { label: 'Perlu refund', className: 'text-amber-700', actionable: true },
  SEDANG_DIPROSES: { label: 'Refund diproses', className: 'text-amber-700', actionable: true },
  SUDAH_REFUND: { label: 'Sudah refund', className: 'text-gray-600', actionable: false },
  TIDAK_PERLU: { label: 'Tanpa refund', className: 'text-gray-600', actionable: false },
}

function RefundTag({ status }: { status: RefundStatus }) {
  const { label, className, actionable } = REFUND_TAG[status]
  // Teks polos tanpa latar: bentuk oval milik badge status utama, label ini hanya keterangannya.
  // whitespace-nowrap: kolom Pembayaran sempit, tanpa ini penanda tautan turun sendirian ke baris kedua.
  const cls = `mt-1.5 flex w-fit items-center gap-0.5 whitespace-nowrap text-xs font-semibold ${className}`
  return actionable ? (
    <Link href="/oms/dashboard/refund" className={`${cls} hover:underline`}>
      {label}
      <ChevronRight className="h-3 w-3 shrink-0" aria-hidden />
    </Link>
  ) : (
    <span className={cls}>{label}</span>
  )
}

// Badge status alur pesanan dengan warna per tahap
function StatusBadge({ status }: { status: OrderFulfillmentStatus }) {
  const styles: Record<OrderFulfillmentStatus, string> = {
    'Menunggu Pembayaran': 'text-amber-600',
    Diproses: 'text-blue-600',
    Dikirim: 'text-emerald-700',
    Selesai: 'text-gray-600',
    Dibatalkan: 'text-red-600',
  }
  // Tampilkan "Menunggu" agar ringkas, sisanya apa adanya
  const label = status === 'Menunggu Pembayaran' ? 'Menunggu' : status
  return <span className={`text-sm font-semibold ${styles[status]}`}>{label}</span>
}

// Jam:menit saja, mis. "12.07" — untuk penanda "disinkronkan". Tanpa tanggal: sinkronisasi selalu
// terjadi di sesi yang sedang berjalan, jadi tanggalnya tak menambah informasi.
function formatClock(d: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d)
}


// Pastikan invoice diawali '#'
function formatInvoice(id: string): string {
  return id.startsWith('#') ? id : `#${id}`
}

// Tanggal jemput "YYYY-MM-DD" (WIB) → "Sen, 9 Nov". Dibaca sebagai tanggal UTC supaya zona waktu
// peramban tak menggesernya sehari.
function formatPickupDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return date
  return new Intl.DateTimeFormat('id-ID', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d)
}

