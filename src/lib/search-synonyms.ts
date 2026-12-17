// src/lib/search-synonyms.ts
// Padanan kata pencarian toko: kata yang DIKETIK pembeli → kata yang tertulis di nama produk.
// Sumber tunggal, boleh ditambah kapan saja (masukan tim Sales atau kata ber-hasil 0 di GA4).
//
// Aturan mengisi:
// - Satu arah. "bibit" menemukan "benih", tapi "benih" tidak ikut menampilkan produk "bibit".
//   Kalau perlu dua arah, tulis dua baris.
// - Kunci = SATU kata, huruf kecil. Nilainya boleh beberapa kata ("pupuk organik cair").
// - Hanya kata yang benar-benar berarti sama. Padanan yang longgar membuat hasil melebar.
// - Salah ketik biasa ("pupukk") dan spasi ("abmix" / "net pot") tak perlu ditulis, sudah ditangani
//   product-search.ts.

export const SEARCH_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  // Tanaman
  cabe: ['cabai'],
  cabai: ['cabe'],
  lombok: ['cabai', 'cabe'],
  chili: ['cabai', 'cabe'],
  terung: ['terong'],
  eggplant: ['terong'],
  ketimun: ['timun'],
  mentimun: ['timun'],
  cucumber: ['timun'],
  lettuce: ['selada'],
  spinach: ['bayam'],
  bayem: ['bayam'],
  pakcoy: ['pokcoy'],
  pokcoy: ['pakcoy'],
  pakchoy: ['pakcoy', 'pokcoy'],
  caisin: ['caisim'],
  pare: ['paria'],
  paria: ['pare'],
  gambas: ['oyong'],
  oyong: ['gambas'],
  stroberi: ['strawberry'],
  strawberi: ['strawberry'],
  watermelon: ['semangka'],
  corn: ['jagung'],

  // Benih, pupuk & media
  bibit: ['benih'],
  biji: ['benih'],
  seed: ['benih'],
  seeds: ['benih'],
  pupuk: ['poc'],
  cair: ['poc'],
  poc: ['pupuk organik cair'],
  fertilizer: ['pupuk', 'nutrisi'],
  kotoran: ['kohe', 'kandang'],
  zpt: ['perangsang', 'hormon'],
  cocopit: ['cocopeat'],
  cocopet: ['cocopeat'],
  hydrogel: ['hidrogel'],
  hydroponic: ['hidroponik'],
  hidroponic: ['hidroponik'],

  // Hama & penyakit
  obat: ['pembasmi', 'pestisida'],
  insektisida: ['pestisida'],
  pestisida: ['insektisida'],

  // Alat & wadah
  polibag: ['polybag'],
  polibek: ['polybag'],
  polybek: ['polybag'],
  vas: ['pot'],
  semprotan: ['sprayer', 'spray'],
  sprayer: ['semprotan', 'spray'],
  skop: ['sekop'],
  cetok: ['sekop'],

  // Satuan
  gr: ['gram'],
  g: ['gram'],
  kilo: ['kg'],
  kilogram: ['kg'],
  ltr: ['liter'],
  lt: ['liter'],
  l: ['liter'],
}

// Kata yang tak menggambarkan produk ("pupuk untuk cabai", "jual benih murah"). Dibuang dari
// kata kunci selama masih ada kata lain.
export const SEARCH_STOPWORDS: ReadonlySet<string> = new Set([
  'untuk', 'utk', 'buat', 'dan', 'yang', 'yg', 'di', 'dengan', 'jual', 'beli', 'harga', 'murah', 'infarm',
])
