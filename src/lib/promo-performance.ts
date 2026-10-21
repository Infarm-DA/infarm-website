// src/lib/promo-performance.ts
// Hitungan "Performa Promo" di halaman OMS Promosi — fungsi MURNI (tanpa DB) supaya aturannya bisa
// diuji. Baris mentahnya dibaca getPromoPerformance (lib/mock-db/promotions.ts).
//
// ── Aturan hitung (keputusan pemilik 2026-10-21, mengikuti Performa Paket) ──
// 1. Hanya pesanan LUNAS yang tidak dibatalkan. Berbeda SENGAJA dari kolom Kuota (usage_count),
//    yang ikut menghitung pesanan belum dibayar supaya kuota terakhir tak bisa direbut dua orang.
// 2. Omzet pesanan = nilai barang yang dibayar, TANPA ongkir: jumlah_total − ongkos_kirim +
//    ongkos_kirim_ditanggung (= subtotal − diskon). Pesanan lama tanpa kolom ongkir → jumlah_total.
// 3. Biaya promo = `value` di snapshot orders.promo_terpakai: potongan diskon, ongkir yang
//    ditanggung, atau nilai hadiah. Nilai hadiah memakai HARGA JUAL (sistem tak menyimpan HPP), jadi
//    biaya sebenarnya bagi toko lebih kecil dari angka ini.
// 4. Satu pesanan bisa memakai dua promo (mis. diskon + gratis ongkir): omzetnya masuk ke KEDUA
//    promo. Karena itu omzet antar-promo TIDAK BOLEH dijumlahkan — ringkasan memakai jumlah pesanan
//    unik, bukan jumlah per baris. Biaya boleh dijumlahkan: tiap promo punya biayanya sendiri.
// 5. Pembeli baru = pesanan itu adalah pesanan Lunas PERTAMA dari email tersebut, sepanjang masa
//    (bukan hanya dalam periode). Email dibandingkan tanpa beda huruf besar/kecil & spasi.
//
// Catatan data: snapshot promo_terpakai ada sejak 2026-09-07 (diskon & gratis ongkir) dan PR #37
// (hadiah). Hadiah di pesanan sebelum itu hanya tercatat di order_items.promotion_id dan tak ikut
// dihitung di sini.

export type PromoSaleOrder = {
  orderId: string
  email: string | null
  createdAt: string // ISO
  omzet: number // nilai barang tanpa ongkir (aturan 2)
  promos: { id: string; name: string; type: string; value: number }[]
}

export type PromoDefinition = { id: string; name: string; type: string; isActive: boolean }

export type PromoPerformance = {
  promoId: string
  name: string
  type: string
  exists: boolean // false = promonya sudah dihapus, riwayatnya tetap dilaporkan
  isActive: boolean
  pesanan: number
  omzet: number
  biaya: number
  rasioBiaya: number | null // biaya ÷ omzet dalam persen (1 desimal); null bila omzet 0
  rataBelanja: number | null // omzet ÷ pesanan; null bila 0 pesanan
  pembeliBaru: number
  terakhirDipakai: string | null
}

export type PromoPerformanceSummary = {
  promos: PromoPerformance[]
  pesananDenganPromo: number // pesanan unik yang memakai ≥ 1 promo
  totalBiaya: number
  // Pembanding "rata-rata belanja": pesanan TANPA promo di periode yang sama.
  pesananTanpaPromo: number
  rataBelanjaTanpaPromo: number | null
}

export type PromoRange = { dari?: string; sampai?: string } // YYYY-MM-DD WIB, inklusif

function inRange(iso: string, range: PromoRange): boolean {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return false
  if (range.dari && t < Date.parse(`${range.dari}T00:00:00+07:00`)) return false
  if (range.sampai && t > Date.parse(`${range.sampai}T23:59:59.999+07:00`)) return false
  return true
}

const normEmail = (e: string | null) => (e ?? '').trim().toLowerCase()

