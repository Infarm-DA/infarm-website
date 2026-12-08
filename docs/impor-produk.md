# Impor produk massal (spreadsheet + foto)

Untuk menambah **banyak produk sekaligus** tanpa lewat OMS. Skrip `scripts/import-produk.ts` berjalan
di laptop admin, mengolah foto, lalu menulis langsung ke Supabase. Vercel tidak terlibat.

Perubahan kecil sehari-hari (ubah harga satu produk, arsipkan, dll.) tetap lewat OMS.

## Alur

| Langkah | Siapa | Apa |
|---|---|---|
| 1 | Tim sales | Isi spreadsheet dari template, taruh foto di folder Drive yang sama |
| 2 | Admin | Unduh folder Drive (otomatis jadi ZIP), jalankan **periksa** |
| 3 | Tim sales | Perbaiki kesalahan dari laporan (bila ada) |
| 4 | Admin | Jalankan **simpan** |
| 5 | Tim gudang | Isi stok di OMS → Gudang → Kelola Stok |
| 6 | Admin | Tampilkan produk: OMS → Produk → pilih → Pulihkan |

## Spreadsheet

Template: [`scripts/templates/template-impor-produk.csv`](../scripts/templates/template-impor-produk.csv)
(buka di Google Sheets: File → Impor). Judul kolom harus persis, urutan kolom bebas.

| Kolom | Wajib | Isi |
|---|---|---|
| `sku_produk` | ✅ | Huruf kapital, angka, tanda hubung. Unik. |
| `nama_produk` | ✅ | 3–200 karakter |
| `kategori` | ✅ | Paket Berkebun · Media Tanam · Nutrisi · Alat Berkebun · Hidroponik · Planter Bag · Benih Premium · Pot Tanaman (huruf besar/kecil & spasi bebas; nama sebelum 3 Des 2026 seperti "Fertilizer", "Garden Tools", "Benih BCA", `GARDENTOOLS` tetap diterima) |
| `deskripsi` | ✅ | 20–3000 karakter |
| `berat_gram` | ✅ | Angka bulat, gram — dipakai menghitung ongkir. Paket: berat 1 paket utuh |
| `min_beli` | | Minimal pembelian (pcs), kosong = 1 |
| `harga_coret` | | Harga sebelum diskon, harus lebih besar dari harga jual |
| `harga_jual` | ✅ | Angka bulat; `Rp 15.000` / `15.000` / `15000` diterima |
| `nama_varian` | varian | Mis. `250 gram` |
| `sku_varian` | varian | Unik, terpisah dari SKU produk |
| `varian_utama` | | `ya` pada satu varian; kosong → varian pertama |
| `kena_ppn` | | `ya` = produk dikenai PPN; `tidak` atau kosong = tidak. Isi lain ditolak. Harga jual sudah termasuk PPN — kolom ini hanya dipakai ekspor Pesanan tim FAT, harga tidak berubah. Produk lama ditandai lewat OMS → Produk → pilih → **Tandai Kena PPN** |

**Produk bervarian** = beberapa baris dengan `sku_produk` yang sama, satu baris per varian. Data
produk (nama, kategori, deskripsi, berat, min_beli, harga_coret) cukup di baris pertama. Harga produk
di katalog = harga varian utama.

**Stok tidak ada di spreadsheet.** Semua produk masuk dengan stok 0 dan **disembunyikan** dari toko
sampai tim gudang mengisi stoknya.

⚠️ **Berat hanya satu per produk** (keterbatasan sistem, berlaku juga di OMS): varian 250 g dan 1 kg
memakai berat yang sama untuk ongkir. Sampai berat per varian tersedia, isi berat **varian terberat**
supaya ongkir tidak kurang ditagih.

## Foto

Nama berkas = SKU produk. Format JPG, PNG, atau WEBP; ukuran bebas (dikecilkan otomatis ke maks.
1200 px, WebP).

| Berkas | Arti |
|---|---|
| `BNH-001.jpg` | Foto utama (tampil di katalog) |
| `BNH-001_2.jpg`, `BNH-001_3.jpg`, … | Galeri, urut sesuai angka (maks. 12 foto) |

Pemisah galeri **garis bawah** (`_`), bukan tanda hubung — `BNH-001-2` bisa saja SKU produk lain.
Huruf besar/kecil tidak berpengaruh. Varian tidak punya foto sendiri.

