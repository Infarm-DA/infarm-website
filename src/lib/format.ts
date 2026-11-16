// src/lib/format.ts
// Helper format angka/teks yang dipakai di seluruh project.

// === Uang ===

// Memformat angka menjadi string Rupiah, mis. 100000 -> "Rp100.000", -5000 -> "-Rp5.000".
// SATU format untuk toko DAN OMS (keputusan pemilik 16 Nov 2026: "Rp12.000" tanpa spasi). Jangan
// memakai Intl.NumberFormat currency IDR — hasilnya "Rp 12.000" (dengan spasi) dan beda halaman.
export function formatRupiah(value: number): string {
  const sign = value < 0 ? '-' : ''
  return `${sign}Rp${Math.abs(value).toLocaleString('id-ID')}`
}

// === Tanggal (selalu WIB) ===

const WIB = 'Asia/Jakarta'

// Tanggal ISO → "13 Nov 2026" dalam WIB. Nilai tak terbaca → `fallback`.
export function formatDate(iso: string | null | undefined, fallback = '-'): string {
  if (!iso) return fallback
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return fallback
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: WIB }).format(d)
}

// Tanggal ISO → "13 Nov 2026, 14.20" dalam WIB. Nilai tak terbaca → `fallback`.
// WIB eksplisit: admin dan pembeli bisa membuka dari peramban berzona lain, dan waktu bisnis toko
// selalu WIB (SRS NFR-15).
export function formatDateTime(iso: string | null | undefined, fallback = '-'): string {
  if (!iso) return fallback
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return fallback
  const tanggal = formatDate(iso, fallback)
  const jam = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: WIB }).format(d)
  return `${tanggal}, ${jam}`
}

// Memformat jumlah terjual jadi label ringkas untuk kartu produk, mis. 523 -> "500+", 87 -> "80+",
// 8 -> "8". Angka < 10 tampil apa adanya; ≥ 10 dibulatkan turun ke kelipatan "bulat" lalu diberi "+".
// ≥ 1000 memakai satuan "rb" (mis. 1500 -> "1,5rb+"). Mengembalikan '' bila 0 (kartu sembunyikan).
export function formatSold(count: number): string {
  if (count <= 0) return ''
  if (count < 10) return String(count)
  if (count < 1000) return `${Math.floor(count / 10) * 10}+`
  // ribuan: 1 desimal, koma ID, buang ',0'
  const rb = Math.floor(count / 100) / 10 // mis. 1523 -> 15.2 -> 1.5 (rb)
  return `${rb.toFixed(1).replace('.', ',').replace(',0', '')}rb+`
}
