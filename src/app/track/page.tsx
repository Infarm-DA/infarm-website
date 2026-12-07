// src/app/track/page.tsx
// Halaman Lacak Pesanan (guest checkout, publik). State berdasar query `?order=INV-...`:
//   - Tanpa param        → form pencarian nomor invoice
//   - Param ditemukan    → kartu status: pesanan + produk + stepper + detail pelacakan + kurir + alamat
//   - Param tak ditemukan → kartu peringatan + form
// Server Component: order dibaca REAL dari Supabase (getOrderByOrderId).
//
// "Detail Pelacakan" memakai peristiwa REAL dari Mengantar (lib/mengantar-tracking.ts), diambil di
// SERVER karena API key-nya ada di dalam URL endpoint DAN karena stepper memakai peristiwa yang
// sama — mengambilnya dari klien berarti dua panggilan untuk satu halaman.

import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { RATE_LIMITS, RATE_LIMIT_MESSAGE, getClientIp, isOverLimit, recordAttempt } from '@/lib/rate-limit'
import Link from 'next/link'
import Image from 'next/image'
import { Phone, MapPin, Package, Clock, ExternalLink } from 'lucide-react'
import TrackSearchForm from '@/components/track/TrackSearchForm'
import PayNowButton from '@/components/payment/PayNowButton'
import ShippingStepper from '@/components/track/ShippingStepper'
import TrackingDetail from '@/components/track/TrackingDetail'
import OrderItemsCard from '@/components/track/OrderItemsCard'
import TrackOrderActions from '@/components/track/TrackOrderActions'
import { getOrderByOrderId, markOrderDelivered } from '@/lib/mock-db/orders'
import {
  DELIVERED_STEP,
  displayStatus,
  isDeliveredByCourier,
  isOrderCancelled,
  resolveStepIndex,
} from '@/lib/tracking'
import { ARRIVED_LABEL } from '@/lib/order-arrival'
import { courierAsksPhoneDigits, courierTrackingUrl } from '@/lib/courier-tracking-url'
import { fetchTrackingDetail, trackingLabelsOf } from '@/lib/mengantar-tracking'
import { estimateArrivalForOrder } from '@/lib/delivery-estimate'
import { toTitleCase } from '@/lib/mengantar'
import { maskName, maskPhone, maskStreet } from '@/lib/mask'
import type { Order } from '@/types/order'

export const metadata: Metadata = {
  title: 'Lacak Pesanan — infarm',
  description: 'Pantau status pengiriman pesanan Infarm Anda.',
}

type TrackPageProps = {
  searchParams: Promise<{ order?: string }>
}

