// src/app/(store)/business-partnership/page.tsx
// Halaman Business & Partnership — landing page kemitraan: Reseller/Mitra dan Corporate/
// Pembelian Partai Besar, ditutup kontak tim sales. Server Component statis (tanpa data DB), dibuka dari
// footer beranda.

import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowRight,
  Award,
  BadgeCheck,
  ClipboardList,
  FileText,
  Handshake,
  Megaphone,
  Tags,
} from 'lucide-react'
import WhatsAppIcon from '@/components/ui/WhatsAppIcon'
import Footer from '@/components/home/Footer'
import { CATEGORY_IMAGES } from '@/lib/home-images'
import { PARTNER_GALLERY } from '@/lib/data/partner-gallery'
import PartnerGallerySlider from '@/components/business/PartnerGallerySlider'
import {
  SALES_PHONES,
  salesPhoneLinks,
} from '@/lib/data/business-contact'
import { WHATSAPP_CS_LINK } from '@/lib/data/contact'

export const metadata: Metadata = {
  title: 'Business & Partnership — infarm',
  description:
    'Bermitra dengan infarm: program reseller, kebutuhan corporate, dan pembelian partai besar pupuk, benih, dan perlengkapan berkebun bersertifikat.',
  alternates: { canonical: '/business-partnership' },
}

// === Konten ===

// Satu keuntungan di dalam kartu; ikonnya mewakili isi kalimatnya
type SegmentPoint = { Icon: LucideIcon; title: string; desc: string }

// Dua jalur kemitraan (kartu informasi, tanpa tautan — permintaan 7 Des 2026). Rincian program
// reseller dilebur ke kartu Reseller; section terpisahnya dihapus, dan
// Corporate digabung dengan Pembelian Partai Besar (8 Des 2026).
const SEGMENTS: {
  title: string
  photo: string // latar kepala kartu
  photoPosition: string // bagian foto yang dipertahankan saat dipotong object-cover
  desc: string
  points: SegmentPoint[]
}[] = [
  {
    title: 'Reseller/Mitra',
    photo: '/images/mitra/toko-mitra-latar-v6.webp',
    photoPosition: 'object-center', // foto toko mitra + sisi latar buram, agar papan nama & rak sama-sama terlihat
    desc: 'Untuk toko pertanian, florist, nursery, komunitas berkebun, dan penjual online',
    points: [
      { Icon: Tags, title: 'Harga khusus mitra', desc: 'Membuka peluang kerja sama bagi reseller dan mitra' },
      { Icon: BadgeCheck, title: 'Produk lengkap bersertifikat', desc: 'Produk resmi berizin edar' },
      { Icon: Award, title: 'Brand yang sudah dikenal', desc: 'Brand Choice Awards 2025 dan dikenal lebih dari 1,6 juta pengikut' },
      { Icon: Megaphone, title: 'Dukungan penjualan', desc: 'Materi promosi siap pakai dan pendampingan tim ahli' },
    ],
  },
  {
    title: 'Corporate/Pembelian Partai Besar',
    photo: '/images/mitra/jumbo-bag-latar-v3.webp',
    photoPosition: 'object-bottom',
    desc: 'Memenuhi kebutuhan revitalisasi lahan, program berkebun perusahaan, instansi, dan sekolah',
    points: [
      { Icon: Handshake, title: 'Harga negotiable', desc: 'Penawaran harga bisa didiskusikan langsung dengan tim kami' },
      { Icon: FileText, title: 'Dokumen pengadaan lengkap', desc: 'Memastikan produk yang diterima buyer aman' },
      { Icon: BadgeCheck, title: 'Produk bersertifikat', desc: 'Produk resmi berizin edar' },
      { Icon: ClipboardList, title: 'Produk Custom', desc: 'Jenis, spesifikasi, hingga jumlah menyesuaikan kebutuhan dan permintaan Anda' },
    ],
  },
]

// Foto kolase hero: empat kategori yang paling mewakili produk mitra
const HERO_COLLAGE: { slug: keyof typeof CATEGORY_IMAGES; label: string }[] = [
  { slug: 'fertilizer', label: 'Pupuk' },
  { slug: 'benih-bca', label: 'Benih' },
  { slug: 'media-tanam', label: 'Media Tanam' },
  { slug: 'hidroponik', label: 'Hidroponik' },
]

