import { describe, expect, it } from 'vitest'
import { catalogPath, cleanSearchTerm, searchProducts } from '@/lib/product-search'

const p = (name: string, category = 'garden-tools') => ({ name, category })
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

  it('karakter khusus diperlakukan apa adanya, bukan pola regex', () => {
    expect(names(searchProducts([p('NPK 16-16-16 (1 kg)'), p('NPK 1 kg')], '(1 kg)'))).toEqual(['NPK 16-16-16 (1 kg)'])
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
