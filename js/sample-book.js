/**
 * Built-in Sample EPUB Generator.
 * Produces a genuine, spec-compliant EPUB 3 archive using zip.js so users
 * can test every LuminaRead feature offline with 1 click.
 */

import { createZip } from './zip.js';

const COVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="55%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#312e81"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#fbbf24"/>
    </linearGradient>
  </defs>
  <rect width="600" height="900" fill="url(#bg)"/>
  <rect x="42" y="42" width="516" height="816" fill="none" stroke="#fbbf24" stroke-opacity="0.32" stroke-width="2" rx="12"/>
  <circle cx="300" cy="275" r="98" fill="#fbbf24" fill-opacity="0.12"/>
  <circle cx="300" cy="275" r="68" fill="none" stroke="#fbbf24" stroke-width="2.5" stroke-opacity="0.7"/>
  <path d="M250 250 C272 242 290 248 300 260 C310 248 328 242 350 250 L350 315 C328 307 310 313 300 325 C290 313 272 307 250 315 Z"
        fill="none" stroke="#fef3c7" stroke-width="4" stroke-linejoin="round"/>
  <line x1="300" y1="260" x2="300" y2="325" stroke="#fef3c7" stroke-width="3"/>
  <rect x="210" y="425" width="180" height="4" fill="url(#accent)" rx="2"/>
  <text x="300" y="505" text-anchor="middle" fill="#f8fafc" font-family="Georgia, serif" font-size="44" font-weight="bold">Seni Membaca</text>
  <text x="300" y="560" text-anchor="middle" fill="#fde68a" font-family="Georgia, serif" font-size="38">di Era Digital</text>
  <text x="300" y="625" text-anchor="middle" fill="#cbd5e1" font-family="sans-serif" font-size="20" letter-spacing="1.5">PANDUAN &amp; ESAI INTERAKTIF</text>
  <text x="300" y="795" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="22" letter-spacing="3">TIM LUMINAREAD</text>
</svg>`;

const ILLUSTRATION_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 240">
  <rect width="640" height="240" rx="14" fill="#f8f5ef" stroke="#d6cfc2" stroke-width="2"/>
  <g transform="translate(80, 50)">
    <rect x="0" y="20" width="110" height="100" rx="10" fill="#e2e8f0" stroke="#64748b" stroke-width="2"/>
    <line x1="18" y1="45" x2="92" y2="45" stroke="#475569" stroke-width="3" stroke-linecap="round"/>
    <line x1="18" y1="65" x2="82" y2="65" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/>
    <line x1="18" y1="85" x2="90" y2="85" stroke="#94a3b8" stroke-width="3" stroke-linecap="round"/>
    <text x="55" y="145" text-anchor="middle" fill="#334155" font-family="sans-serif" font-size="14" font-weight="600">File .EPUB</text>
  </g>
  <path d="M210 120 L258 120" stroke="#d97706" stroke-width="3" stroke-dasharray="6 4"/>
  <polygon points="258,113 272,120 258,127" fill="#d97706"/>
  <g transform="translate(285, 50)">
    <rect x="0" y="20" width="110" height="100" rx="10" fill="#fef3c7" stroke="#d97706" stroke-width="2"/>
    <circle cx="55" cy="70" r="26" fill="none" stroke="#b45309" stroke-width="3"/>
    <path d="M44 70 L52 78 L68 60" fill="none" stroke="#b45309" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="55" y="145" text-anchor="middle" fill="#92400e" font-family="sans-serif" font-size="14" font-weight="600">Parser Lokal</text>
  </g>
  <path d="M415 120 L463 120" stroke="#d97706" stroke-width="3" stroke-dasharray="6 4"/>
  <polygon points="463,113 477,120 463,127" fill="#d97706"/>
  <g transform="translate(490, 50)">
    <rect x="0" y="20" width="110" height="100" rx="10" fill="#dbeafe" stroke="#2563eb" stroke-width="2"/>
    <rect x="18" y="38" width="32" height="62" rx="4" fill="#ffffff" stroke="#3b82f6" stroke-width="1.5"/>
    <rect x="58" y="38" width="32" height="62" rx="4" fill="#ffffff" stroke="#3b82f6" stroke-width="1.5"/>
    <text x="55" y="145" text-anchor="middle" fill="#1e40af" font-family="sans-serif" font-size="14" font-weight="600">Pengalaman Baca</text>
  </g>
</svg>`;

