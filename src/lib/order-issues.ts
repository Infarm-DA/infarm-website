// src/lib/order-issues.ts
// Aturan "pesanan mana yang PERLU TINDAKAN manusia". Murni — tanpa I/O, tanpa jam sistem
// (nowMs disuntikkan) — supaya bisa diuji tanpa database dan dipakai dari server maupun klien.
//
// ── Kenapa daftar ini ada ──
// Sampai 23 Sep 2026 semua keadaan di bawah SUDAH tercatat di kolom `orders` (shipment_status,
// refund_status, invoice_expire_error, …), tapi tak satu pun dikumpulkan di satu tempat. Admin
// hanya melihatnya kalau kebetulan membuka halaman Pesanan dan menggulir ke barisnya. MGT-66
// adalah contohnya: penjemputan kurir yang gagal dihapus menunggu di kolom galat sampai ada yang
// membacanya, sementara kurir tetap datang dan saldo Mengantar tertahan.
//
// ── Kriterianya: ada tindakan manusia yang ditunggu, dan sistem tak bisa melakukannya sendiri ──
// Yang SENGAJA tidak masuk: pesanan baru, pembayaran masuk, status yang berpindah normal. Itu
// informasi, bukan tugas, dan sudah punya tempatnya di daftar pesanan. Pemberitahuan berguna
// selama ia jarang — kalau kabar normal ikut berbunyi, admin belajar mengabaikan semuanya,
// termasuk yang menyangkut uang.
//
// ── Dua aturan agar tetap dipercaya ──
//   1. Hilang sendiri begitu selesai. Semua kriteria dihitung dari KEADAAN, bukan peristiwa, jadi
//      begitu kolomnya berubah (penjemputan terhapus, refund dicatat), pesanannya lenyap dari
//      daftar tanpa ada yang perlu "menutup" apa pun.
//   2. Tak bisa dibungkam. Tak ada tombol abaikan. Kalau suatu keadaan memang tak perlu ditindak,
//      yang salah adalah kriterianya — dan itu yang diperbaiki di berkas ini.

export type OrderIssueKind =
  | 'penjemputan_belum_dihapus' // shipment_status CANCEL_FAILED — kurir tetap datang, saldo tertahan
  | 'saldo_mengantar_kurang' // FAILED karena saldo kurang — pesanan Belum Dibayar di Mengantar (MGT-91)
  | 'booking_gagal' // shipment_status FAILED — sudah dibayar, kurir belum dibooking
  | 'gagal_pickup' // kurir melaporkan penjemputan gagal, paket masih di gudang (pickup_failed_at)
  | 'lunas_tanpa_resi' // lunas, tak ada resi, tak ada tanda FAILED — webhook/booking macet diam-diam
  | 'tagihan_masih_hidup' // dibatalkan tapi tagihan Xendit gagal dimatikan — masih bisa dibayar
  | 'perlu_refund' // uang pembeli masih di kita
  | 'stok_gagal_kembali' // pesanan batal, sebagian stoknya gagal dikembalikan (audit U4)
  | 'jadwal_jemput_terlewat' // tanggal penjemputan tercatat sudah lewat, status masih Diproses
  | 'diproses_terlalu_lama' // resi ada tapi kurir tak kunjung memindai paket (pesanan tanpa jadwal)

// Berapa lama pesanan lunas boleh tanpa resi sebelum dianggap macet (keputusan pemilik 23 Sep 2026).
//
// Booking kurir berjalan di dalam webhook Xendit, jadi normalnya resi terbit dalam hitungan detik
// setelah bayar. 15 menit berada di luar jeda wajar webhook Xendit (1–3 menit) dan Vercel yang
// "dingin", sehingga alarm yang muncul hampir pasti sungguhan — dan masih menyisakan waktu sebelum
// slot penjemputan hari ini ditutup pukul 15.30. Lebih pendek (5 menit) memunculkan alarm yang
// hilang sendiri sebelum admin sempat membukanya; lebih panjang (60 menit) terlalu sering melewati
// tenggat 15.30.
export const LUNAS_TANPA_RESI_MENIT = 15

