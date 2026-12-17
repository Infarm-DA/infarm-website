// src/lib/product-search.ts
// Pencocokan & pengurutan hasil pencarian produk toko. Fungsi MURNI, dipakai bersama oleh saran di
// header (/api/products/search) dan halaman hasil (/products?q=…) supaya keduanya selalu sepakat.
//
// Urutan usaha, dari yang paling tepat:
//   1. Kata kunci apa adanya ("benih cabai").
//   2. Per kata: SEMUA kata harus ada, urutan bebas ("pupuk cair" → "Pupuk Organik Cair").
//   3. Padanan kata (search-synonyms.ts: "cabe" → "cabai").
//   4. Perbaikan salah ketik, HANYA bila 1–3 tak menemukan apa pun. Pemanggil wajib memberi tahu
//      pembeli lewat `correctedTerm`.

import { getCategoryLabel } from '@/lib/data/categories'
import { SEARCH_STOPWORDS, SEARCH_SYNONYMS } from '@/lib/search-synonyms'

type SearchableProduct = { name: string; category: string }

export type ProductSearchResult<T> = {
  products: T[]
  /** Kata kunci hasil perbaikan ejaan, atau null bila kata asli dipakai apa adanya. */
  correctedTerm: string | null
}

// Batas panjang kata kunci dari URL — cukup untuk nama produk, mencegah URL aneh memenuhi judul.
const MAX_TERM_LENGTH = 80

// Kata kunci siap pakai untuk ditampilkan: spasi dirapikan, huruf besar/kecil dipertahankan.
export function cleanSearchTerm(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TERM_LENGTH).trim()
}

const isWordChar = (ch: string | undefined) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch)

// Huruf dan angka dipisah, jadi "500gram" = "500 gram" dan tanda baca diabaikan.
const toWords = (text: string): string[] => text.toLowerCase().match(/\p{L}+|\p{N}+/gu) ?? []

// === Indeks teks produk ===

type ProductIndex<T> = {
  product: T
  name: string // huruf kecil, untuk pencocokan apa adanya
  category: string
  words: string[]
  text: string // " kata kata kata " — spasi di kedua ujung menandai batas kata
  categoryText: string
}

const toText = (words: readonly string[]) => ` ${words.join(' ')} `

function indexProduct<T extends SearchableProduct>(product: T): ProductIndex<T> {
  // Slug ("garden-tools") DAN nama tampilan ("Alat Berkebun") — slug tak lagi sama dengan nama yang
  // dilihat pembeli sejak 2026-12-03.
  const category = `${product.category.replace(/-/g, ' ')} | ${getCategoryLabel(product.category) ?? ''}`.toLowerCase()
  const words = toWords(product.name)
  return {
    product,
    name: product.name.toLowerCase(),
    category,
    words,
    text: toText(words),
    categoryText: toText(toWords(category)),
  }
}

// === Tingkat kecocokan (kecil = lebih cocok) ===

const TIER = {
  startsWith: 0, // nama diawali kata kunci
  wholeWord: 1, // kata kunci utuh di dalam nama
  wordStart: 2, // kata kunci = awal sebuah kata
  allWords: 3, // semua kata ada, terpisah-pisah
  synonym: 4, // sebagian kata cocok lewat padanan
  inside: 5, // hanya potongan di tengah kata ("tomat" di "Otomatis")
  category: 6, // sebagian atau seluruhnya hanya cocok di kategori
} as const

type Rank = { tier: number; position: number }

function phraseRank(name: string, term: string): Rank | null {
  let best: Rank | null = null
  for (let at = name.indexOf(term); at !== -1; at = name.indexOf(term, at + 1)) {
    const startsWord = !isWordChar(name[at - 1])
    const endsWord = !isWordChar(name[at + term.length])
    const tier = !startsWord ? TIER.inside : !endsWord ? TIER.wordStart : at === 0 ? TIER.startsWith : TIER.wholeWord
    if (!best || tier < best.tier) best = { tier, position: at }
  }
  return best
}

// Posisi sebuah kata di teks, atau -1. Angka dan kata ≤ 2 huruf harus UTUH: "1 liter" bukan
// "15 liter", "ab" bukan "abu". Selebihnya cukup awal kata ("hidro" → "hidroponik").
function findWord(text: string, word: string): number {
  const whole = word.length <= 2 || /^\p{N}/u.test(word)
  return text.indexOf(whole ? ` ${word} ` : ` ${word}`)
}

// Satu kata yang di nama produk ditulis terpisah: "abmix" → "AB Mix".
function findJoinedWord(entry: ProductIndex<unknown>, word: string): number {
  if (word.length < 4) return -1
  const at = entry.words.findIndex((w, i) => i > 0 && entry.words[i - 1] + w === word)
  return at === -1 ? -1 : entry.text.indexOf(` ${entry.words[at - 1]} ${entry.words[at]} `)
}

