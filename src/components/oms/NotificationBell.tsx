'use client'

// src/components/oms/NotificationBell.tsx
// Ikon lonceng + lencana jumlah belum dibaca + panel dropdown 10 notifikasi terbaru, dengan tab
// jenis (Semua / Pesanan / Stok / Ulasan) supaya stok habis tak tenggelam di bawah peringatan
// pesanan (pemilik, 6 Okt 2026).
//
// KENAPA POLLING, BUKAN SUPABASE REALTIME: tabel `orders` & `products` RLS-aktif tanpa policy
// publik, dan browser admin hanya memegang anon key (autentikasi OMS memakai cookie HMAC sendiri,
// bukan Supabase Auth). Langganan postgres_changes karena itu tidak akan menerima satu baris pun.
// Membuatnya jalan menuntut service_role di browser — dilarang mutlak. Polling 60 detik + refetch
// saat tab kembali fokus memberi efek yang sama dengan biaya satu query ringan per menit.

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Bell, Gift, MessageSquare, PackageMinus, PackageX, ShoppingCart } from 'lucide-react'
import NotificationTabs from '@/components/oms/NotificationTabs'
import type { NotificationGroup } from '@/lib/notification-groups'

// Hanya PERINGATAN — pesanan baru yang normal tidak lagi masuk lonceng (pemilik, 23 Sep 2026).
type NotificationType = 'stok_habis' | 'stok_menipis' | 'ulasan_baru' | 'pesanan_bermasalah' | 'stok_hadiah'

type NotificationItem = {
  id: string
  type: NotificationType
  title: string
  message: string
  href: string
  createdAt: string | null
  unread: boolean
}

type NotificationResponse = {
  items?: NotificationItem[]
  total?: number
  counts?: Record<NotificationGroup, number>
  unreadCount?: number
}

// Jeda polling: 2 menit, dan HANYA selama tab terlihat. Lonceng berisi peringatan operasional,
// bukan real-time. Dulu 60 detik tanpa henti, termasuk di tab yang ditinggal di belakang — tiap tab
// OMS yang terbuka sepanjang hari = ±480 panggilan, dan /api/notifications menjadi ±65% Fluid
// Active CPU Vercel proyek ini (Observability 29 Okt 2026). Server juga meng-cache hitungannya 3
// menit (lib/mock-db/notifications.ts), jadi polling lebih rapat tak membuat datanya lebih segar.
const POLL_INTERVAL_MS = 120_000
// Kembali ke tab memicu `visibilitychange` DAN `focus` sekaligus; tanpa jeda minimum ini satu kali
// kembali = dua panggilan, dan bolak-balik antar tab memanggil server tiap kali.
const MIN_REFRESH_GAP_MS = 30_000
const PANEL_LIMIT = 10

// Waktu relatif ringkas dalam Bahasa Indonesia. Sengaja tidak memakai Intl.RelativeTimeFormat
// karena butuh pembulatan "baru saja" dan format tanggal penuh untuk yang sudah lewat seminggu.
function relativeTime(iso: string | null): string {
  if (!iso) return '—'
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return '—'

  const diffSec = Math.floor((Date.now() - then) / 1000)
  if (diffSec < 60) return 'baru saja'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} menit lalu`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour} jam lalu`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 7) return `${diffDay} hari lalu`
  return new Date(iso).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
}

// Ikon + warna per kategori notifikasi
function NotificationIcon({ type }: { type: NotificationType }) {
  // Pesanan yang perlu tindakan manusia (kurir/uang) — oranye, dibedakan dari merah "stok habis"
  // dan amber "ulasan": ini satu-satunya kategori yang berarti ada yang SALAH, bukan sekadar
  // pekerjaan rutin.
  if (type === 'pesanan_bermasalah') {
    return (
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-orange-50 text-orange-600">
        <AlertTriangle className="h-4 w-4" aria-hidden />
      </span>
    )
  }
  // Ulasan baru yang belum dibalas (SEC-042) — warna amber, sengaja dibedakan dari merah
  // "stok habis" supaya admin bisa memilah antreannya sekilas tanpa membaca judulnya.
  if (type === 'ulasan_baru') {
    return (
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-amber-50 text-amber-600">
        <MessageSquare className="h-4 w-4" aria-hidden />
      </span>
    )
  }
  // Stok hadiah promo habis di salah satu gudang — merah seperti "stok habis" (sama-sama soal
  // stok), dengan ikon hadiah supaya jelas yang habis adalah bonus promonya.
  if (type === 'stok_hadiah') {
    return (
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-red-50 text-red-600">
        <Gift className="h-4 w-4" aria-hidden />
      </span>
    )
  }
  // Stok menipis di satu gudang (ambang persen) — kuning: belum habis, tapi perlu diisi.
  if (type === 'stok_menipis') {
    return (
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-amber-50 text-amber-600">
        <PackageMinus className="h-4 w-4" aria-hidden />
      </span>
    )
  }
  if (type === 'stok_habis') {
    return (
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-red-50 text-red-600">
        <PackageX className="h-4 w-4" aria-hidden />
      </span>
    )
  }
  return (
    <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
      <ShoppingCart className="h-4 w-4" aria-hidden />
    </span>
  )
}