// Berapa hari sejak resi terbit sebelum paket yang belum dipindai kurir dianggap tak bergerak
// (keputusan pemilik 23 Sep 2026).
//
// Ini soal paket FISIK: kurir tak datang, paket belum diserahkan, atau salah gudang (MGT-57).
// Tak ada satu pun yang bisa dideteksi selain lewat waktu. 2 hari cukup longgar untuk akhir pekan
// dan kurir yang terlambat sehari; paket yang benar-benar terlupakan ketahuan di hari ketiga.
//
// Sejak 2026-10-09 aturan ini hanya untuk pesanan TANPA jadwal penjemputan tercatat (dibooking
// sebelum kolom orders.pickup_date ada). Pesanan berjadwal dinilai tepat ke harinya oleh
// 'jadwal_jemput_terlewat' — tebakan 2 hari salah saat libur panjang.
export const DIPROSES_TERLALU_LAMA_HARI = 2

// Bentuk minimum yang dibutuhkan penilaian — nama kolom DB apa adanya supaya bisa dipakai langsung
// pada baris hasil query tanpa dipetakan dulu ke Order.
export type OrderIssueInput = {
  order_status: string | null
  status_pembayaran: string | null
  no_tracking: string | null
  shipment_status?: string | null
  shipment_error?: string | null // awalan alasan kegagalan booking (mis. unpaid-balance:)
  shipment_booked_at?: string | null
  pickup_date?: string | null // YYYY-MM-DD (WIB) — jadwal kurir datang; null untuk pesanan lama
  pickup_failed_at?: string | null // kurir melaporkan penjemputan gagal (migration 20261202120000)
  refund_status?: string | null
  invoice_expire_error?: string | null
  invoice_expired_at?: string | null
  stock_restore_pending?: unknown // jsonb; null = tak ada stok tertunda (migration 20261111120000)
  created_at: string
}

import { wibDateString } from '@/lib/pickup-schedule'
import { isUnpaidBalanceError, UNPAID_BALANCE_LABEL, UNPAID_BALANCE_STEPS } from '@/lib/mengantar-order-doc'
import { parseStockRestorePending } from '@/lib/stock-restore'

const MENIT_MS = 60_000
const HARI_MS = 24 * 60 * MENIT_MS

function umurMs(iso: string | null | undefined, nowMs: number): number | null {
  if (!iso) return null
  const t = new Date(iso).getTime()
  return Number.isFinite(t) ? nowMs - t : null
}

