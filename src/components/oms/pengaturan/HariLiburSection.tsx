'use client'

// src/components/oms/pengaturan/HariLiburSection.tsx
// Seksi Hari Libur penjemputan: tanggal gudang tutup (simpan otomatis per baris).
// Dipecah dari src/app/oms/dashboard/pengaturan/page.tsx (audit PR 7, 16 Nov 2026) — isi tak berubah.

import { useEffect, useState } from 'react'
import { CalendarOff, Info, Trash2 } from 'lucide-react'
import {
  MAX_PICKUP_HOLIDAYS,
  PICKUP_HOLIDAY_LABEL_MAX,
  type PickupHoliday,
} from '@/lib/pickup-schedule'
import { SettingCard } from './SettingCard'

// === Section 4: Hari Libur penjemputan ===
//
// Minggu selalu libur dan tidak perlu didaftarkan. Yang diatur di sini adalah hari gudang tutup di
// luar itu: Idul Fitri, cuti bersama, tutup dadakan. Aturannya di lib/pickup-schedule.ts; yang
// membaca daftar ini cron slot pickup (06.00 WIB) dan booking kurir setelah pembayaran masuk.
//
// ── Simpan otomatis per baris (sejak 2026-10-12) ──
// Dulu Tambah/Hapus hanya mengubah layar dan baru tersimpan setelah tombol "Simpan Perubahan".
// Itu menipu: pada uji 12 Okt admin menghapus dua libur uji, daftar di layar kosong, tapi database
// masih menyimpan keduanya — pesanan berikutnya tetap dijadwalkan melompati tanggal itu. Kini
// setiap Tambah/Hapus langsung mengirim daftar baru ke server, dan layar baru berubah SETELAH
// server menyimpannya. Jadi yang terlihat selalu sama dengan yang berlaku.
//
// Yang dikirim tetap SELURUH daftar (kontrak PATCH tidak berubah), dihitung dari salinan terakhir
// yang tersimpan, bukan dari layar. Kontrol dikunci selama satu penyimpanan berjalan, sehingga dua
// klik cepat tak bisa saling menimpa. Tanggal lampau dibuang server dan dilaporkan di `dropped`.
export function HariLiburSection({
  canEdit,
  onSaved,
}: {
  canEdit: boolean
  onSaved: (msg: string) => void
}) {
  // Daftar yang SUDAH tersimpan di server — satu-satunya sumber yang ditampilkan.
  const [holidays, setHolidays] = useState<PickupHoliday[]>([])
  const [date, setDate] = useState('')
  const [label, setLabel] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Tanggal WIB "hari ini" menurut SERVER (ikut respons GET) — bukan Date.now() di render, yang
  // dilarang aturan kemurnian komponen dan bisa berbeda zona waktu dengan laptop admin.
  const [today, setToday] = useState('')

  useEffect(() => {
    let active = true
    fetch('/api/settings/pickup-holidays', { cache: 'no-store' })
      .then((res) => res.json())
      .then((data: { holidays?: PickupHoliday[]; today?: string }) => {
        if (!active) return
        if (Array.isArray(data.holidays)) setHolidays(data.holidays)
        if (typeof data.today === 'string') setToday(data.today)
      })
      .catch(() => {
        if (active) setError('Gagal memuat daftar libur.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const tanggalPanjang = (d: string) =>
    new Intl.DateTimeFormat('id-ID', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    }).format(new Date(`${d}T00:00:00+07:00`))

  // Mengirim daftar baru ke server. true bila tersimpan; layar hanya berubah bila berhasil, jadi
  // kegagalan tak pernah meninggalkan tampilan yang berbeda dari yang berlaku.
  async function simpan(next: PickupHoliday[], pesanSukses: string): Promise<boolean> {
    setSaving(true)
    setError('')
    try {
      const res = await fetch('/api/settings/pickup-holidays', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holidays: next }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        holidays?: PickupHoliday[]
        dropped?: string[]
        error?: string
      }
      if (!res.ok) {
        setError(data.error ?? 'Gagal menyimpan daftar libur. Daftar tidak berubah.')
        return false
      }
      setHolidays(Array.isArray(data.holidays) ? data.holidays : next)
      const dibuang = data.dropped?.length ?? 0
      onSaved(dibuang > 0 ? `${pesanSukses} ${dibuang} tanggal yang sudah lewat dibuang.` : pesanSukses)
      return true
    } catch {
      setError('Gagal menyimpan — periksa koneksi lalu coba lagi. Daftar tidak berubah.')
      return false
    } finally {
      setSaving(false)
    }
  }

  async function tambah() {
    setError('')
    if (!date) {
      setError('Pilih tanggalnya dulu.')
      return
    }
    if (today && date < today) {
      setError('Tanggal sudah lewat — libur harus didaftarkan sebelum hari H.')
      return
    }
    if (holidays.some((h) => h.date === date)) {
      setError('Tanggal itu sudah ada di daftar.')
      return
    }
    if (holidays.length >= MAX_PICKUP_HOLIDAYS) {
      setError(`Maksimal ${MAX_PICKUP_HOLIDAYS} tanggal.`)
      return
    }
    const clean = label.trim().slice(0, PICKUP_HOLIDAY_LABEL_MAX)
    const next = [...holidays, clean ? { date, label: clean } : { date }].sort((a, b) =>
      a.date.localeCompare(b.date),
    )
    // Form baru dikosongkan setelah tersimpan — bila gagal, admin tak perlu mengetik ulang.
    if (await simpan(next, `Libur ${tanggalPanjang(date)} tersimpan.`)) {
      setDate('')
      setLabel('')
    }
  }

  function hapus(target: string) {
    void simpan(
      holidays.filter((h) => h.date !== target),
      `Libur ${tanggalPanjang(target)} dihapus.`,
    )
  }

  return (
    <SettingCard
      title="Hari Libur Penjemputan"
      description="Hari gudang tutup di luar hari Minggu. Pada tanggal ini kurir tidak dijadwalkan menjemput; pesanan yang masuk otomatis ikut penjemputan hari kerja berikutnya."
    >
      {/* Daftar tanggal */}
      <div className="mt-4">
        {loading ? (
          <p className="text-sm text-gray-500">Memuat…</p>
        ) : holidays.length === 0 ? (
          <p className="rounded-xl border border-dashed border-gray-300 px-3 py-4 text-center text-sm text-gray-500">
            Belum ada hari libur terdaftar. Minggu selalu libur tanpa perlu didaftarkan.
          </p>
        ) : (
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            {holidays.map((h) => (
              <li key={h.date} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                <CalendarOff className="h-4 w-4 flex-none text-gray-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-gray-900">{tanggalPanjang(h.date)}</p>
                  {h.label && <p className="truncate text-xs text-gray-500">{h.label}</p>}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => hapus(h.date)}
                    disabled={saving}
                    aria-label={`Hapus libur ${h.date}`}
                    className="rounded-lg p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Form tambah */}
      {canEdit && (
        <div className="mt-4 grid gap-2 sm:grid-cols-[160px_1fr_auto]">
          <input
            type="date"
            value={date}
            min={today || undefined}
            disabled={loading || saving}
            onChange={(e) => {
              setDate(e.target.value)
              setError('')
            }}
            aria-label="Tanggal libur"
            className="rounded-xl border border-gray-300 px-3 py-2.5 text-sm text-gray-900 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20 disabled:bg-gray-50 disabled:text-gray-500"
          />
          <input
            type="text"
            value={label}
            maxLength={PICKUP_HOLIDAY_LABEL_MAX}
            disabled={loading || saving}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !saving) {
                e.preventDefault()
                void tambah()
              }
            }}
            placeholder="Keterangan (opsional), mis. Idul Fitri"
            className="rounded-xl border border-gray-300 px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20 disabled:bg-gray-50 disabled:text-gray-500"
          />
          <button
            type="button"
            onClick={() => void tambah()}
            disabled={loading || saving}
            className="rounded-xl border border-brand-primary px-4 py-2.5 text-sm font-semibold text-brand-primary transition hover:bg-brand-primary/5 disabled:opacity-50"
          >
            {saving ? 'Menyimpan…' : 'Tambah'}
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-xs font-medium text-red-600">{error}</p>}

      <div className="mt-4 flex gap-2 rounded-xl bg-orange-50 px-3 py-2.5 text-xs leading-relaxed text-orange-700">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <div className="space-y-1">
          <p>
            Daftarkan <strong>sebelum hari H</strong>. Pesanan yang masuk pada tanggal libur
            otomatis mendapat jadwal jemput hari kerja pertama sesudahnya; pesanan sehari sebelum
            libur yang masuk sebelum batas pesanan hari itu (tab Jam Penjemputan) tetap dijemput
            hari itu.
          </p>
          <p>
            Setiap Tambah dan Hapus <strong>langsung tersimpan</strong> dan berlaku pada pesanan
            berikutnya. Booking yang <em>sudah terkirim</em> ke Mengantar sebelum libur didaftarkan
            tidak ditarik kembali — periksa kartu jadwal di halaman Pesanan.
          </p>
        </div>
      </div>
    </SettingCard>
  )
}