const BOOK_CSS = `
body {
  line-height: 1.75;
}
h1 {
  font-size: 1.9em;
  margin-top: 0.4em;
  margin-bottom: 0.8em;
  line-height: 1.25;
}
h2 {
  font-size: 1.35em;
  margin-top: 1.6em;
  margin-bottom: 0.6em;
}
p {
  margin-bottom: 1em;
}
blockquote {
  margin: 1.5em 0.6em;
  padding: 0.9em 1.2em;
  border-top: 1px solid rgba(148, 130, 106, 0.28);
  border-bottom: 1px solid rgba(148, 130, 106, 0.28);
  font-style: italic;
}
figure {
  margin: 1.6em 0;
  text-align: center;
}
figcaption {
  font-size: 0.88em;
  opacity: 0.75;
  margin-top: 0.6em;
}
ul, ol {
  margin: 1em 0 1.2em 1.5em;
}
li {
  margin-bottom: 0.45em;
}
`;

const CH1_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="id">
<head>
  <title>Bab 1: Mengapa Kita Masih Membaca Buku?</title>
  <link rel="stylesheet" type="text/css" href="styles/book.css"/>
</head>
<body>
  <h1>Bab 1: Mengapa Kita Masih Membaca Buku?</h1>
  <p>Di tengah arus informasi yang serba cepat, membaca buku tetap menjadi salah satu cara paling mendalam untuk menenangkan pikiran dan menyelami gagasan orang lain secara utuh. Berbeda dengan linimasa media sosial yang terpotong-potong, sebuah buku mengajak kita mengikuti alur pemikiran yang matang dari awal hingga akhir.</p>
  <p>Format <strong>EPUB</strong> (<em>Electronic Publication</em>) dirancang khusus agar pengalaman membaca di layar terasa senyaman membaca di atas kertas. Tidak seperti dokumen PDF yang tata letaknya kaku, teks di dalam EPUB bersifat <em>reflowable</em>—artinya paragraf akan menyesuaikan ukuran layar, jenis huruf, jarak baris, dan tema warna pilihan Anda secara otomatis.</p>
  <blockquote>“Sebuah ruangan tanpa buku ibarat tubuh tanpa jiwa.” — Marcus Tullius Cicero</blockquote>
  <p>Melalui aplikasi <strong>LuminaRead</strong> ini, seluruh proses pembacaan berlangsung langsung di browser Anda. Koleksi buku, halaman terakhir yang Anda baca, hingga catatan kecil yang Anda buat disimpan secara aman di perangkat Anda sendiri menggunakan IndexedDB.</p>
  <figure>
    <img src="images/diagram.svg" alt="Alur kerja EPUB Reader di browser"/>
    <figcaption>Gambar 1.1 — Arsip EPUB diproses langsung secara lokal di browser tanpa mengirim file ke server mana pun.</figcaption>
  </figure>
  <p>Cobalah untuk langsung bereksperimen: klik tombol <strong>Pengaturan Tampilan (Aa)</strong> di pojok kanan atas untuk mengganti tema ke <em>Sepia</em> atau <em>Gelap</em>, atau beralih antara mode <strong>1 Halaman</strong>, <strong>2 Halaman</strong>, dan <strong>Mode Gulir</strong>. Anda juga bisa langsung melompat ke <a href="ch4.xhtml#tips">bagian tips di Bab 4</a>.</p>
