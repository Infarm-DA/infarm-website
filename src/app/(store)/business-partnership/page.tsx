// src/app/(store)/business-partnership/page.tsx
// Halaman Business & Partnership — landing page kemitraan: Reseller, Corporate, dan Pembelian
// Partai Besar, ditutup kontak tim sales. Server Component statis (tanpa data DB), dibuka dari
// footer beranda.

import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  Gift,
  Handshake,
  Headset,
  Mail,
  Megaphone,
  MessageCircle,
  Package,
  Phone,
  Receipt,
  Sprout,
  Store,
  Tags,
  Truck,
  Users,
} from 'lucide-react'
import Footer from '@/components/home/Footer'
import { PRODUCT_CATEGORIES } from '@/lib/data/categories'
import { CATEGORY_IMAGES } from '@/lib/home-images'
import {
  SALES_EMAIL,
  SALES_PHONES,
  salesEmailLink,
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

// Tiga jalur kemitraan. `anchor` = id section rinciannya di halaman ini.
const SEGMENTS: {
  anchor: string
  Icon: LucideIcon
  title: string
  desc: string
  points: string[]
}[] = [
  {
    anchor: 'reseller',
    Icon: Store,
    title: 'Reseller',
    desc: 'Jual kembali produk infarm di toko, kios, atau toko online Anda dengan harga khusus mitra.',
    points: ['Harga khusus reseller', 'Materi promosi siap pakai', 'Pendampingan tim sales'],
  },
  {
    anchor: 'corporate',
    Icon: Building2,
    title: 'Corporate',
    desc: 'Solusi berkebun untuk perusahaan, instansi, sekolah, dan program CSR — dari pengadaan hingga hampers.',
    points: ['Program CSR & kebun kantor', 'Hampers & corporate gift', 'Dokumen pengadaan lengkap'],
  },
  {
    anchor: 'partai-besar',
    Icon: Truck,
    title: 'Pembelian Partai Besar',
    desc: 'Untuk kelompok tani, kebun, dan proyek lanskap yang membutuhkan produk dalam jumlah besar.',
    points: ['Penawaran harga sesuai volume', 'Stok dari gudang infarm', 'Pengiriman terjadwal'],
  },
]

// Keuntungan menjadi reseller
const RESELLER_BENEFITS: { Icon: LucideIcon; title: string; desc: string }[] = [
  {
    Icon: Tags,
    title: 'Harga khusus mitra',
    desc: 'Harga reseller yang memberi ruang margin untuk usaha Anda, disesuaikan dengan volume pembelian.',
  },
  {
    Icon: BadgeCheck,
    title: 'Produk bersertifikat',
    desc: 'Pupuk dan benih terdaftar resmi atas nama PT Kayuan Infarm Indonesia — mudah dipercaya pembeli.',
  },
  {
    Icon: Megaphone,
    title: 'Materi promosi siap pakai',
    desc: 'Foto produk, deskripsi, dan konten edukasi berkebun untuk mempercepat jualan Anda.',
  },
  {
    Icon: Headset,
    title: 'Pendampingan tim sales',
    desc: 'Tim kami membantu pemilihan produk, pengaturan stok, hingga tips penjualan.',
  },
  {
    Icon: Sprout,
    title: 'Brand yang sudah dikenal',
    desc: 'infarm meraih Brand Choice Awards 2025 dan TikTok Most Wanted Brand — produk yang dicari pembeli.',
  },
  {
    Icon: Package,
    title: 'Produk lengkap satu pintu',
    desc: 'Pupuk, benih, media tanam, pot, hidroponik, dan alat berkebun — cukup satu pemasok.',
  },
]

// Siapa yang cocok menjadi reseller
const RESELLER_FIT = [
  'Toko pertanian & saprotan',
  'Florist, nursery, dan garden center',
  'Penjual online di marketplace & media sosial',
  'Komunitas dan penggiat berkebun',
]

// Rincian dua jalur lainnya
const OTHER_PROGRAMS: {
  anchor: string
  Icon: LucideIcon
  title: string
  lead: string
  items: { Icon: LucideIcon; text: string }[]
}[] = [
  {
    anchor: 'corporate',
    Icon: Building2,
    title: 'Corporate',
    lead: 'Mitra pengadaan untuk perusahaan, instansi pemerintah, sekolah, dan yayasan.',
    items: [
      { Icon: Sprout, text: 'Program CSR, kebun kantor, dan urban farming lingkungan' },
      { Icon: Gift, text: 'Hampers dan corporate gift bertema berkebun' },
      { Icon: Receipt, text: 'Penawaran harga resmi dan dokumen pembelian lengkap' },
      { Icon: Users, text: 'Edukasi berkebun untuk karyawan atau peserta program' },
    ],
  },
  {
    anchor: 'partai-besar',
    Icon: Truck,
    title: 'Pembelian Partai Besar',
    lead: 'Untuk kebutuhan dalam jumlah besar yang tak praktis dibeli satuan lewat toko online.',
    items: [
      { Icon: Users, text: 'Kelompok tani, kebun, dan perkebunan' },
      { Icon: Store, text: 'Toko atau distributor yang menyetok ulang dalam jumlah besar' },
      { Icon: Tags, text: 'Penawaran harga menyesuaikan volume pesanan' },
      { Icon: Truck, text: 'Pengiriman dari gudang infarm, bisa dijadwalkan bertahap' },
    ],
  },
]

// Alur menjadi mitra
const STEPS = [
  { title: 'Hubungi tim sales', desc: 'Lewat telepon, WhatsApp, atau email di bawah.' },
  { title: 'Konsultasi kebutuhan', desc: 'Ceritakan jenis usaha, produk, dan perkiraan jumlahnya.' },
  { title: 'Terima penawaran', desc: 'Tim kami mengirim penawaran harga dan ketentuan kemitraan.' },
  { title: 'Pesanan dikirim', desc: 'Setelah sepakat, pesanan diproses dan dikirim dari gudang kami.' },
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
  const emailHref = salesEmailLink(SALES_EMAIL)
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
              Kami melayani <strong>reseller</strong>, <strong>corporate</strong>, dan{' '}
              <strong>pembelian dalam jumlah besar</strong> dengan produk berkebun bersertifikat,
              harga khusus mitra, dan pendampingan langsung dari tim sales.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <a
                href={primaryWa ?? '#kontak'}
                target={primaryWa ? '_blank' : undefined}
                rel={primaryWa ? 'noopener noreferrer' : undefined}
                className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-heading text-sm font-bold text-brand-primary shadow-lg transition hover:brightness-95 active:scale-[0.98]"
              >
                Hubungi Tim Sales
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

      {/* === Tiga jalur kemitraan === */}
      <section className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="Siapa yang kami layani"
          title="Satu mitra untuk berbagai kebutuhan bisnis"
          desc="Pilih jalur kemitraan yang paling sesuai. Tim kami akan menyesuaikan penawaran dengan kebutuhan Anda."
        />
        <ul className="mt-10 grid gap-5 md:grid-cols-3">
          {SEGMENTS.map((s) => (
            <li key={s.anchor}>
              <a
                href={`#${s.anchor}`}
                className="group flex h-full flex-col rounded-2xl border border-brand-light/60 bg-white p-6 shadow-sm transition hover:-translate-y-1 hover:shadow-lg"
              >
                <IconBadge Icon={s.Icon} />
                <h3 className="mt-4 text-xl font-bold text-zinc-900">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-600">{s.desc}</p>
                <ul className="mt-4 space-y-2 text-sm text-zinc-700">
                  {s.points.map((p) => (
                    <li key={p} className="flex items-start gap-2">
                      <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-primary" aria-hidden />
                      {p}
                    </li>
                  ))}
                </ul>
                <span className="mt-auto inline-flex items-center gap-1 pt-5 text-sm font-bold text-brand-primary">
                  Selengkapnya
                  <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" aria-hidden />
                </span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      {/* === Rincian Reseller === */}
      <section id="reseller" className="scroll-mt-20 bg-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
          <SectionHeading
            eyebrow="Program Reseller"
            title="Jadi reseller infarm, jualan lebih tenang"
            desc="Program reseller kami melayani pelaku usaha yang ingin menjual kembali produk infarm — offline maupun online."
          />
          <div className="mt-10 grid gap-8 lg:grid-cols-3">
            <ul className="grid gap-4 sm:grid-cols-2 lg:col-span-2">
              {RESELLER_BENEFITS.map((b) => (
                <li key={b.title} className="flex gap-4 rounded-2xl bg-brand-surface p-5">
                  <IconBadge Icon={b.Icon} small />
                  <div>
                    <h3 className="font-bold text-zinc-900">{b.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-zinc-600">{b.desc}</p>
                  </div>
                </li>
              ))}
            </ul>
            <aside className="flex flex-col rounded-2xl bg-brand-primary p-6 text-white shadow-lg">
              <h3 className="text-lg font-bold">Cocok untuk</h3>
              <ul className="mt-4 space-y-3">
                {RESELLER_FIT.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm">
                    <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-light" aria-hidden />
                    {f}
                  </li>
                ))}
              </ul>
              <a
                href="#kontak"
                className="mt-auto inline-flex items-center justify-center gap-2 rounded-full bg-white px-5 py-3 pt-3 font-heading text-sm font-bold text-brand-primary transition hover:brightness-95 lg:mt-8"
              >
                Daftar Jadi Reseller
                <ArrowRight className="h-4 w-4" aria-hidden />
              </a>
            </aside>
          </div>
        </div>
      </section>

      {/* === Rincian Corporate & Partai Besar === */}
      <section className="bg-brand-cream/50">
        <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-14 sm:px-6 md:grid-cols-2 lg:px-8">
          {OTHER_PROGRAMS.map((prog) => (
            <article
              key={prog.anchor}
              id={prog.anchor}
              className="scroll-mt-20 rounded-2xl bg-white p-6 shadow-sm sm:p-8"
            >
              <div className="flex items-center gap-3">
                <IconBadge Icon={prog.Icon} />
                <h2 className="text-2xl font-bold text-zinc-900">{prog.title}</h2>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-zinc-600">{prog.lead}</p>
              <ul className="mt-5 space-y-3">
                {prog.items.map((it) => (
                  <li key={it.text} className="flex items-start gap-3 text-sm text-zinc-800">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-surface text-brand-primary">
                      <it.Icon className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="pt-1.5">{it.text}</span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      {/* === Produk untuk mitra === */}
      <section className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow="Produk"
          title="Produk yang tersedia untuk mitra"
          desc="Seluruh kategori di toko kami bisa dipesan melalui jalur kemitraan."
        />
        <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
          {PRODUCT_CATEGORIES.map((cat) => {
            const src = CATEGORY_IMAGES[cat.slug]
            return (
              <li key={cat.slug}>
                <Link
                  href={`/products?category=${cat.slug}`}
                  className="relative flex aspect-[4/3] items-end overflow-hidden rounded-xl bg-brand-primary shadow-sm transition hover:shadow-md active:scale-[0.98]"
                >
                  {src && <Image src={src} alt="" fill sizes="(min-width: 640px) 25vw, 50vw" className="object-cover" />}
                  <span aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/65 to-transparent" />
                  <span className="relative p-3 text-sm font-bold text-white sm:text-base">{cat.label}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      </section>

      {/* === Alur kemitraan === */}
      <section className="bg-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 lg:px-8">
          <SectionHeading eyebrow="Cara bermitra" title="Empat langkah mudah" />
          <ol className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, i) => (
              <li key={step.title} className="relative rounded-2xl border border-brand-light/60 p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-primary font-heading text-lg font-extrabold text-white">
                  {i + 1}
                </span>
                <h3 className="mt-4 font-bold text-zinc-900">{step.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-zinc-600">{step.desc}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* === Hubungi tim kami === */}
      <section id="kontak" className="scroll-mt-20 bg-brand-primary text-white">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
          <div className="text-center">
            <p className="text-sm font-semibold uppercase tracking-wider text-brand-light">Hubungi Tim Kami</p>
            <h2 className="mt-2 text-3xl font-extrabold sm:text-4xl">Siap bermitra dengan infarm?</h2>
            <p className="mx-auto mt-3 max-w-2xl text-white/85">
              Tim sales kami siap membantu menyusun penawaran terbaik untuk usaha Anda.
            </p>
          </div>

          <ul className="mt-10 grid gap-5 md:grid-cols-3">
            {phones.map((p) => (
              <li key={p.label} className="flex flex-col rounded-2xl bg-white p-6 text-zinc-900 shadow-lg">
                <IconBadge Icon={Phone} />
                <p className="mt-4 text-sm font-semibold text-zinc-500">{p.label}</p>
                {p.links ? (
                  <>
                    <p className="mt-1 font-mono text-xl font-bold">{p.links.tampil}</p>
                    <div className="mt-5 flex gap-2">
                      <a
                        href={p.links.wa}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-brand-primary px-4 py-2.5 text-sm font-bold text-white transition hover:brightness-90"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden />
                        WhatsApp
                      </a>
                      <a
                        href={p.links.tel}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full border border-brand-primary px-4 py-2.5 text-sm font-bold text-brand-primary transition hover:bg-brand-surface"
                      >
                        <Phone className="h-4 w-4" aria-hidden />
                        Telepon
                      </a>
                    </div>
                  </>
                ) : (
                  <p className="mt-1 text-lg font-semibold text-zinc-400">Segera tersedia</p>
                )}
              </li>
            ))}

            <li className="flex flex-col rounded-2xl bg-white p-6 text-zinc-900 shadow-lg">
              <IconBadge Icon={Mail} />
              <p className="mt-4 text-sm font-semibold text-zinc-500">Email Tim Sales</p>
              {emailHref ? (
                <>
                  <p className="mt-1 break-all text-lg font-bold">{SALES_EMAIL}</p>
                  <a
                    href={emailHref}
                    className="mt-5 inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-primary px-4 py-2.5 text-sm font-bold text-white transition hover:brightness-90"
                  >
                    <Mail className="h-4 w-4" aria-hidden />
                    Kirim Email
                  </a>
                </>
              ) : (
                <p className="mt-1 text-lg font-semibold text-zinc-400">Segera tersedia</p>
              )}
            </li>
          </ul>

          {/* Selama nomor sales belum diisi, calon mitra tetap punya jalan: WhatsApp CS. */}
          {!primaryWa && (
            <p className="mt-8 text-center text-sm text-white/85">
              Sementara itu, Anda bisa menghubungi{' '}
              <a href={WHATSAPP_CS_LINK} target="_blank" rel="noopener noreferrer" className="font-bold underline underline-offset-2">
                WhatsApp CS infarm
              </a>
              .
            </p>
          )}
        </div>
      </section>

      <Footer />
    </main>
  )
}

// === Sub-komponen ===

// Judul section: eyebrow kecil + judul + deskripsi opsional, rata tengah
function SectionHeading({ eyebrow, title, desc }: { eyebrow: string; title: string; desc?: string }) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="text-sm font-semibold uppercase tracking-wider text-brand-primary">{eyebrow}</p>
      <h2 className="mt-2 text-2xl font-extrabold text-zinc-900 sm:text-3xl">{title}</h2>
      {desc && <p className="mt-3 text-zinc-600">{desc}</p>}
    </div>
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