// Menampilkan landing page Business & Partnership.
export default function BusinessPartnershipPage() {
  const phones = SALES_PHONES.map((p) => ({ label: p.label, links: salesPhoneLinks(p.nomor) }))
  // CTA utama menuju WhatsApp sales pertama yang terisi; belum ada → ke bagian kontak.
  const primaryWa = phones.find((p) => p.links)?.links?.wa ?? null

  return (
    <main className="flex flex-1 flex-col bg-brand-surface">
      {/* === Hero === */}
      <section className="relative isolate overflow-hidden bg-brand-dark text-white">
        {/* Lapisan dekoratif: gradasi + lingkaran cahaya */}
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-gradient-to-br from-brand-dark via-brand-primary to-brand-primary"
        />
        <div aria-hidden className="absolute -top-24 -right-24 -z-10 h-80 w-80 rounded-full bg-brand-light/20 blur-3xl" />
        <div aria-hidden className="absolute -bottom-32 -left-20 -z-10 h-96 w-96 rounded-full bg-black/20 blur-3xl" />

        <div className="mx-auto grid w-full max-w-6xl items-center gap-10 px-4 pt-24 pb-14 sm:px-6 sm:pt-28 lg:grid-cols-2 lg:px-8 lg:pb-20">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider backdrop-blur">
              <Handshake className="h-4 w-4" aria-hidden />
              Business &amp; Partnership
            </span>
            <h1 className="mt-4 font-heading text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl">
              Tumbuh Bersama infarm
            </h1>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-white/90 sm:text-lg">
              Kami melayani <strong>reseller/mitra</strong>, <strong>corporate</strong>, dan{' '}
              <strong>pembelian dalam jumlah besar</strong> dengan produk berkebun bersertifikat,
              harga khusus mitra, dan pendampingan langsung dari tim ahli.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a
                href={primaryWa ?? '#kontak'}
                target={primaryWa ? '_blank' : undefined}
                rel={primaryWa ? 'noopener noreferrer' : undefined}
                className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-heading text-sm font-bold text-brand-primary shadow-lg transition hover:brightness-95 active:scale-[0.98]"
              >
                Hubungi kami
                <ArrowRight className="h-4 w-4" aria-hidden />
              </a>
              <Link
                href="/products"
                className="inline-flex items-center gap-2 rounded-full border border-white/60 px-6 py-3 font-heading text-sm font-bold text-white transition hover:bg-white/10"
              >
                Lihat Produk
              </Link>
            </div>
          </div>

          {/* Kolase foto kategori */}
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {HERO_COLLAGE.map((item, i) => {
              const src = CATEGORY_IMAGES[item.slug]
              return (
                <div
                  key={item.slug}
                  className={`relative aspect-[4/3] overflow-hidden rounded-2xl bg-white/10 shadow-xl ring-1 ring-white/20 ${
                    i % 2 === 1 ? 'translate-y-4 sm:translate-y-6' : ''
                  }`}
                >
                  {src && (
                    <Image src={src} alt="" fill sizes="(min-width: 1024px) 280px, 45vw" className="object-cover" />
                  )}
                  <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                  <span className="absolute bottom-2 left-3 text-sm font-bold drop-shadow">{item.label}</span>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* === Dua jalur kemitraan === */}
      <section className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <SectionHeading title="Jenis Kemitraan" />
        <ul className="mx-auto mt-10 grid max-w-4xl gap-5 md:grid-cols-2">
          {SEGMENTS.map((s) => (
            <li key={s.title}>
              <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-brand-light/60 bg-white shadow-sm">
                {/* Kepala kartu berlatar foto yang dipudarkan (8 Des 2026; Reseller = foto toko mitra, 9 Des) */}
                {/* pt-22 = ruang bekas lencana ikon (48px + jarak 16px) agar tinggi kepala kartu tetap seperti semula */}
                <div className="relative border-b border-brand-light/60 p-6 pt-22 pb-5">
                  <Image
                    src={s.photo}
                    alt=""
                    fill
                    sizes="(min-width: 768px) 880px, 100vw"
                    className={`object-cover ${s.photoPosition} opacity-55`}
                  />
                  <div className="relative [text-shadow:0_0_3px_white,0_0_6px_white,0_0_10px_white]">
                    <h3 className="text-xl font-bold text-zinc-900">{s.title}</h3>
                    {/* Tinggi minimum agar daftar kedua kartu mulai di garis yang sama */}
                    <p className="mt-2 text-sm leading-relaxed font-semibold text-zinc-900 md:min-h-12">{s.desc}</p>
                  </div>
                </div>
                <ul className="space-y-4 p-6 pt-5">
                  {s.points.map((p) => (
                    <li key={p.title} className="flex items-start gap-3">
                      <IconBadge Icon={p.Icon} small />
                      <div>
                        <h4 className="text-sm font-bold text-zinc-900">{p.title}</h4>
                        <p className="mt-0.5 text-sm leading-snug text-zinc-600">{p.desc}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* === Dokumentasi kemitraan === (menggantikan "Produk yang tersedia untuk mitra", 4 Des 2026) */}
      <section className="bg-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
          <SectionHeading title="Dokumentasi" />
          <div className="mt-10">
            <PartnerGallerySlider items={PARTNER_GALLERY} />
          </div>
        </div>
      </section>

      {/* === Hubungi tim kami === (paling bawah, setelah Dokumentasi, sebelum footer — 4 Des 2026; latar hijau muda) */}
      <section id="kontak" className="scroll-mt-20 bg-brand-light/30">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
          <SectionHeading title="Hubungi Tim Kami" />

          {/* Tanpa kartu: nama admin, nomor, lalu logo WhatsApp sebagai tombolnya (8 Des 2026) */}
          <ul className="mt-10 flex flex-col items-center justify-center gap-10 sm:flex-row sm:items-start sm:gap-24">
            {phones.map((p) => (
              <li key={p.label} className="flex flex-col items-center text-center text-zinc-900">
                <p className="text-base font-semibold text-zinc-600">{p.label}</p>
                {p.links ? (
                  <>
                    <p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl">{p.links.tampil}</p>
                    <a
                      href={p.links.wa}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`WhatsApp ${p.label}`}
                      className="mt-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#25D366] text-white shadow-md transition hover:brightness-95 active:scale-95"
                    >
                      <WhatsAppIcon size={32} />
                    </a>
                  </>
                ) : (
                  <p className="mt-1 text-base font-semibold text-zinc-500 sm:text-lg">Segera tersedia</p>
                )}
              </li>
            ))}
          </ul>

          {/* Selama nomor sales belum diisi, calon mitra tetap punya jalan: WhatsApp CS. */}
          {!primaryWa && (
            <p className="mt-8 text-center text-sm text-zinc-700">
              Sementara itu, Anda bisa menghubungi{' '}
              <a href={WHATSAPP_CS_LINK} target="_blank" rel="noopener noreferrer" className="font-bold text-brand-primary underline underline-offset-2">
                WhatsApp CS infarm
              </a>
              .
            </p>
          )}
        </div>
      </section>

      {/* Achievements & Bersertifikat sengaja tak ditampilkan di halaman ini (permintaan 4 Des 2026) */}
      <Footer showAchievements={false} />
    </main>
  )
}

// === Sub-komponen ===

// Judul section: satu baris hijau, rata tengah
function SectionHeading({ title }: { title: string }) {
  return (
    <h2 className="text-center text-2xl font-extrabold text-brand-primary sm:text-3xl">{title}</h2>
  )
}

// Ikon dalam lingkaran hijau muda — motif visual yang diulang di seluruh halaman
function IconBadge({ Icon, small = false }: { Icon: LucideIcon; small?: boolean }) {
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-xl bg-brand-primary/10 text-brand-primary ${
        small ? 'h-10 w-10' : 'h-12 w-12'
      }`}
    >
      <Icon className={small ? 'h-5 w-5' : 'h-6 w-6'} aria-hidden />
    </span>
  )
}