// Menilai SATU pesanan. null = tak ada yang perlu ditindak.
//
// Urutannya disengaja: bila satu pesanan memenuhi beberapa kriteria sekaligus, yang dilaporkan
// adalah yang paling mendesak menurut uang & kurir. Satu pesanan = satu baris di daftar tindakan,
// supaya hitungannya sama dengan jumlah pesanan yang harus dibuka admin.
export function classifyOrderIssue(row: OrderIssueInput, nowMs: number): OrderIssueKind | null {
  const dibatalkan = row.order_status === 'CANCELLED'
  const diproses = row.order_status === 'PROCESSING'
  const lunas = row.status_pembayaran === 'PAID'
  const punyaResi = Boolean(row.no_tracking?.trim())

  // 1. Penjemputan kurir masih hidup untuk pesanan yang sudah batal — kurir datang, stok sudah
  //    dikembalikan, saldo Mengantar tertahan. Paling mahal dan paling senyap (MGT-66).
  if (row.shipment_status === 'CANCEL_FAILED') return 'penjemputan_belum_dihapus'

  // 2. Sudah dibayar, booking kurir gagal dan tercatat. Pesanan tersangkut sampai dibooking ulang.
  //    Hanya untuk pesanan yang masih berjalan — yang sudah batal tak butuh kurir lagi.
  //    Saldo Mengantar kurang dipisah: tindakannya berbeda (bayar di dashboard Mengantar, BUKAN
  //    Booking ulang), dan admin perlu tahu penyebabnya dari lonceng tanpa membuka galatnya.
  if (row.shipment_status === 'FAILED' && !dibatalkan) {
    return isUnpaidBalanceError(row.shipment_error) ? 'saldo_mengantar_kurang' : 'booking_gagal'
  }

  // 2b. Kurir melaporkan penjemputan GAGAL dan paket masih di gudang (Diproses). Ditulis seketika
  //     oleh webhook/sinkron (lib/courier-status-sync.ts), tak menunggu tanggal jemput lewat seperti
  //     'jadwal_jemput_terlewat' — tim sales/gudang perlu tahu hari itu juga untuk menjadwal ulang.
  //     Hilang sendiri begitu kurir memindai paket (status naik ke Dikirim) atau pesanan dibatalkan.
  if (diproses && row.pickup_failed_at) return 'gagal_pickup'

  // 3. Sudah dibayar, tak ada resi, dan TIDAK ada tanda FAILED: booking tak pernah tercatat gagal
  //    karena memang tak pernah berjalan (webhook Xendit tak sampai) atau terputus di tengah.
  //    Inilah kegagalan yang paling sunyi — tak ada satu pun kolom galat yang terisi.
  //    Booking yang DITUNDA (DEFERRED) karena tanggal jemputnya di luar jendela H+2 Mengantar bukan
  //    masalah selama tanggal itu belum lewat — cron membookingnya sendiri. Sudah lewat dan masih
  //    DEFERRED = cron tak berhasil membooking → ikut dilaporkan di sini.
  const menungguJendela =
    row.shipment_status === 'DEFERRED' && !!row.pickup_date && row.pickup_date >= wibDateString(nowMs)
  if (lunas && diproses && !punyaResi && row.shipment_status !== 'FAILED' && !menungguJendela) {
    const umur = umurMs(row.created_at, nowMs)
    if (umur !== null && umur >= LUNAS_TANPA_RESI_MENIT * MENIT_MS) return 'lunas_tanpa_resi'
  }

  // 4. Pesanan batal tapi tagihan Xendit gagal dimatikan → pembeli masih bisa membayar pesanan
  //    yang sudah tidak ada. Untuk transfer bank, uang itu bahkan tak bisa dikembalikan lewat Xendit.
  if (dibatalkan && row.invoice_expire_error && !row.invoice_expired_at) return 'tagihan_masih_hidup'

  // 5. Uang pembeli masih di kita. SEDANG_DIPROSES ikut: tugasnya belum selesai sampai tercatat
  //    SUDAH_REFUND, dan justru yang "sedang diproses" paling mudah terlupakan di tengah jalan.
  if (row.refund_status === 'PERLU_REFUND' || row.refund_status === 'SEDANG_DIPROSES') {
    return 'perlu_refund'
  }

  // 6. Pesanan batal yang sebagian stoknya GAGAL kembali ke gudang (audit U4). Stok itu tak
  //    terjual dan tak tersedia — hilang dari toko sampai dikembalikan. Cron pagi mencobanya ulang
  //    sendiri; yang masih tercatat di sini berarti percobaan itu juga gagal atau belum sempat.
  if (parseStockRestorePending(row.stock_restore_pending)) return 'stok_gagal_kembali'

  // 7. Jadwal penjemputan yang tercatat sudah LEWAT (tanggal WIB kemarin atau sebelumnya) tapi
  //    status masih Diproses → kurir tidak mengambil paket pada harinya, atau resinya belum
  //    disinkronkan. Dinilai tepat ke hari dari pickup_date, dan HANYA cabang ini yang berlaku bila
  //    jadwal tercatat: aturan 2 hari di bawah salah saat libur panjang (paket yang dibooking Jumat
  //    dengan jadwal Senin depan akan berbunyi di hari Minggu), dan terlalu lambat sehari untuk
  //    kasus biasa.
  if (diproses && lunas && punyaResi && row.pickup_date) {
    return row.pickup_date < wibDateString(nowMs) ? 'jadwal_jemput_terlewat' : null
  }

  // 8. Pesanan TANPA jadwal tercatat: resi sudah terbit tapi status tak pernah naik ke Dikirim →
  //    kurir belum memindai paket. Diukur dari shipment_booked_at, bukan created_at: yang ditunggu
  //    adalah penjemputan, dan jamnya baru berjalan sejak kurir punya perintah jemput.
  if (diproses && lunas && punyaResi) {
    const umur = umurMs(row.shipment_booked_at, nowMs)
    if (umur !== null && umur >= DIPROSES_TERLALU_LAMA_HARI * HARI_MS) return 'diproses_terlalu_lama'
  }

  return null
}