</body>
</html>`;

const CH2_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="id">
<head>
  <title>Bab 2: Membangun Kebiasaan Membaca Aktif</title>
  <link rel="stylesheet" type="text/css" href="styles/book.css"/>
</head>
<body>
  <h1>Bab 2: Membangun Kebiasaan Membaca Aktif</h1>
  <p>Membaca pasif hanya menggerakkan mata dari kiri ke kanan, sementara membaca aktif mengubah bacaan menjadi percakapan dua arah antara Anda dan penulis. Salah satu kebiasaan paling efektif dari para pembaca ulung adalah menandai kalimat-kalimat kunci dan menuliskan refleksi singkat dengan kata-kata sendiri.</p>
  <h2>Tiga Teknik Membaca Aktif</h2>
  <ol>
    <li><strong>Sorot Ide Utama (Highlight):</strong> Blok kalimat yang menurut Anda penting, lalu pilih salah satu dari empat warna highlight yang tersedia untuk membedakan definisi, kutipan inspiratif, atau poin yang ingin ditinjau ulang.</li>
    <li><strong>Tambahkan Catatan Pribadi:</strong> Setiap highlight dapat diberi catatan. Menulis satu atau dua kalimat mengapa bagian itu penting akan meningkatkan daya ingat secara drastis.</li>
    <li><strong>Tandai Halaman dengan Bookmark:</strong> Tekan tombol bookmark (atau tombol huruf <code>B</code> di keyboard) untuk menyimpan titik bacaan yang ingin Anda kunjungi kembali sewaktu-waktu.</li>
  </ol>
  <p>Semua bookmark, highlight, dan catatan yang Anda buat dapat dilihat kembali melalui panel <strong>Navigasi Samping</strong>. Klik salah satu item di daftar tersebut, dan LuminaRead akan membawa Anda kembali tepat ke bab dan paragraf asalnya.</p>
  <blockquote>“Membaca membuat seseorang berisi, berdiskusi membuatnya siap, dan menulis membuatnya tepat.” — Francis Bacon</blockquote>
  <p>Cobalah sekarang: pilih kalimat kutipan di atas dengan kursor Anda, lalu beri warna highlight kuning atau tambahkan catatan singkat. Setelah itu, coba muat ulang halaman browser—catatan Anda akan tetap tersimpan utuh!</p>
</body>
</html>`;

const CH3_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="id">
<head>
  <title>Bab 3: Menjelajahi Sastra &amp; Mendengarkan Buku</title>
  <link rel="stylesheet" type="text/css" href="styles/book.css"/>
</head>
<body>
  <h1>Bab 3: Menjelajahi Sastra &amp; Mendengarkan Buku</h1>
  <p>Terkadang mata kita lelah setelah seharian menatap layar, namun rasa ingin tahu terhadap kelanjutan cerita masih menyala. Di saat seperti itulah fitur <strong>Text-to-Speech (Baca dengan Suara)</strong> menjadi teman yang sangat berguna.</p>
  <p>Anda dapat menekan ikon speaker di bilah atas untuk mulai mendengarkan bab yang sedang terbuka. Paragraf yang sedang dibacakan akan disorot secara otomatis, dan Anda bebas mengatur kecepatan bicara mulai dari santai hingga cepat, serta memilih suara yang tersedia di sistem operasi Anda.</p>
  <h2>Cuplikan Klasik Nusantara &amp; Dunia</h2>
  <p>Di bawah sebuah lampu meja yang redup, suara hujan mengetuk kaca jendela dengan irama yang sabar. Di atas meja kayu itu terhampar peta-peta lama, catatan perjalanan, dan sebuah buku bersampul kain yang sudutnya mulai melengkung karena sering dibuka. Setiap halaman membawa aroma petualangan menuju pelabuhan-pelabuhan jauh di timur Nusantara.</p>
  <blockquote>“The world was so recent that many things lacked names, and in order to indicate them it was necessary to point.” — Gabriel García Márquez</blockquote>
  <p>Dengan dukungan pencarian teks penuh (tekan <code>Ctrl + K</code> atau buka tab <strong>Cari</strong> di sidebar), Anda dapat menemukan kata seperti <em>Nusantara</em>, <em>EPUB</em>, atau <em>Cicero</em> di seluruh bab dalam sekejap.</p>
</body>
</html>`;

const CH4_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="id">
<head>
  <title>Bab 4: Pintasan Keyboard &amp; Membuka EPUB Online</title>
  <link rel="stylesheet" type="text/css" href="styles/book.css"/>
</head>
<body>
  <h1>Bab 4: Pintasan Keyboard &amp; Membuka EPUB Online</h1>
  <p>Selamat! Anda telah mencapai bab terakhir dari buku contoh ini. Kini Anda siap membawa perpustakaan EPUB pribadi Anda sendiri ke LuminaRead.</p>
  <h2 id="tips">Tips &amp; Pintasan Cepat</h2>
  <ul>
    <li><strong>Panah Kiri / Kanan</strong> atau <strong>Spasi</strong>: Berpindah halaman atau bab dengan cepat pada mode halaman.</li>
    <li><strong>Tombol B</strong>: Menambah atau menghapus bookmark pada posisi baca saat ini.</li>
    <li><strong>Ctrl + K</strong>: Membuka pencarian teks di dalam seluruh isi buku.</li>
    <li><strong>Esc</strong>: Menutup panel samping, popup pengaturan, atau keluar dari dialog aktif.</li>
  </ul>
  <h2>Cara Menambahkan Buku Anda Sendiri</h2>
  <p>Kembali ke halaman <strong>Perpustakaan</strong> menggunakan tombol panah di pojok kiri atas. Anda dapat menyeret dan melepaskan (<em>drag &amp; drop</em>) file <code>.epub</code> dari komputer langsung ke layar, memilih file melalui tombol <strong>Buka File EPUB</strong>, atau menempelkan tautan file EPUB online melalui tombol <strong>Buka dari URL</strong>.</p>
  <p>Selamat membaca dan menikmati perjalanan literasi digital Anda!</p>
</body>
</html>`;