export default function NotificationBell() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<NotificationItem[]>([])
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<Record<NotificationGroup, number> | undefined>(undefined)
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  // Tab jenis yang sedang dilihat. Sengaja TIDAK diingat antarbukaan halaman: lonceng dibuka untuk
  // melihat "ada apa", dan tab "Semua" (pesanan bermasalah di atas) adalah jawaban default-nya.
  const [group, setGroup] = useState<NotificationGroup>('semua')
  const wrapperRef = useRef<HTMLDivElement>(null)
  // Penunda tutup saat kursor keluar — lihat handleMouseLeave.
  const hoverCloseTimer = useRef<number | null>(null)

  const load = useCallback(async () => {
    try {
      const jenis = group === 'semua' ? '' : `&jenis=${group}`
      const res = await fetch(`/api/notifications?limit=${PANEL_LIMIT}${jenis}`, {
        cache: 'no-store',
      })
      if (!res.ok) {
        setFailed(true)
        return
      }
      const data = (await res.json()) as NotificationResponse
      setItems(data.items ?? [])
      setTotal(data.total ?? 0)
      setCounts(data.counts)
      setUnread(data.unreadCount ?? 0)
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [group])

  // Ganti tab → tampilkan "Memuat…" sampai isi tab itu tiba, supaya daftar tab lama tak sempat
  // terbaca seolah milik tab baru. Pemuatannya sendiri dipicu efek di bawah (load berganti).
  function handleGroupChange(next: NotificationGroup) {
    if (next === group) return
    setLoading(true)
    setGroup(next)
  }

  // Waktu pemuatan terakhir — dasar MIN_REFRESH_GAP_MS. Ref, bukan state: tak perlu render ulang.
  const lastLoadAt = useRef(0)
  const refresh = useCallback(() => {
    lastLoadAt.current = Date.now()
    void load()
  }, [load])

  // Muat pertama + polling berkala.
  // Pemuatan pertama dijadwalkan lewat timer 0ms, BUKAN dipanggil langsung di badan efek: lint
  // `react-hooks/set-state-in-effect` melarang setState sinkron di dalam efek. Datanya memang
  // efek samping sesudah render, bukan state yang dibutuhkan pada render pertama.
  useEffect(() => {
    const kickoff = window.setTimeout(refresh, 0)
    // Tab tersembunyi (ditinggal di belakang, jendela diminimalkan) dilewati: tak ada yang melihat.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, POLL_INTERVAL_MS)
    return () => {
      window.clearTimeout(kickoff)
      window.clearInterval(timer)
    }
  }, [refresh])

  // Segarkan saat admin kembali ke tab — menutup jeda polling setelah lama ditinggal.
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastLoadAt.current < MIN_REFRESH_GAP_MS) return
      refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [refresh])

  // Penunda tutup-saat-hover tak boleh menembak setelah komponen dilepas.
  useEffect(() => {
    return () => {
      if (hoverCloseTimer.current !== null) window.clearTimeout(hoverCloseTimer.current)
    }
  }, [])

  // Tutup saat klik di luar / tekan Escape
  useEffect(() => {
    if (!open) return
    function onPointerDown(e: PointerEvent) {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false)
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // Membuka panel = menandai semua sudah dibaca. Lencana dinolkan seketika (optimistis) supaya
  // tak berkedip menunggu server; penanda `unread` pada tiap baris SENGAJA dibiarkan apa adanya
  // agar admin masih bisa melihat mana yang baru pada bukaan ini.
  function handleToggle() {
    const next = !open
    setOpen(next)
    if (!next || unread === 0) return
    setUnread(0)
    void fetch('/api/notifications/mark-read', { method: 'POST' }).catch(() => {
      // Gagal menandai tidak fatal: polling berikutnya akan memunculkan lencana lagi.
    })
  }

  // Klik notifikasi → tutup panel lalu navigasi ke halaman terkait.
  function handleItemClick(href: string) {
    setOpen(false)
    router.push(href)
  }

  // === Buka saat kursor diarahkan (keputusan pemilik 23 Sep 2026) ===
  //
  // Sejak kotak "Perlu tindakan" di dashboard dicabut, lonceng ini satu-satunya tempat pesanan
  // bermasalah terlihat. Mengarahkan kursor cukup untuk MENGINTIP isinya, tanpa klik.
  //
  // Mengintip SENGAJA TIDAK menandai sudah dibaca — hanya klik yang melakukannya (handleToggle).
  // Kalau sekadar lewat dengan kursor sudah menolkan lencana, peringatan yang belum sempat dibaca
  // ikut lenyap, dan lencana berhenti bisa dipercaya.
  //
  // Tutupnya ditunda 150 ms: tombol dan panel adalah dua elemen terpisah, dan kursor melewati
  // celah di antaranya. Tanpa jeda, panel menghilang tepat saat admin hendak mengkliknya.
  // Di layar sentuh tak ada hover; klik tetap bekerja seperti semula.
  function handleMouseEnter() {
    if (hoverCloseTimer.current !== null) {
      window.clearTimeout(hoverCloseTimer.current)
      hoverCloseTimer.current = null
    }
    setOpen(true)
  }

  function handleMouseLeave() {
    hoverCloseTimer.current = window.setTimeout(() => {
      hoverCloseTimer.current = null
      setOpen(false)
    }, 150)
  }

  const badge = unread > 9 ? '9+' : String(unread)

  return (
    <div
      ref={wrapperRef}
      className="relative"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-label={unread > 0 ? `Notifikasi, ${unread} belum dibaca` : 'Notifikasi'}
        aria-expanded={open}
        aria-haspopup="menu"
        className="relative flex h-10 w-10 items-center justify-center rounded-full text-gray-500 transition hover:bg-gray-100 hover:text-gray-700"
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Daftar notifikasi"
          className="absolute right-0 top-full z-30 mt-2 w-80 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-lg sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <p className="text-sm font-bold text-gray-900">Notifikasi</p>
            <p className="text-xs text-gray-500">{counts?.semua ?? total} total</p>
          </div>

          <div className="border-b border-gray-100">
            <NotificationTabs active={group} counts={counts} onChange={handleGroupChange} compact />
          </div>

          <div className="max-h-80 overflow-y-auto">
            {loading && <p className="px-4 py-6 text-center text-sm text-gray-500">Memuat…</p>}

            {!loading && failed && (
              <div className="px-4 py-6 text-center">
                <p className="text-sm text-gray-500">Gagal memuat notifikasi.</p>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="mt-2 text-sm font-semibold text-brand-primary hover:underline"
                >
                  Coba lagi
                </button>
              </div>
            )}

            {!loading && !failed && items.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-gray-500">
                {group === 'semua'
                  ? 'Tidak ada peringatan. Kurir, pembayaran, stok, dan ulasan semuanya aman.'
                  : 'Tidak ada peringatan di tab ini.'}
              </p>
            )}

            {!loading &&
              !failed &&
              items.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  role="menuitem"
                  onClick={() => handleItemClick(n.href)}
                  className={`flex w-full items-start gap-3 border-b border-gray-50 px-4 py-3 text-left transition last:border-b-0 hover:bg-gray-50 ${
                    n.unread ? 'bg-emerald-50/40' : ''
                  }`}
                >
                  <NotificationIcon type={n.type} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-gray-900">
                      {n.title}
                    </span>
                    <span className="block truncate text-xs text-gray-600">{n.message}</span>
                    <span className="mt-0.5 block text-[11px] text-gray-400">
                      {relativeTime(n.createdAt)}
                    </span>
                  </span>
                  {n.unread && (
                    <span
                      aria-hidden
                      className="mt-1.5 h-2 w-2 flex-none rounded-full bg-brand-primary"
                    />
                  )}
                </button>
              ))}
          </div>

          {/* "Lihat Semua" hanya muncul bila memang ada yang belum tampil di panel */}
          {total > PANEL_LIMIT && (
            <Link
              href={
                group === 'semua'
                  ? '/oms/dashboard/notifikasi'
                  : `/oms/dashboard/notifikasi?jenis=${group}`
              }
              onClick={() => setOpen(false)}
              className="block border-t border-gray-100 px-4 py-3 text-center text-sm font-semibold text-brand-primary transition hover:bg-gray-50"
            >
              Lihat Semua ({total})
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
