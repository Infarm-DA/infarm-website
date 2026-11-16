'use client'

// src/components/oms/pengaturan/SettingCard.tsx
// Kerangka kartu & tombol simpan yang dipakai semua seksi Pengaturan OMS.
// Dipecah dari src/app/oms/dashboard/pengaturan/page.tsx (audit PR 7, 16 Nov 2026) — isi tak berubah.



// === Kerangka kartu bersama ===

export function SettingCard({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <div className="max-w-2xl rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <h2 className="text-base font-bold text-gray-900">{title}</h2>
      <p className="mt-1 text-sm leading-relaxed text-gray-500">{description}</p>
      {children}
    </div>
  )
}

export function SaveButton({
  saving,
  disabled,
  onClick,
}: {
  saving: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="mt-5 rounded-xl bg-brand-primary px-5 py-2.5 text-sm font-bold text-white transition hover:brightness-90 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {saving ? 'Menyimpan…' : 'Simpan Perubahan'}
    </button>
  )
}