const NAV_XHTML = `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="id">
<head>
  <title>Daftar Isi</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Daftar Isi</h1>
    <ol>
      <li><a href="ch1.xhtml">Bab 1: Mengapa Kita Masih Membaca Buku?</a></li>
      <li><a href="ch2.xhtml">Bab 2: Membangun Kebiasaan Membaca Aktif</a></li>
      <li><a href="ch3.xhtml">Bab 3: Menjelajahi Sastra &amp; Mendengarkan Buku</a></li>
      <li>
        <a href="ch4.xhtml">Bab 4: Pintasan Keyboard &amp; Membuka EPUB Online</a>
        <ol>
          <li><a href="ch4.xhtml#tips">Tips &amp; Pintasan Cepat</a></li>
        </ol>
      </li>
    </ol>
  </nav>
</body>
</html>`;

const TOC_NCX = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="urn:uuid:luminaread-sample-001"/>
  </head>
  <docTitle><text>Seni Membaca di Era Digital</text></docTitle>
  <navMap>
    <navPoint id="np1" playOrder="1">
      <navLabel><text>Bab 1: Mengapa Kita Masih Membaca Buku?</text></navLabel>
      <content src="ch1.xhtml"/>
    </navPoint>
    <navPoint id="np2" playOrder="2">
      <navLabel><text>Bab 2: Membangun Kebiasaan Membaca Aktif</text></navLabel>
      <content src="ch2.xhtml"/>
    </navPoint>
    <navPoint id="np3" playOrder="3">
      <navLabel><text>Bab 3: Menjelajahi Sastra &amp; Mendengarkan Buku</text></navLabel>
      <content src="ch3.xhtml"/>
    </navPoint>
    <navPoint id="np4" playOrder="4">
      <navLabel><text>Bab 4: Pintasan Keyboard &amp; Membuka EPUB Online</text></navLabel>
      <content src="ch4.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`;

const CONTENT_OPF = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:luminaread-sample-001</dc:identifier>
    <dc:title>Seni Membaca di Era Digital</dc:title>
    <dc:creator>Tim LuminaRead</dc:creator>
    <dc:language>id</dc:language>
    <dc:publisher>Pustaka Digital Nusantara</dc:publisher>
    <dc:description>Buku contoh interaktif untuk mencoba seluruh fitur LuminaRead: daftar isi, tema warna, highlight &amp; catatan, pencarian teks, bookmark, dan Text-to-Speech.</dc:description>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
    <item id="cover-img" href="images/cover.svg" media-type="image/svg+xml" properties="cover-image"/>
    <item id="diag-img" href="images/diagram.svg" media-type="image/svg+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch4" href="ch4.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
    <itemref idref="ch4"/>
  </spine>
</package>`;

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

/**
 * Generate a complete valid sample .epub ArrayBuffer on the fly.
 */
export function buildSampleEpubBuffer() {
  return createZip([
    { path: 'mimetype', data: 'application/epub+zip' },
    { path: 'META-INF/container.xml', data: CONTAINER_XML },
    { path: 'OEBPS/content.opf', data: CONTENT_OPF },
    { path: 'OEBPS/nav.xhtml', data: NAV_XHTML },
    { path: 'OEBPS/toc.ncx', data: TOC_NCX },
    { path: 'OEBPS/styles/book.css', data: BOOK_CSS },
    { path: 'OEBPS/images/cover.svg', data: COVER_SVG },
    { path: 'OEBPS/images/diagram.svg', data: ILLUSTRATION_SVG },
    { path: 'OEBPS/ch1.xhtml', data: CH1_XHTML },
    { path: 'OEBPS/ch2.xhtml', data: CH2_XHTML },
    { path: 'OEBPS/ch3.xhtml', data: CH3_XHTML },
    { path: 'OEBPS/ch4.xhtml', data: CH4_XHTML },
  ]);
}