**Foto boleh menyusul.** Produk tanpa foto tetap disimpan dan tampil dengan **logo Infarm** (gambar
yang sama dengan produk tanpa foto dari OMS). Laporan pemeriksaan menandainya "belum ada foto → logo
Infarm". Begitu KV/foto siap, kirim lewat mode foto susulan di bawah.

### Foto susulan (`--foto-saja`)

Folder/ZIP berisi foto saja — tanpa spreadsheet — dicocokkan dengan produk yang **sudah ada** di
database. Unduh folder Drive apa adanya sebagai ZIP; tidak perlu mengganti nama berkas.

**Struktur yang dikenali** (boleh campur):

| Letak & nama berkas | SKU | Urutan |
|---|---|---|
| `BCA-BNCS-SLIMBEEN/BCA-BNCS-SLIMBEEN - Slide 3.png` | nama folder | 3 |
| `BNH-TRG-RINGBRINJAL/BNH-TRG-RINGBRINJAL S10.png` | nama folder | 10 |
| `BCA-MLN-SUNMELO/Slide 2.png` | nama folder | 2 |
| `BNH-TRG-RINGBRINJAL S1.png` (tidak di folder SKU) | awal nama berkas | 1 |
| `BNH-001.jpg`, `BNH-001_2.jpg` | awal nama berkas | 1, 2 |

- Urutan 1 (Slide 1 / S1) = **foto utama** di katalog. Angka diurutkan sebagai angka (S10 setelah S9).
- **Nama folder harus persis sama dengan SKU di spreadsheet.** Folder yang tak cocok dilaporkan.
- Lebih dari 12 foto → **12 pertama dipasang**, sisanya dicatat di laporan bagian "Kelebihan foto"
  (mana yang dipasang dan mana yang tidak).
- Foto ber-SKU lain di dalam folder SKU (salah taruh) → produk itu tidak diberi foto dan dilaporkan.
- Foto **lebih dari 25 MB** atau rusak dilewati satu per satu dan dicatat di bagian **"Foto gagal
  diunggah"** (nama berkas + ukurannya); foto lain produk itu tetap dipasang. Karena produknya kini
  sudah berfoto, foto perbaikannya dikirim ulang dengan `--timpa=SKU` (laporan menuliskan perintahnya).

```bash
# 1. Periksa
npm run impor-produk -- "C:\Users\...\Foto Susulan 30 Okt.zip" --foto-saja

# 2. Pasang foto
npm run impor-produk -- "C:\Users\...\Foto Susulan 30 Okt.zip" --foto-saja --simpan
```

- Hanya foto yang diubah; harga, stok, dan status tampil produk tidak disentuh.
- Produk yang **sudah punya foto** dilewati, jadi ZIP lengkap yang diunduh ulang aman dijalankan lagi: hanya
  produk yang masih berlogo Infarm yang diisi. Untuk mengganti foto produk tertentu: `--timpa=SKU1,SKU2`;
  `--timpa` saja mengganti semua.
- Foto yang SKU-nya tak ada di database dilaporkan dan diabaikan.
- Satu per satu juga bisa: OMS → Produk → Edit → unggah foto.

## Produk paket

