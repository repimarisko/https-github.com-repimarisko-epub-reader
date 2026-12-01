# LuminaRead — Web EPUB & CBZ Reader

Aplikasi web pembaca buku **EPUB 2 / EPUB 3** dan komik/manga **CBZ** modern yang berjalan **100% di sisi klien (browser)** tanpa backend, tanpa database eksternal, dan tanpa proses build (*zero-build HTML5 + CSS3 + Modern ES Modules*).

## Fitur Utama

- **Rak Buku Lokal (IndexedDB)**: Unggah file `.epub` maupun `.cbz` dari komputer (klik atau *drag & drop* multi-file) dan simpan secara otomatis di browser beserta cover, metadata (`ComicInfo.xml` untuk CBZ), pencarian, filter status (*Semua / Sedang Dibaca / Baru / Selesai*), dan progres halaman terakhir.
- **Mode Komik / Manga (CBZ)**: Pengurutan halaman natural, 1 Halaman fit layar, 2 Halaman Spread (dengan sampul tetap tunggal), Mode Gulir / Webtoon dengan *lazy-loading*, Daftar Isi otomatis per folder, serta opsi arah baca **Kiri → Kanan** atau **Manga (Kanan → Kiri / RTL)**.
- **Buka EPUB / CBZ dari URL Online**: Unduh dan baca file `.epub` atau `.cbz` dari tautan publik dengan validasi format arsip, opsi Proxy CORS kustom, serta pesan bantuan jika server sumber memblokir CORS.
- **Buku Contoh Bawaan (1 Klik)**: Membuat arsip `.epub` valid secara langsung di browser sehingga semua fitur bisa langsung dicoba meskipun tanpa koneksi internet.
- **Kustomisasi Tampilan Baca**:
  - 4 tema warna: **Terang (Paper)**, **Sepia**, **Gelap**, dan **Malam (AMOLED)**.
  - 3 tata letak: **1 Halaman**, **2 Halaman (Spread)**, dan **Mode Gulir (Scroll)**.
  - 5 pilihan huruf (*Serif*, *Sans*, *Klasik*, *Mono*, *Lega*), ukuran huruf (`14px`–`32px`), jarak baris, lebar baca, dan perataan teks.
- **Navigasi & Anotasi**:
  - **Daftar Isi (TOC)** hierarkis (EPUB 3 Nav & EPUB 2 NCX).
  - **Bookmark** cepat (tombol pita atau pintasan `B`).
  - **Highlight 4 Warna & Catatan Pribadi** dengan *text anchoring* stabil yang tetap menempel saat ukuran huruf atau mode tampilan berubah.
  - **Pencarian Teks Penuh** di seluruh bab buku dengan cuplikan hasil & lompat langsung ke kata yang dicari.
- **Text-to-Speech (Baca dengan Suara)**: Menggunakan Web Speech API browser lengkap dengan sorotan paragraf aktif, kontrol Play/Pause/Stop/Prev/Next, kecepatan baca (`0.6x`–`2.0x`), dan pemilih suara.

## Cara Menjalankan Secara Lokal

### Windows (Tanpa Node.js / Python)
Cukup **klik ganda `start.bat`**, atau jalankan lewat PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1 -Port 8080 -OpenBrowser
```

Lalu buka `http://localhost:8080` di browser modern (Chrome, Edge, Firefox, atau Safari).

### Deploy Online (Gratis)
Karena aplikasi ini 100% statis (*zero-build*), Anda dapat langsung mengunggah seluruh folder proyek ini ke:
- **GitHub Pages**
- **Netlify** (drag & drop folder langsung di dashboard Netlify)
- **Vercel** / **Cloudflare Pages**

## Pintasan Keyboard (Saat Membaca)

| Tombol | Fungsi |
|---|---|
| `←` / `→` atau `PageUp` / `PageDown` | Halaman sebelumnya / berikutnya |
| `Space` / `Shift + Space` | Halaman berikutnya / sebelumnya (mode halaman) |
| `B` | Tambah atau hapus Bookmark pada halaman saat ini |
| `Ctrl + K` (atau `Cmd + K`) | Buka pencarian teks di dalam buku |
| `Esc` | Tutup sidebar, pengaturan, atau dialog aktif |
