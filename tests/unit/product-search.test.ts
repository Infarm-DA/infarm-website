import { describe, expect, it } from 'vitest'
import { catalogPath, cleanSearchTerm, searchProducts as cari } from '@/lib/product-search'
import { SEARCH_SYNONYMS } from '@/lib/search-synonyms'

const p = (name: string, category = 'garden-tools') => ({ name, category })
const searchProducts = (list: { name: string; category: string }[], term: string) => cari(list, term).products
const names = (list: { name: string }[]) => list.map((x) => x.name)

describe('searchProducts', () => {
  it('mendahulukan kata utuh; "tomat" di dalam "Otomatis" paling belakang', () => {
    const hasil = searchProducts(
      [
        p('Bottle Drip Irigasi Tetes, Siram Otomatis Tanaman Pot'),
        p('Ajir Penyangga Tanaman untuk Tomat dan Cabai'),
        p('Benih Tomat Cherry', 'benih-bca'),
        p('Tomat Siap Tanam', 'paket'),
      ],
      'Tomat',
    )
    expect(names(hasil)).toEqual([
      'Tomat Siap Tanam',
      'Benih Tomat Cherry',
      'Ajir Penyangga Tanaman untuk Tomat dan Cabai',
      'Bottle Drip Irigasi Tetes, Siram Otomatis Tanaman Pot',
    ])
  })

  it('memilih kemunculan terbaik bila kata muncul lebih dari sekali', () => {
    expect(names(searchProducts([p('Pot Bunga'), p('Spot Pot')], 'pot'))).toEqual(['Pot Bunga', 'Spot Pot'])
  })

  it('mencocokkan slug dan nama tampilan kategori, di bawah kecocokan nama', () => {
    const produk = [p('Sekop Mini'), p('Set Alat Berkebun Anak', 'paket')]
    expect(names(searchProducts(produk, 'alat berkebun'))).toEqual(['Set Alat Berkebun Anak', 'Sekop Mini'])
    expect(names(searchProducts(produk, 'garden tools'))).toEqual(['Sekop Mini'])
  })

  it('mempertahankan urutan asal bila sama cocoknya', () => {
    expect(names(searchProducts([p('NPK B'), p('NPK A')], 'npk'))).toEqual(['NPK B', 'NPK A'])
  })

  it('kata kosong atau tak dikenal = tanpa hasil', () => {
    expect(searchProducts([p('NPK')], '   ')).toEqual([])
    expect(searchProducts([p('NPK')], 'zzz')).toEqual([])
  })

  it('karakter khusus diperlakukan apa adanya, yang persis didahulukan', () => {
    expect(names(searchProducts([p('NPK 1 kg'), p('NPK 16-16-16 (1 kg)')], '(1 kg)'))).toEqual([
      'NPK 16-16-16 (1 kg)',
      'NPK 1 kg',
    ])
  })
})

describe('per kata', () => {
  const pupuk = p('Pupuk Organik Cair (POC) Cabai 500 ml', 'fertilizer')
  const padat = p('NPK Pupuk Padat 500 gram', 'fertilizer')

  it('semua kata wajib ada, urutan bebas', () => {
    expect(names(searchProducts([padat, pupuk], 'pupuk cair'))).toEqual([pupuk.name])
    expect(names(searchProducts([padat, pupuk], 'cabai pupuk'))).toEqual([pupuk.name])
    expect(searchProducts([padat, pupuk], 'pupuk kopi')).toEqual([])
  })

  it('angka harus utuh, dan boleh menempel pada satuannya', () => {
    const list = [p('Sekam 15 Liter'), p('Sekam 1 Liter')]
    expect(names(searchProducts(list, 'sekam 1 liter'))).toEqual(['Sekam 1 Liter'])
    expect(names(searchProducts([padat, pupuk], 'npk 500gr'))).toEqual([padat.name])
  })

  it('mengabaikan kata umum selama masih ada kata lain', () => {
    expect(names(searchProducts([padat, pupuk], 'pupuk untuk cabai'))).toEqual([pupuk.name])
    expect(names(searchProducts([p('Harga Spesial')], 'harga'))).toEqual(['Harga Spesial'])
  })

  it('kata yang disambung atau dipisah tetap ketemu', () => {
    expect(names(searchProducts([p('Nutrisi AB Mix Sayur')], 'abmix'))).toEqual(['Nutrisi AB Mix Sayur'])
    expect(names(searchProducts([p('Netpot Hitam 5 cm')], 'net pot'))).toEqual(['Netpot Hitam 5 cm'])
  })
})

describe('padanan kata', () => {
  it('kata asli didahulukan dari padanannya', () => {
    const list = [p('Paket Tanam Cabai'), p('Paket Perawatan Cabe')]
    expect(names(searchProducts(list, 'cabe'))).toEqual(['Paket Perawatan Cabe', 'Paket Tanam Cabai'])
  })

  it('"bibit" mendahulukan benih dari alat yang hanya menyebut bibit', () => {
    const list = [p('Pinset Semai, Pindah Bibit'), p('Benih Bayam', 'benih-bca')]
    expect(names(searchProducts(list, 'bibit'))).toEqual(['Benih Bayam', 'Pinset Semai, Pindah Bibit'])
  })

  it('berjalan satu arah dan daftarnya sahih', () => {
    expect(searchProducts([p('Tray Pembibitan Bibit')], 'benih')).toEqual([])
    for (const [kata, padanan] of Object.entries(SEARCH_SYNONYMS)) {
      expect(kata, kata).toMatch(/^\p{Ll}+$/u)
      expect(padanan, kata).not.toContain(kata)
      for (const isi of padanan) expect(isi, kata).toMatch(/^\p{Ll}+( \p{Ll}+)*$/u)
    }
  })
})

describe('salah ketik', () => {
  const list = [p('Pupuk Padat'), p('Rockwool Semai'), p('Kop Selang'), p('Nutrisi Hidroponik')]

  it('memperbaiki ejaan dan melaporkan kata yang dipakai', () => {
    expect(cari(list, 'pupukk')).toEqual({ products: [list[0]], correctedTerm: 'pupuk' })
    expect(cari(list, 'Rokcwool').correctedTerm).toBe('rockwool')
    expect(cari(list, 'nutrsi hidropnik').correctedTerm).toBe('nutrisi hidroponik')
  })

  it('tidak memperbaiki bila kata aslinya menemukan hasil', () => {
    expect(cari([...list, p('Pupukk Merek Aneh')], 'pupukk').correctedTerm).toBeNull()
  })

  it('tidak menebak kata lain yang kebetulan mirip', () => {
    for (const kata of ['kopi', 'sepatu', 'kap', '123']) {
      expect(cari(list, kata), kata).toEqual({ products: [], correctedTerm: null })
    }
  })
})

describe('cleanSearchTerm & catalogPath', () => {
  it('merapikan spasi dan membatasi panjang', () => {
    expect(cleanSearchTerm('  pupuk   Cabai ')).toBe('pupuk Cabai')
    expect(cleanSearchTerm(null)).toBe('')
    expect(cleanSearchTerm('a'.repeat(200))).toHaveLength(80)
  })

  it('menyusun alamat katalog', () => {
    expect(catalogPath({})).toBe('/products')
    expect(catalogPath({ term: 'pupuk & benih' })).toBe('/products?q=pupuk%20%26%20benih')
    expect(catalogPath({ categories: ['pot', 'bag'] })).toBe('/products?category=pot,bag')
    expect(catalogPath({ term: 'cabai', categories: ['paket'] })).toBe('/products?q=cabai&category=paket')
  })
})