// Kunci promo: id snapshot; nama sebagai cadangan untuk entri lama tanpa id.
const keyOf = (p: { id: string; name: string }) => p.id || `nama:${p.name}`

// `orders` = SEMUA pesanan Lunas yang tidak dibatalkan, sepanjang masa (pembeli baru butuh riwayat
// penuh); penyaringan periode dilakukan di sini.
export function aggregatePromoPerformance(input: {
  orders: PromoSaleOrder[]
  promos: PromoDefinition[]
  range?: PromoRange
}): PromoPerformanceSummary {
  const range = input.range ?? {}

  // Pesanan pertama tiap email (sepanjang masa). Seri waktu → orderId terkecil, supaya stabil.
  const firstByEmail = new Map<string, PromoSaleOrder>()
  for (const o of input.orders) {
    const e = normEmail(o.email)
    if (!e) continue
    const cur = firstByEmail.get(e)
    if (!cur || o.createdAt < cur.createdAt || (o.createdAt === cur.createdAt && o.orderId < cur.orderId)) {
      firstByEmail.set(e, o)
    }
  }
  const isNewBuyer = (o: PromoSaleOrder) => {
    const e = normEmail(o.email)
    return Boolean(e) && firstByEmail.get(e)?.orderId === o.orderId
  }

  type Acc = Omit<PromoPerformance, 'rasioBiaya' | 'rataBelanja'>
  const acc = new Map<string, Acc>()
  for (const d of input.promos) {
    acc.set(d.id, {
      promoId: d.id,
      name: d.name,
      type: d.type,
      exists: true,
      isActive: d.isActive,
      pesanan: 0,
      omzet: 0,
      biaya: 0,
      pembeliBaru: 0,
      terakhirDipakai: null,
    })
  }

  let pesananDenganPromo = 0
  let totalBiaya = 0
  let pesananTanpaPromo = 0
  let omzetTanpaPromo = 0

  for (const o of input.orders) {
    if (!inRange(o.createdAt, range)) continue
    if (o.promos.length === 0) {
      pesananTanpaPromo++
      omzetTanpaPromo += o.omzet
      continue
    }
    pesananDenganPromo++
    const baru = isNewBuyer(o)
    // Satu promo tercatat dua kali di pesanan yang sama (tak seharusnya terjadi) tetap dihitung
    // satu pesanan; biayanya dijumlahkan.
    const seen = new Set<string>()
    for (const p of o.promos) {
      const key = keyOf(p)
      let a = acc.get(key)
      if (!a) {
        a = {
          promoId: key,
          name: p.name,
          type: p.type,
          exists: false,
          isActive: false,
          pesanan: 0,
          omzet: 0,
          biaya: 0,
          pembeliBaru: 0,
          terakhirDipakai: null,
        }
        acc.set(key, a)
      }
      a.biaya += p.value
      totalBiaya += p.value
      if (seen.has(key)) continue
      seen.add(key)
      a.pesanan++
      a.omzet += o.omzet
      if (baru) a.pembeliBaru++
      if (!a.terakhirDipakai || o.createdAt > a.terakhirDipakai) a.terakhirDipakai = o.createdAt
    }
  }

  const promos = [...acc.values()]
    // Promo terhapus hanya tampil bila punya pemakaian di periode ini.
    .filter((a) => a.exists || a.pesanan > 0)
    .map(
      (a): PromoPerformance => ({
        ...a,
        rasioBiaya: a.omzet > 0 ? Math.round((a.biaya / a.omzet) * 1000) / 10 : null,
        rataBelanja: a.pesanan > 0 ? Math.round(a.omzet / a.pesanan) : null,
      }),
    )
    .sort((x, y) => y.pesanan - x.pesanan || y.omzet - x.omzet || x.name.localeCompare(y.name))

  return {
    promos,
    pesananDenganPromo,
    totalBiaya,
    pesananTanpaPromo,
    rataBelanjaTanpaPromo: pesananTanpaPromo > 0 ? Math.round(omzetTanpaPromo / pesananTanpaPromo) : null,
  }
}