// Label & tujuan tiap jenis. `href` menunjuk ke daftar yang SUDAH tersaring ke pesanan bermasalah
// itu saja — bukan ke daftar umum yang memaksa admin mencari sendiri.
export type OrderIssueMeta = {
  kind: OrderIssueKind
  label: string // singular, untuk judul notifikasi
  labelJamak: (n: number) => string // untuk kotak ringkasan
  tindakan: string // apa yang harus dilakukan admin
  href: string
}

export const ORDER_ISSUE_META: Record<OrderIssueKind, OrderIssueMeta> = {
  penjemputan_belum_dihapus: {
    kind: 'penjemputan_belum_dihapus',
    label: 'Penjemputan kurir belum dihapus',
    labelJamak: (n) => `${n} penjemputan kurir belum dihapus`,
    tindakan: 'Tekan "Coba hapus lagi" di kolom No. Resi; bila Mengantar menolak, hapus manual di dashboard Mengantar lalu tandai.',
    href: '/oms/dashboard/orders?masalah=penjemputan_belum_dihapus',
  },
  saldo_mengantar_kurang: {
    kind: 'saldo_mengantar_kurang',
    label: UNPAID_BALANCE_LABEL,
    labelJamak: (n) => `${n} pesanan tertahan karena saldo Mengantar tidak cukup`,
    tindakan: UNPAID_BALANCE_STEPS,
    href: '/oms/dashboard/orders?masalah=saldo_mengantar_kurang',
  },
  booking_gagal: {
    kind: 'booking_gagal',
    label: 'Booking kurir gagal',
    labelJamak: (n) => `${n} pesanan lunas gagal dibooking ke kurir`,
    tindakan:
      'Periksa pesan galat di kolom No. Resi, lalu tekan "Booking ulang". Bila kurir menolak rute, booking di dashboard Mengantar lalu "Catat resi manual".',
    href: '/oms/dashboard/orders?masalah=booking_gagal',
  },
  lunas_tanpa_resi: {
    kind: 'lunas_tanpa_resi',
    label: 'Lunas tapi belum ada resi',
    labelJamak: (n) => `${n} pesanan lunas belum punya resi setelah ${LUNAS_TANPA_RESI_MENIT} menit`,
    tindakan: 'Booking kurir tidak pernah berjalan. Tekan "Booking ulang" di kolom No. Resi.',
    href: '/oms/dashboard/orders?masalah=lunas_tanpa_resi',
  },
  tagihan_masih_hidup: {
    kind: 'tagihan_masih_hidup',
    label: 'Tagihan Xendit masih bisa dibayar',
    labelJamak: (n) => `${n} pesanan batal yang tagihannya masih bisa dibayar`,
    tindakan: 'Matikan tagihannya manual di dashboard Xendit sebelum pembeli terlanjur membayar.',
    href: '/oms/dashboard/orders?masalah=tagihan_masih_hidup',
  },
  perlu_refund: {
    kind: 'perlu_refund',
    label: 'Perlu pengembalian dana',
    labelJamak: (n) => `${n} pesanan menunggu pengembalian dana`,
    tindakan: 'Selesaikan di halaman Pengembalian Dana.',
    href: '/oms/dashboard/refund',
  },
  stok_gagal_kembali: {
    kind: 'stok_gagal_kembali',
    label: 'Stok pesanan batal gagal kembali',
    labelJamak: (n) => `${n} pesanan batal yang stoknya belum kembali ke gudang`,
    tindakan:
      'Sistem mencobanya lagi tiap pagi. Untuk sekarang, tekan "Coba kembalikan stok" di kolom Status; bila tetap gagal, cek Kelola Stok sebelum menambah stok manual.',
    href: '/oms/dashboard/orders?masalah=stok_gagal_kembali',
  },
  gagal_pickup: {
    kind: 'gagal_pickup',
    label: 'Paket gagal dijemput kurir',
    labelJamak: (n) => `${n} paket gagal dijemput kurir`,
    tindakan:
      'Pastikan paket sudah dikemas dan siap di gudang, lalu jadwalkan ulang penjemputan di dashboard Mengantar (Riwayat Pesanan → Pickup Assistance) atau hubungi CS Mengantar.',
    href: '/oms/dashboard/orders?masalah=gagal_pickup',
  },
  jadwal_jemput_terlewat: {
    kind: 'jadwal_jemput_terlewat',
    label: 'Paket tidak dijemput sesuai jadwal',
    labelJamak: (n) => `${n} paket tidak dijemput kurir pada jadwalnya`,
    tindakan:
      'Sinkronkan resi dulu (status naik ke Dikirim bila kurir sudah memindai). Bila tetap Diproses, pastikan paketnya ada di gudang yang tercatat lalu hubungi Mengantar atau jadwalkan ulang.',
    href: '/oms/dashboard/orders?masalah=jadwal_jemput_terlewat',
  },
  diproses_terlalu_lama: {
    kind: 'diproses_terlalu_lama',
    label: 'Paket belum dijemput kurir',
    labelJamak: (n) => `${n} paket belum dijemput kurir lebih dari ${DIPROSES_TERLALU_LAMA_HARI} hari`,
    tindakan: 'Pastikan paketnya ada di gudang yang tercatat dan kurir memang datang; bila perlu jadwalkan ulang.',
    href: '/oms/dashboard/orders?masalah=diproses_terlalu_lama',
  },
}