export default async function TrackPage({ searchParams }: TrackPageProps) {
  const { order } = await searchParams
  const hasQuery = typeof order === 'string' && order.trim().length > 0

  // === Pembatas laju (SEC-067) ===
  // Halaman ini menjawab "nomor invoice ini ada atau tidak" untuk siapa pun, dan tiap kunjungan
  // ber-resi juga memanggil API pelacakan Mengantar. Ember SAMA dengan GET /api/orders/get (kunci
  // order-get:*): ancamannya sama — menebak nomor invoice — jadi jatahnya tak boleh bisa dipecah ke
  // dua pintu. Lapis meleset hanya menghitung nomor yang TIDAK ditemukan, supaya pembeli yang
  // memuat ulang halaman pesanannya sendiri tak pernah tertahan.
  let limited = false
  let kunciMeleset = ''
  if (hasQuery) {
    const ip = getClientIp({ headers: await headers() })
    const kunciUmum = `order-get:ip:${ip}`
    kunciMeleset = `order-get:ip-miss:${ip}`
    limited =
      isOverLimit(kunciUmum, RATE_LIMITS.ORDER_GET_IP) ||
      isOverLimit(kunciMeleset, RATE_LIMITS.ORDER_GET_IP_MISS)
    if (!limited) recordAttempt(kunciUmum, RATE_LIMITS.ORDER_GET_IP)
  }

  // Ambil order REAL dari Supabase (buang '#' di depan bila ada)
  const found = hasQuery && !limited ? await getOrderByOrderId(order!.trim().replace(/^#/, '')) : null
  if (hasQuery && !limited && !found) recordAttempt(kunciMeleset, RATE_LIMITS.ORDER_GET_IP_MISS)

  return (
    <div className="flex min-h-screen flex-col bg-brand-surface pt-14 text-zinc-900">
      {/* Header hijau brand + tombol kembali */}
      <header className="fixed inset-x-0 top-0 z-50 rounded-b-[2rem] bg-brand-header/90 text-white shadow-sm backdrop-blur-md">
        {/* max-w mengikuti <main> di lg+ supaya logo sejajar dengan tepi kiri kartu, bukan
            mengapung di tengah saat halaman melebar jadi dua kolom. */}
        <div className="mx-auto flex h-14 max-w-3xl items-center gap-3 px-4 lg:max-w-5xl">
          {/* Back → halaman Pesanan Saya (satu halaman sebelumnya), bukan beranda */}
          <Link href="/pesanan-saya" aria-label="Kembali ke Pesanan Saya" className="rounded-md p-1 transition active:scale-95">
            <BackIcon />
          </Link>
          <Link href="/" className="flex items-center gap-2">
            <Image src="/images/logo-infarm.png" alt="Logo Infarm" width={32} height={32} priority unoptimized className="h-8 w-auto object-contain" />
            <span className="text-xl font-bold tracking-tight">Lacak Pesanan</span>
          </Link>
        </div>
      </header>

      {/* max-w-md di mobile (satu kolom), melebar ke max-w-5xl di lg+ agar kartu produk dan
          timeline pengiriman bisa berdampingan alih-alih menumpuk di kolom sempit. */}
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-5 lg:max-w-5xl">
        {found ? (
          <TrackResult order={found} />
        ) : (
          <SearchState hasQuery={hasQuery} query={order} limited={limited} />
        )}
      </main>
    </div>
  )
}

// === Hasil pelacakan ===

async function TrackResult({ order }: { order: Order }) {
  const cancelled = isOrderCancelled(order)
  const invoiceLabel = order.orderId.startsWith('#') ? order.orderId : `#${order.orderId}`
  // Pesanan yang masih menunggu pembayaran harus bisa dibayar DARI SINI juga.
  //
  // Sebelumnya tombolnya hanya ada di halaman /checkout/success, yang praktis cuma sekali dilihat
  // pembeli tepat setelah memesan. Begitu ia menutup tab lalu mencari pesanannya lewat Lacak
  // Pesanan — jalan yang paling wajar — tak ada satu pun tombol bayar di layar, padahal pesanannya
  // akan batal sendiri dalam 24 jam.
  const awaitingPayment = !cancelled && order.paymentStatus !== 'Lunas'

  // Tautan "Cek Resi" ke situs kurir dengan resi sudah terisi. Pesanan batal dilewati: penjemputannya
  // dihapus di Mengantar, jadi resinya mati dan situs kurir hanya menjawab "tidak ditemukan".
  const courierUrl = cancelled ? null : courierTrackingUrl(order.logistics?.courier, order.trackingNumber)

  // === Detail pelacakan dari kurir ===
  //
  // Diambil DI SERVER, bukan di komponen klien, karena dua alasan:
  //   1. Stepper di atas juga memakai peristiwa ini (lihat resolveStepIndex) — mengambilnya dari
  //      klien berarti dua panggilan Mengantar untuk satu halaman.
  //   2. API key Mengantar berada di dalam URL endpoint; ia tak boleh pernah menyeberang ke browser.
  //
  // Pesanan yang belum punya resi TIDAK dipanggilkan sama sekali — tak ada yang bisa dilacak, dan
  // memanggilnya hanya membuang kuota. Pesanan dibatalkan juga dilewati.
  const trackingResult =
    !cancelled && order.trackingNumber ? await fetchTrackingDetail(order.trackingNumber) : null
  const trackingEvents = trackingResult?.ok ? trackingResult.events : []
  const trackingFailure = trackingResult && !trackingResult.ok ? trackingResult.reason : undefined

  // Stepper mengikuti yang TERTINGGI antara status DB dan kabar kurir — paket yang sudah bergerak
  // tak boleh tampil "Diproses" hanya karena tak ada yang memperbarui status di OMS.
  //
  // "Kabar kurir" = peristiwa perjalanan DITAMBAH status paket terkini (`courierStatus`), disatukan
  // oleh trackingLabelsOf. Riwayat saja tidak cukup: pada resi JO1030839137 di sandbox, riwayatnya
  // berakhir "Returned to Sender" bertanggal 25 Jun 2026 sementara status paketnya "DELIVERED" per
  // 4 Sep 15:25 — riwayat sandbox memang data contoh bawaan Mengantar, sama untuk semua resi.
  const eventLabels = trackingLabelsOf(trackingResult)

  // === Mengunci tanggal terima, gratis ===
  //
  // Halaman ini SUDAH memanggil kurir beberapa baris di atas, jadi jawabannya sudah di tangan —
  // menyimpannya tak menambah satu pun panggilan. Dan yang membuka halaman ini justru orang yang
  // paling ingin mengulas, sehingga haknya terbuka saat itu juga alih-alih menunggu cron harian
  // atau menunggu admin membuka OMS.
  //
  // Aman dipanggil saat render: `markOrderDelivered` dijaga `where delivered_at is null`, jadi
  // pemanggilan berulang (render ulang, prefetch, pembeli memuat ulang halaman) tak menggeser
  // tanggalnya. `order_status` tidak disentuh sama sekali.
  if (isDeliveredByCourier(eventLabels)) await markOrderDelivered(order.orderId)

  // delivered_at yang sudah tersimpan juga dihitung "sampai tujuan" — riwayat kurir bisa gagal
  // dibaca (Mengantar down) sementara tanggal terimanya sudah terkunci sebelumnya.
  const currentStep = cancelled
    ? resolveStepIndex(order.status, eventLabels)
    : Math.max(resolveStepIndex(order.status, eventLabels), order.deliveredAt ? DELIVERED_STEP : -1)
  // Badge memakai sumber yang SAMA dengan stepper, bukan `order.status` mentah — kalau tidak,
  // keduanya bisa saling bertentangan di layar yang sama. Paket sampai tapi admin belum menandai
  // Selesai → "Tiba" (label tampilan saja, lihat lib/order-arrival.ts), bukan "Selesai".
  const badgeStatus =
    !cancelled && currentStep >= DELIVERED_STEP && order.status !== 'Selesai'
      ? ARRIVED_LABEL
      : displayStatus(order.status, eventLabels)

  // Estimasi tiba memakai rumus yang SAMA dengan halaman sukses (estimateArrivalForOrder). Hanya
  // untuk pesanan lunas yang paketnya belum sampai: sebelum lunas kurir belum dipesan (janji yang
  // belum tentu ditepati), dan setelah sampai estimasi tak lagi berguna.
  const arrivalEstimate =
    !cancelled && order.paymentStatus === 'Lunas' && currentStep < DELIVERED_STEP
      ? estimateArrivalForOrder(order)
      : null

  return (
    <div className="space-y-4">
      {/* Dua kolom di lg+ — kiri: identitas pesanan & produk yang dibeli (menjawab "pesanan mana
          yang sedang saya lacak"), kanan: status pengiriman & tujuan. Di mobile grid runtuh jadi
          satu kolom dan urutannya mengikuti urutan DOM: pesanan → produk → status → riwayat →
          kurir → alamat. `items-start` supaya kolom yang lebih pendek tak ikut meregang. */}
      {/* grid-cols-1 = minmax(0, 1fr): tanpa itu kolom tunggal di mobile ikut selebar isi
          terlebarnya (min-content), dan satu teks tanpa spasi bisa mendorong seluruh halaman
          melewati layar — terjadi 3 Des 2026 pada alamat tersamar. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        {/* === Kolom kiri === */}
        <div className="space-y-4">
          {/* 1 — Nomor pesanan + tanggal + badge status */}
          <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm text-gray-500">Nomor Pesanan</p>
                <p className="mt-1 text-lg font-bold text-gray-900">{invoiceLabel}</p>
                <p className="mt-1 text-xs text-gray-400">Dibuat {formatOrderDate(order.date)}</p>
              </div>
              <StatusBadge status={badgeStatus} cancelled={cancelled} />
            </div>
          </section>

          {/* 2 — Kartu produk yang dibeli + ringkasan biaya */}
          <OrderItemsCard order={order} />
        </div>

        {/* === Kolom kanan === */}
        <div className="space-y-4">
      {/* 3 — Stepper status pengiriman (disembunyikan bila dibatalkan) */}
      {!cancelled && (
        <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <h2 className="mb-5 text-sm font-bold text-gray-900">Status Pengiriman</h2>
          <ShippingStepper currentIndex={currentStep} />
          {arrivalEstimate && (
            <div className="mt-5 flex items-center gap-2 rounded-xl bg-brand-surface px-3 py-2.5 text-brand-primary">
              <Clock className="h-4 w-4 shrink-0" />
              <p className="text-sm font-semibold">Estimasi Tiba: {arrivalEstimate}</p>
            </div>
          )}
        </section>
      )}

      {/* 4 — Detail pelacakan (peristiwa REAL dari kurir, terbaru di atas).
              Menggantikan "Riwayat Perjalanan" yang isinya dikarang dari order_status +
              created_at — lihat catatan di lib/tracking.ts. */}
      <TrackingDetail
        events={trackingEvents}
        failureReason={trackingFailure}
        {...(order.trackingNumber ? { trackingNumber: order.trackingNumber } : {})}
        {...(order.logistics?.courier ? { courierName: order.logistics.courier } : {})}
      />

      {/* 5 — Info kurir */}
      <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-brand-surface text-brand-primary">
              <Package className="h-5 w-5" />
            </span>
            <div>
              <p className="text-sm font-semibold text-gray-900">{order.logistics?.courier || 'Kurir belum ditentukan'}</p>
              <p className="text-xs text-gray-500">
                {order.trackingNumber ? `No. Resi: ${order.trackingNumber}` : 'No. resi belum tersedia'}
              </p>
            </div>
          </div>
          {/* Tanpa resi / kurir tak dikenal → tombol tak ditampilkan, bukan dimatikan. */}
          {courierUrl && (
            <a
              href={courierUrl}
              target="_blank"
              // noreferrer: URL halaman ini memuat nomor invoice, situs kurir tak perlu mengetahuinya.
              rel="noopener noreferrer"
              aria-label={`Cek resi di situs ${order.logistics?.courier} (buka tab baru)`}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-brand-primary px-3.5 py-2.5 text-xs font-semibold text-white transition hover:brightness-90 active:scale-95"
            >
              Cek Resi
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
        {courierUrl && courierAsksPhoneDigits(order.logistics?.courier) && (
          <p className="mt-3 text-xs leading-relaxed text-gray-500">
            J&amp;T akan meminta 4 digit terakhir nomor HP penerima.
          </p>
        )}
      </section>

      {/* 5b — Pembayaran (hanya bila belum lunas) —— ringkas, satu blok kecil.
          Letaknya sengaja setelah info kurir/resi dan sebelum alamat: pembeli yang membuka halaman
          ini datang untuk melihat status, jadi blok aksi tak perlu merebut layar pertama. Tapi ia
          juga tak boleh terkubur di dasar halaman — pesanan yang belum dibayar batal sendiri
          dalam 24 jam, dan halaman inilah jalan pulang pembeli dari halaman pembayaran Xendit. */}
      {awaitingPayment && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-center gap-2 text-amber-900">
            <Clock className="h-4 w-4 shrink-0" />
            <p className="text-sm font-semibold">Menunggu Pembayaran</p>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-amber-800">
            Selesaikan dalam 24 jam — setelah itu pesanan dibatalkan otomatis dan stok dilepas
            kembali. Metode pembayaran dipilih di halaman berikutnya.
          </p>
          <div className="mt-3">
            <PayNowButton invoice={order.orderId} />
          </div>
        </section>
      )}

      {/* 5c — Pembatalan: di bawah blok pembayaran, SELALU di atas alamat (permintaan pemilik
          2026-10-09). Tampil hanya bila pesanan masih boleh dibatalkan sendiri atau lewat CS;
          komponennya mengembalikan null untuk pesanan terkirim/dibatalkan. Tombol batal sengaja
          tidak ada di daftar Pesanan Saya supaya tak mengajak-ajak pembeli. */}
      <TrackOrderActions
        order={{
          orderId: order.orderId,
          status: order.status ?? 'Diproses',
          date: order.date,
          items: order.items.map((it) => ({
            productId: it.productId,
            name: it.name,
            quantity: it.quantity,
            imageUrl: it.imageUrl ?? null,
          })),
        }}
        trackingNumber={order.trackingNumber ?? null}
        shipmentStatus={order.shipmentStatus ?? null}
      />

      {/* 6 — Alamat pengiriman */}
      <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <h2 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-gray-900">
          <MapPin className="h-4 w-4 text-brand-primary" />
          Alamat Pengiriman
        </h2>
        <p className="text-sm font-semibold text-gray-900">{maskName(order.customerName)}</p>
        {/* break-words: teks panjang tanpa spasi (alamat, nama kurir) dipatah, tak melebarkan halaman */}
        <p className="mt-1 break-words text-sm leading-relaxed text-gray-600">{formatAddress(order)}</p>
        {order.customerPhone && (
          <p className="mt-2 flex items-center gap-1.5 text-sm text-gray-600">
            <Phone className="h-3.5 w-3.5 text-gray-400" />
            {maskPhone(order.customerPhone)}
          </p>
        )}
      </section>
        </div>
      </div>

      <div className="pt-1 text-center">
        <Link href="/pesanan-saya" className="text-sm font-medium text-brand-primary transition hover:brightness-90">
          ← Kembali ke Pesanan Saya
        </Link>
      </div>
    </div>
  )
}

// === State pencarian / tidak ditemukan ===

function SearchState({ hasQuery, query, limited }: { hasQuery: boolean; query?: string; limited?: boolean }) {
  return (
    // max-w-md dipertahankan di sini: form pencarian tak ikut melebar walau <main> kini max-w-5xl
    // di lg+ (pelebaran itu hanya untuk layout dua kolom hasil pelacakan).
    <div className="mx-auto flex min-h-[60vh] w-full max-w-md flex-col justify-center">
      <div className="mx-auto w-full rounded-2xl border border-gray-100 bg-white p-6 shadow-sm">
        <div className="text-center">
          <h1 className="text-xl font-bold text-gray-900">Lacak Pesanan Anda</h1>
          <p className="mx-auto mt-2 max-w-sm text-sm text-gray-500">
            Masukkan nomor pesanan (INV-…) untuk melihat status pengiriman.
          </p>
        </div>

        {hasQuery && (
          <div role="alert" className="mt-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <AlertIcon />
            <span>
              {limited
                ? RATE_LIMIT_MESSAGE
                : 'Nomor pesanan tidak ditemukan. Periksa kembali nomor pada email konfirmasi / nota belanja Anda.'}
            </span>
          </div>
        )}

        <div className="mt-6">
          <TrackSearchForm defaultValue={hasQuery ? query : ''} />
        </div>

        <p className="mt-6 text-center text-xs text-gray-400">
          Nomor pesanan tertera pada email konfirmasi & halaman sukses pesanan.
        </p>
      </div>
    </div>
  )
}

// === Helper ===

// Susun alamat lengkap mengikuti data checkout: jalan, lalu kelurahan/kecamatan/kota/provinsi kodepos.
// Nilai dari Mengantar berupa UPPERCASE → di-Title Case agar enak dibaca.
// Detail jalan/no rumah DISAMARKAN (maskStreet) karena halaman publik (S-2); region tetap tampil
// agar user masih bisa mengenali pesanannya.
function formatAddress(order: Order): string {
  const a = order.address
  if (!a) return '-'
  const region = [a.kelurahan, a.kecamatan, a.kota, a.provinsi]
    .filter(Boolean)
    .map((s) => toTitleCase(s))
    .join(', ')
  const street = a.shippingAddress ? maskStreet(a.shippingAddress) : ''
  return [street, region, a.kodepos].filter(Boolean).join(', ')
}

// Tanggal pesanan dibuat, mis. "20 Agustus 2026". Tanpa jam: pembeli hanya perlu mengenali
// pesanannya, dan jam pembuatan sudah tampil di Riwayat Perjalanan.
function formatOrderDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }).format(d)
}

// Badge status: hijau brand untuk alur normal, rose untuk dibatalkan.
function StatusBadge({ status, cancelled }: { status: string; cancelled: boolean }) {
  const cls = cancelled
    ? 'bg-rose-50 text-rose-600'
    : 'bg-brand-light/40 text-brand-primary'
  return <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${cls}`}>{status}</span>
}

function BackIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m15 18-6-6 6-6" />
    </svg>
  )
}

function AlertIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mt-0.5 shrink-0" aria-hidden>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  )
}
