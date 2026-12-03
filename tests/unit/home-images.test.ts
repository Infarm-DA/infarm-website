// tests/unit/home-images.test.ts
// Penjaga daftar foto beranda (lib/home-images.ts): setiap path terdaftar wajib ada di public/,
// dan setiap foto kategori di public/ wajib terdaftar. Beranda tak lagi memeriksa folder saat
// render, jadi test inilah yang menangkap foto baru yang lupa didaftarkan.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CATEGORY_IMAGES, HERO_IMAGES } from '@/lib/home-images'
import { PRODUCT_CATEGORIES } from '@/lib/data/categories'

const PUBLIC = join(process.cwd(), 'public')

describe('daftar foto beranda', () => {
  it('setiap path terdaftar benar-benar ada di public/', () => {
    const paths = [HERO_IMAGES.desktop, HERO_IMAGES.mobile, ...Object.values(CATEGORY_IMAGES)]
    for (const p of paths) {
      if (p) expect(existsSync(join(PUBLIC, p)), p).toBe(true)
    }
  })

  it('setiap foto di public/images/categories/ terdaftar untuk slug-nya', () => {
    for (const file of readdirSync(join(PUBLIC, 'images', 'categories'))) {
      const slug = file.replace(/\.(webp|jpg|png)$/, '')
      const known = PRODUCT_CATEGORIES.some((c) => c.slug === slug)
      expect(known, `foto ${file} tak punya kategori`).toBe(true)
      expect(Object.values(CATEGORY_IMAGES), file).toContain(`/images/categories/${file}`)
    }
  })

  it('foto hero mobile yang ada di public/ ikut terdaftar', () => {
    for (const ext of ['jpg', 'webp', 'png']) {
      const rel = `/images/hero-background-mobile.${ext}`
      if (existsSync(join(PUBLIC, rel))) expect(HERO_IMAGES.mobile).toBe(rel)
    }
  })
})