// Urutan tampil: menurut uang & kurir, sama dengan urutan di classifyOrderIssue.
export const ORDER_ISSUE_ORDER: OrderIssueKind[] = [
  'penjemputan_belum_dihapus',
  'saldo_mengantar_kurang',
  'booking_gagal',
  'lunas_tanpa_resi',
  'gagal_pickup',
  'tagihan_masih_hidup',
  'perlu_refund',
  'stok_gagal_kembali',
  'jadwal_jemput_terlewat',
  'diproses_terlalu_lama',
]

export function isOrderIssueKind(value: unknown): value is OrderIssueKind {
  return typeof value === 'string' && value in ORDER_ISSUE_META
}

// Penyaringan KASAR di database sebelum classifyOrderIssue menilai tiap baris — sintaks `.or()`
// PostgREST. Hanya pesanan yang sedang berjalan atau yang meninggalkan jejak galat yang ditarik;
// pesanan selesai dan batal-bersih tak pernah ikut. Kriteria yang bergantung waktu (15 menit,
// 2 hari) sengaja tak ditulis di sini: itu urusan JS, supaya ambangnya hidup di SATU tempat.
//
// Dipakai dua pemanggil (mock-db/order-issues.ts & readOrdersFiltered) dan WAJIB tetap satu
// konstanta: kalau keduanya menyaring kandidat berbeda, kotak "Perlu tindakan" bisa menghitung
// pesanan yang tak muncul saat tautannya diklik.
export const ORDER_ISSUE_CANDIDATE_FILTER =
  'shipment_status.in.(CANCEL_FAILED,FAILED),' +
  'refund_status.in.(PERLU_REFUND,SEDANG_DIPROSES),' +
  'invoice_expire_error.not.is.null,' +
  'stock_restore_pending.not.is.null,' +
  'order_status.eq.PROCESSING'

// Penyaring yang sama TANPA kolom stock_restore_pending — dipakai hanya bila migration
// 20261111120000 belum dijalankan. Filter ke kolom yang tak dikenal menggagalkan SELURUH query
// (42703), dan lonceng OMS tak boleh mati hanya karena satu migration tertinggal.
export const ORDER_ISSUE_CANDIDATE_FILTER_LEGACY =
  'shipment_status.in.(CANCEL_FAILED,FAILED),' +
  'refund_status.in.(PERLU_REFUND,SEDANG_DIPROSES),' +
  'invoice_expire_error.not.is.null,' +
  'order_status.eq.PROCESSING'