function wordsRank(entry: ProductIndex<unknown>, words: readonly string[]): Rank | null {
  let tier: number = TIER.allWords
  let position = Infinity
  for (const word of words) {
    let at = findWord(entry.text, word)
    if (at === -1) at = findJoinedWord(entry, word)
    if (at === -1) {
      for (const alternative of SEARCH_SYNONYMS[word] ?? []) {
        at = findWord(entry.text, alternative)
        if (at !== -1) break
      }
      // Nama yang DIAWALI padanannya adalah barangnya sendiri ("bibit" → "Benih …"), jadi didahulukan
      // dari produk yang hanya menyebut kata itu di tengah nama ("Pinset … Pindah Bibit").
      if (at === 0 && words.length === 1) return { tier: TIER.wholeWord, position: 0 }
      if (at !== -1) tier = Math.max(tier, TIER.synonym)
    }
    if (at === -1) {
      if (findWord(entry.categoryText, word) === -1) return null
      tier = TIER.category
      continue
    }
    position = Math.min(position, at)
  }
  // Semua kata hanya cocok di kategori → tetap sah, tapi tak punya posisi di nama
  return { tier, position: position === Infinity ? 0 : position }
}

const isBetter = (a: Rank, b: Rank | null) =>
  !b || a.tier < b.tier || (a.tier === b.tier && a.position < b.position)

// === Pencarian ===

function findProducts<T>(index: readonly ProductIndex<T>[], term: string): T[] {
  const allWords = toWords(term)
  const meaningful = allWords.filter((w) => !SEARCH_STOPWORDS.has(w))
  const words = [...new Set(meaningful.length ? meaningful : allWords)]
  // Dua kata yang di nama produk disambung: "net pot" → "netpot"
  const variants = [words, ...words.slice(1).map((w, i) => [...words.slice(0, i), words[i] + w, ...words.slice(i + 2)])]

  return index
    .flatMap((entry) => {
      let best = phraseRank(entry.name, term)
      if (!best && entry.category.includes(term)) best = { tier: TIER.category, position: 0 }
      for (const variant of variants) {
        const rank = variant.length ? wordsRank(entry, variant) : null
        if (rank && isBetter(rank, best)) best = rank
      }
      return best ? [{ product: entry.product, rank: best }] : []
    })
    .sort((a, b) => a.rank.tier - b.rank.tier || a.rank.position - b.rank.position)
    .map(({ product }) => product)
}

// Jarak ejaan (Damerau–Levenshtein): huruf kurang, lebih, keliru, atau tertukar tempat = 1.
// Berhenti lebih awal begitu pasti melewati `max`.
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let beforePrevious: number[] = []
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, beforePrevious[j - 2] + 1)
      }
      current[j] = value
    }
    if (Math.min(...current) > max) return max + 1
    beforePrevious = previous
    previous = current
  }
  return previous[b.length]
}

// Mengganti kata yang tak dikenal toko dengan kata terdekat di nama produk. null = tak ada
// perbaikan yang meyakinkan. Sengaja ketat: kata pendek mudah "diperbaiki" menjadi barang lain
// ("kopi" → "kop"), dan hasil yang keliru lebih buruk daripada halaman "tidak ditemukan".
function correctTerm(index: readonly ProductIndex<unknown>[], term: string): string | null {
  const frequency = new Map<string, number>()
  for (const entry of index) {
    for (const word of new Set([...entry.words, ...toWords(entry.categoryText)])) {
      if (word.length >= 5) frequency.set(word, (frequency.get(word) ?? 0) + 1)
    }
  }
  for (const word of Object.keys(SEARCH_SYNONYMS)) {
    if (word.length >= 5 && !frequency.has(word)) frequency.set(word, 0)
  }

  let changed = false
  const corrected: string[] = []
  for (const word of toWords(term)) {
    const known = SEARCH_STOPWORDS.has(word) || index.some((entry) => wordsRank(entry, [word]))
    if (known) {
      corrected.push(word)
      continue
    }
    if (word.length < 4 || /^\p{N}/u.test(word)) return null
    const max = word.length >= 8 ? 2 : 1
    let best: { word: string; distance: number; count: number } | null = null
    for (const [candidate, count] of frequency) {
      if (candidate[0] !== word[0]) continue
      const distance = editDistance(word, candidate, best ? best.distance : max)
      if (distance > max) continue
      if (!best || distance < best.distance || (distance === best.distance && count > best.count)) {
        best = { word: candidate, distance, count }
      }
    }
    if (!best) return null
    corrected.push(best.word)
    changed = true
  }
  return changed ? corrected.join(' ') : null
}

// Produk yang cocok dengan kata kunci, paling sesuai lebih dulu. Dalam tingkat yang sama, kata yang
// muncul lebih awal di nama didahulukan; sisanya mengikuti urutan asal. Kata kosong = tanpa hasil.
export function searchProducts<T extends SearchableProduct>(
  products: readonly T[],
  rawTerm: string,
): ProductSearchResult<T> {
  const term = cleanSearchTerm(rawTerm).toLowerCase()
  if (!term) return { products: [], correctedTerm: null }

  const index = products.map(indexProduct)
  const found = findProducts(index, term)
  if (found.length) return { products: found, correctedTerm: null }

  const correctedTerm = correctTerm(index, term)
  const corrected = correctedTerm ? findProducts(index, correctedTerm) : []
  return corrected.length ? { products: corrected, correctedTerm } : { products: [], correctedTerm: null }
}

// Alamat halaman katalog dengan kata kunci dan/atau kategori aktif. Koma antar kategori dibiarkan
// apa adanya supaya bentuk URL kategori yang sudah dibagikan tetap sama.
export function catalogPath({ term = '', categories = [] }: { term?: string; categories?: readonly string[] }): string {
  const params: string[] = []
  const q = cleanSearchTerm(term)
  if (q) params.push(`q=${encodeURIComponent(q)}`)
  if (categories.length) params.push(`category=${categories.join(',')}`)
  return params.length ? `/products?${params.join('&')}` : '/products'
}
