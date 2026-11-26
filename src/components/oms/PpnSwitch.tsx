'use client'

// src/components/oms/PpnSwitch.tsx
// Switch "Kena PPN" di form Tambah Produk & Edit Produk OMS (masukan tim FAT 26 Nov 2026).
// Penanda ini HANYA dibaca ekspor CSV Pesanan untuk menghitung kolom PPN — harga jual di toko sudah
// termasuk PPN dan tidak berubah karenanya (lihat lib/ppn.ts).

type Props = {
  checked: boolean
  onChange: (next: boolean) => void
  id?: string
}

// Switch aksesibel (role="switch") dengan keterangan singkat di bawahnya.
export default function PpnSwitch({ checked, onChange, id = 'kena-ppn' }: Props) {
  return (
    <div>
      <div className="flex items-center gap-3">
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className={`relative inline-flex h-6 w-11 flex-none items-center rounded-full transition ${
            checked ? 'bg-brand-primary' : 'bg-gray-300'
          }`}
        >
          <span
            className={`inline-block h-5 w-5 rounded-full bg-white shadow transition ${
              checked ? 'translate-x-5' : 'translate-x-0.5'
            }`}
          />
        </button>
        <label htmlFor={id} className="cursor-pointer text-sm font-medium text-gray-700">
          Kena PPN
        </label>
      </div>
      <p className="mt-1 text-xs text-gray-400">
        {checked
          ? 'Harga jual sudah termasuk PPN 11%. Ekspor Pesanan menampilkan PPN-nya per produk.'
          : 'Produk ini tidak dikenai PPN. Harga di toko tidak berubah apa pun pilihannya.'}
      </p>
    </div>
  )
}