Produk paket (bundle) = produk biasa **tanpa stok sendiri** dan tanpa varian; stoknya mengikuti stok
isinya; beratnya = `berat_gram` (berat 1 paket utuh, termasuk kemasan — tidak dihitung dari isinya,
keputusan pemilik 4 Nov 2026). Butuh tabel `product_paket_items` dari
migration `20261027120000_produk_paket` (PR #117) di database tujuan — bila belum ada, skrip berhenti
dengan pesan "tabel product_paket_items belum ada".

### Paket baru (bersama impor biasa)

Template: [`scripts/templates/template-impor-paket.csv`](../scripts/templates/template-impor-paket.csv).
Satu baris **per isi paket**, seperti varian — bukan satu sel "SKU*2 + SKU". Boleh dicampur dengan
produk biasa di spreadsheet yang sama.

| Kolom | Isi |
|---|---|
| `sku_produk`, `nama_produk`, `kategori`, `deskripsi`, `berat_gram`, `min_beli`, `harga_coret`, `harga_jual` | Sama dengan produk biasa; cukup di baris pertama paket. `berat_gram` = berat 1 paket utuh |
| `sku_isi` | SKU produk tanpa varian **atau** SKU varian |
| `jumlah_isi` | Jumlah per satu paket, bilangan bulat ≥ 1 (kosong = 1) |

```
sku_produk;nama_produk;kategori;deskripsi;berat_gram;min_beli;harga_coret;harga_jual;sku_isi;jumlah_isi
PKT-SELADA-STARTER;Paket Starter Selada;Paket;Benih selada + pupuk NPK …;300;1;45000;38000;BNH-001;2
PKT-SELADA-STARTER;;;;;;;;PPK-010-250;1
```

Aturan:
- `berat_gram` **wajib** (berat 1 paket utuh); paket tanpa berat ditolak. Kolom varian (`nama_varian`,
  `sku_varian`, `varian_utama`) **tidak boleh** dipakai di baris paket.
- `sku_isi` harus sudah ada di database **atau** produk non-paket di spreadsheet yang sama (disimpan
  lebih dulu pada jalankan yang sama). Isi tidak boleh paket lain, tidak boleh dobel di satu paket, dan
  produk bervarian harus ditulis dengan **SKU varian**-nya.
- Berat produk isi tidak wajib — hanya dipakai menghitung pembanding "jumlah berat isi" di laporan.
- Paket disimpan seperti produk lain (stok 0, disembunyikan kecuali `--tampilkan`, foto, badge "Baru")
  tapi **tanpa** varian dan tanpa baris stok gudang; isinya ditulis ke `product_paket_items`. Gagal di
  tengah jalan → produk paket beserta isinya dibatalkan.
- Laporan: `✓ PKT-SELADA-STARTER — Paket Starter Selada (paket: 2 isi, berat 300 g; jumlah berat isi 880 g, …)` diikuti daftar
  isinya dan jumlahnya.

### Produk yang sudah ada dijadikan paket (`--isi-paket-saja`)

Untuk produk yang terlanjur diimpor sebagai produk biasa (mis. SKU bundle batch 2). Template:
[`scripts/templates/template-isi-paket-saja.csv`](../scripts/templates/template-isi-paket-saja.csv) —
kolom `sku_produk`, `sku_isi`, `jumlah_isi` (kolom lain diabaikan), satu baris per isi.

- Produk harus sudah ada, tidak bervarian, dan tidak sedang menjadi isi paket lain.
- Isi paket lamanya **diganti seluruhnya**; **beratnya tidak diubah** (tetap isian tim sales — wajib
  sudah terisi, kalau kosong ditolak). Harga, foto, status tampil, dan
  baris stok gudang lama tidak disentuh (stok sendiri paket diabaikan aplikasi).
- Laporan pemeriksaan menampilkan isi baru, berat paket (tetap), dan jumlah berat isi sebagai pembanding.

## Database tujuan (`--target=preview`)

Bawaan: **production** (`.env.local`). Dengan `--target=preview`, skrip memakai `.env.migration.local`
(kunci `TARGET_SUPABASE_URL` dan `TARGET_SERVICE_ROLE_KEY`, berkas yang sama dengan sinkron migration).
Baris pertama layar dan laporan selalu menyebut tujuannya, mis. `TARGET: PREVIEW (xxxx.supabase.co)`.
Kunci tidak pernah dicetak. Foto ikut diunggah ke Storage database tujuan.

```bash
# Paket baru ke preview: periksa, lalu simpan
npm run impor-produk -- "C:\Users\...\impor-paket.csv" --target=preview
npm run impor-produk -- "C:\Users\...\impor-paket.csv" --target=preview --simpan

# Produk yang sudah ada dijadikan paket, di preview
npm run impor-produk -- "C:\Users\...\isi-paket.csv" --isi-paket-saja --target=preview
npm run impor-produk -- "C:\Users\...\isi-paket.csv" --isi-paket-saja --target=preview --simpan
```

### Foto susulan + langsung tampil (`--tampilkan`)

`--foto-saja --simpan --tampilkan` memasang foto, lalu **menampilkan** produk yang fotonya berhasil
terpasang — hanya bila stoknya sudah ada (jumlah gudang aktif) atau produknya paket. Produk berstok 0
tetap disembunyikan dan dicatat di laporan. Tanpa `--simpan`, laporan memperlihatkan produk mana yang
akan ditampilkan.

## Menjalankan (admin)

Dari folder repo, di terminal VS Code. Masukan boleh ZIP unduhan Drive, folder, atau berkas
`.csv`/`.xlsx` + folder/ZIP foto.

```bash
# 1. Periksa — tidak menyimpan apa pun
npm run impor-produk -- "C:\Users\...\Impor Produk\Impor 14 Okt-20261014.zip"

# 2. Simpan — hanya bila pemeriksaan bersih
npm run impor-produk -- "C:\Users\...\Impor Produk\Impor 14 Okt-20261014.zip" --simpan
```

| Tanda | Fungsi |
|---|---|
| `--simpan` | Benar-benar menyimpan |
| `--tampilkan` | Produk langsung tampil di toko (bawaan: disembunyikan) |
| `--lewati-salah` | Simpan produk yang siap, lewati yang bermasalah |
| `--kecuali=NT-POC-*,BNH-001` | Tahan SKU tertentu (boleh pola `*`): tidak disimpan, kesalahannya tidak menghalangi produk lain |
| `--foto-saja` | Foto susulan untuk produk yang sudah ada (lihat di atas) |
| `--timpa[=SKU1,SKU2]` | Bersama `--foto-saja`: ganti juga foto produk yang sudah berfoto (semua, atau SKU tertentu) |
| `--isi-paket-saja` | Jadikan produk yang sudah ada sebagai paket (lihat "Produk paket") |
| `--target=preview` | Tulis ke database preview (`.env.migration.local`); bawaan production |

Laporan juga ditulis ke `laporan-impor-<tanggal>.txt` di samping masukan — bisa diteruskan apa adanya
ke tim sales. Produk muncul di toko ±1 menit setelah ditampilkan (cache storefront).

Simpan ZIP/CSV/foto **di luar folder repo** supaya tidak ikut ter-commit.

## Yang ditulis per produk

Sama dengan produk dari OMS: foto ke Storage `product-images/products/<uuid>.webp` (cache 1 tahun),
baris `products` (badge "Baru", stok 0), `product_variants` (stok 0), dan
`product_stock_per_warehouse` stok 0 di gudang default. Produk paket: tanpa varian & tanpa baris stok gudang, gantinya baris `product_paket_items` per isi. Gagal di tengah jalan → produk itu dibatalkan
seluruhnya (baris & foto dihapus), skrip lanjut ke produk berikutnya. SKU yang sudah ada di database
ditolak — produk lama diubah lewat OMS.

## Thumbnail foto (kartu katalog, keranjang, strip galeri)

Setiap foto `products/<nama>.webp` yang diunggah skrip (impor biasa maupun `--foto-saja`) ikut
dibuatkan thumbnail **400×400 maks.** di `product-images/thumbs/<nama>.webp` (WebP q75, cache 1 tahun).
Toko memakai thumbnail ini untuk foto yang tampil kecil (kartu katalog/beranda, keranjang, mini-cart,
pencarian, checkout, Pesanan Saya, strip thumbnail galeri) — foto utama galeri tetap ukuran penuh.
Konvensinya ada di `src/lib/product-thumb.ts`; komponen `ThumbImage` otomatis kembali ke foto asli bila
thumbnail belum ada, jadi gagal unggah thumbnail hanya menghasilkan peringatan, bukan produk gagal.

Foto lama, foto dari OMS (OMS belum membuat thumbnail), atau thumbnail yang gagal → susulkan:

```bash
npm run buat-thumbnail                        # periksa: jumlah foto, thumbnail ada, yang akan dibuat
npm run buat-thumbnail -- --simpan            # buat yang belum ada (4 sekaligus)
npm run buat-thumbnail -- --simpan --timpa    # buat ulang semuanya
npm run buat-thumbnail -- --target=preview    # sama, untuk database & Storage preview
```

Tak perlu menyegarkan cache toko setelahnya — HTML halaman tidak berubah.

## Catatan Google Drive

- Folder Drive yang diunduh menjadi ZIP; Google Sheets di dalamnya menjadi `.xlsx` — keduanya dibaca
  langsung, tak perlu diekstrak atau dikonversi.
- Hanya **satu** spreadsheet boleh ada di paket.
- Folder sangat besar (> ±2 GB) dipecah Drive menjadi beberapa ZIP — sebutkan semuanya di perintah.

## Cache toko disegarkan otomatis

Setelah `--simpan` berhasil menulis (produk, foto susulan, atau isi paket), skrip memanggil
`POST /api/revalidate/products` (pakai `CRON_SECRET` di `.env.local`) supaya beranda, katalog, dan
detail produk langsung menampilkan data baru. Laporan menulis "✓ Cache toko disegarkan".

- Gagal menyegarkan → laporan menulis penyebabnya; jalankan `npm run impor-produk -- --segarkan-saja`.
- Preview: tambahkan `--situs=https://<url preview>.vercel.app` bersama `--target=preview`.
