/**
 * Library / Bookshelf UI controller.
 * Manages book listing, search/filter/sort, drag-and-drop & file picker upload,
 * online EPUB URL import (with CORS guidance & optional proxy), and sample book.
 */

import { listBooks, saveBook, deleteBook, generateId } from './storage.js';
import { parseBook } from './book-parser.js';
import { isZipBuffer } from './zip.js';
import { buildSampleEpubBuffer } from './sample-book.js';

const SAMPLE_SOURCE_URL = 'builtin://luminaread-sample-v1';

const COVER_PALETTES = [
  ['#1e293b', '#334155', '#f59e0b'],
  ['#312e81', '#4338ca', '#fbbf24'],
  ['#14532d', '#166534', '#fde047'],
  ['#7c2d12', '#9a3412', '#fed7aa'],
  ['#4c1d95', '#6d28d9', '#ddd6fe'],
  ['#164e63', '#155e75', '#67e8f9'],
  ['#881337', '#9f1239', '#fecdd3'],
];

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatFileSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function buildFallbackCoverHtml(book) {
  const [c1, c2, accent] = COVER_PALETTES[hashString(book.title || book.id) % COVER_PALETTES.length];
  return `
    <div class="book-cover-fallback" style="background: linear-gradient(145deg, ${c1}, ${c2});">
      <div class="book-cover-accent" style="background: ${accent};"></div>
      <div class="book-cover-fallback-title">${escapeHtml(book.title)}</div>
      <div class="book-cover-fallback-author">${escapeHtml(book.author)}</div>
    </div>
  `;
}

export function createLibraryController({ onOpenBook, showToast }) {
  const els = {
    view: document.getElementById('library-view'),
    grid: document.getElementById('book-grid'),
    empty: document.getElementById('library-empty'),
    noMatch: document.getElementById('library-no-match'),
    stats: document.getElementById('library-stats'),
    search: document.getElementById('lib-search'),
    sort: document.getElementById('lib-sort'),
    filterBtns: Array.from(document.querySelectorAll('[data-lib-filter]')),
    fileInput: document.getElementById('file-input'),
    btnUpload: document.getElementById('btn-upload-book'),
    btnUploadEmpty: document.getElementById('btn-upload-empty'),
    btnUrl: document.getElementById('btn-open-url'),
    btnUrlEmpty: document.getElementById('btn-url-empty'),
    btnSample: document.getElementById('btn-sample-book'),
    btnSampleEmpty: document.getElementById('btn-sample-empty'),
    dropOverlay: document.getElementById('drop-overlay'),

    // URL Modal
    urlModal: document.getElementById('url-modal'),
    urlForm: document.getElementById('url-form'),
    urlInput: document.getElementById('url-input'),
    proxyInput: document.getElementById('proxy-input'),
    urlStatus: document.getElementById('url-status'),
    urlSubmitBtn: document.getElementById('url-submit-btn'),
    urlCloseBtns: Array.from(document.querySelectorAll('[data-close-url-modal]')),
    urlPresetBtns: Array.from(document.querySelectorAll('[data-url-preset]')),

    // Delete Modal
    deleteModal: document.getElementById('delete-modal'),
    deleteBookName: document.getElementById('delete-book-name'),
    deleteConfirmBtn: document.getElementById('delete-confirm-btn'),
    deleteCloseBtns: Array.from(document.querySelectorAll('[data-close-delete-modal]')),
  };

  let allBooks = [];
  let currentFilter = 'all';
  let currentSort = 'recent';
  let searchQuery = '';
  let pendingDeleteId = null;
  let dragCounter = 0;

  async function importArrayBuffer(buffer, { fileName = 'Buku.epub', sourceUrl = '' } = {}) {
    if (!isZipBuffer(buffer)) {
      throw new Error('File bukan arsip EPUB atau CBZ yang valid.');
    }

    const parsed = await parseBook(buffer, fileName);
    const now = Date.now();
    const bookMeta = {
      id: generateId(),
      format: parsed.format || 'epub',
      title: parsed.metadata.title,
      author: parsed.metadata.author,
      publisher: parsed.metadata.publisher,
      language: parsed.metadata.language,
      description: parsed.metadata.description,
      coverDataUrl: parsed.coverDataUrl,
      chapterCount: parsed.chapterCount,
      fileSize: buffer.byteLength,
      sourceUrl,
      addedAt: now,
      lastOpenedAt: 0,
      progress: 0,
      currentChapter: 0,
      chapterProgress: 0,
    };
    parsed.destroy();

    await saveBook(bookMeta, buffer);
    return bookMeta;
  }

  function isSupportedFile(file) {
    const name = (file.name || '').toLowerCase();
    return (
      name.endsWith('.epub') ||
      name.endsWith('.cbz') ||
      file.type === 'application/epub+zip' ||
      file.type === 'application/vnd.comicbook+zip' ||
      file.type === 'application/x-cbz'
    );
  }

  async function importFiles(fileList) {
    const files = Array.from(fileList || []).filter(isSupportedFile);
    if (files.length === 0) {
      showToast('Pilih file berformat .epub atau .cbz.', 'warning');
      return;
    }

    let imported = 0;
    let lastBook = null;

    for (const file of files) {
      try {
        const buffer = await file.arrayBuffer();
        lastBook = await importArrayBuffer(buffer, { fileName: file.name });
        imported++;
      } catch (err) {
        console.error('Gagal mengimpor file:', file.name, err);
        showToast(`Gagal membuka "${file.name}": ${err.message}`, 'error');
      }
    }

    if (imported > 0) {
      await refresh();
      showToast(
        imported === 1
          ? `"${lastBook.title}" ditambahkan ke perpustakaan.`
          : `${imported} buku ditambahkan ke perpustakaan.`,
        'success'
      );
      if (imported === 1 && lastBook) {
        onOpenBook(lastBook);
      }
    }
  }

  async function openSampleBook() {
    try {
      const existing = allBooks.find((b) => b.sourceUrl === SAMPLE_SOURCE_URL);
      if (existing) {
        onOpenBook(existing);
        return;
      }
      const buffer = buildSampleEpubBuffer();
      const bookMeta = await importArrayBuffer(buffer, {
        fileName: 'Seni-Membaca-di-Era-Digital.epub',
        sourceUrl: SAMPLE_SOURCE_URL,
      });
      await refresh();
      showToast('Buku contoh siap dibaca!', 'success');
      onOpenBook(bookMeta);
    } catch (err) {
      console.error(err);
      showToast(`Gagal memuat buku contoh: ${err.message}`, 'error');
    }
  }

  function openUrlModal() {
    els.urlStatus.innerHTML = '';
    els.urlStatus.className = 'modal-status';
    els.urlModal.hidden = false;
    setTimeout(() => els.urlInput.focus(), 40);
  }

  function closeUrlModal() {
    els.urlModal.hidden = true;
  }

  async function handleUrlSubmit(e) {
    e.preventDefault();
    const rawUrl = els.urlInput.value.trim();
    const proxyPrefix = els.proxyInput.value.trim();

    if (!rawUrl) {
      setUrlStatus('Masukkan tautan URL file .epub atau .cbz terlebih dahulu.', 'error');
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('Protokol URL harus http:// atau https://');
      }
    } catch {
      setUrlStatus('Format URL tidak valid. Pastikan diawali https:// atau http://.', 'error');
      return;
    }

    const fetchUrl = proxyPrefix ? `${proxyPrefix}${encodeURIComponent(rawUrl)}` : rawUrl;
    const fileName = decodeURIComponent(parsedUrl.pathname.split('/').pop() || 'Online-Book.epub');

    els.urlSubmitBtn.disabled = true;
    els.urlSubmitBtn.textContent = 'Mengunduh...';
    setUrlStatus('Sedang mengunduh file EPUB / CBZ dari URL...', 'info');

    try {
      const res = await fetch(fetchUrl);
      if (!res.ok) {
        throw new Error(`Server mengembalikan status HTTP ${res.status}.`);
      }

      const buffer = await res.arrayBuffer();
      if (!isZipBuffer(buffer)) {
        throw new Error(
          'Tautan tersebut tidak mengembalikan file .epub atau .cbz langsung (kemungkinan halaman HTML atau butuh login).'
        );
      }

      const bookMeta = await importArrayBuffer(buffer, { fileName, sourceUrl: rawUrl });
      await refresh();
      closeUrlModal();
      els.urlInput.value = '';
      showToast(`"${bookMeta.title}" berhasil diunduh & disimpan!`, 'success');
      onOpenBook(bookMeta);
    } catch (err) {
      const isNetworkOrCors = err instanceof TypeError || /failed to fetch|networkerror|cors/i.test(err.message);
      if (isNetworkOrCors) {
        setUrlStatus(
          `<strong>Gagal mengunduh langsung (diblokir CORS atau jaringan).</strong><br/>
          Server sumber tidak mengizinkan akses lintas-domain dari browser. Anda bisa mengisi kolom <em>Proxy CORS</em> di atas, atau
          <a href="${escapeHtml(rawUrl)}" target="_blank" rel="noopener noreferrer">unduh file .epub ini secara manual</a> lalu seret (drag &amp; drop) ke halaman perpustakaan.`,
          'error',
          true
        );
      } else {
        setUrlStatus(err.message, 'error');
      }
    } finally {
      els.urlSubmitBtn.disabled = false;
      els.urlSubmitBtn.textContent = 'Unduh & Buka Buku';
    }
  }

  function setUrlStatus(msg, type = 'info', isHtml = false) {
    els.urlStatus.className = `modal-status is-${type}`;
    if (isHtml) {
      els.urlStatus.innerHTML = msg;
    } else {
      els.urlStatus.textContent = msg;
    }
  }

  function openDeleteModal(book) {
    pendingDeleteId = book.id;
    els.deleteBookName.textContent = book.title;
    els.deleteModal.hidden = false;
  }

  function closeDeleteModal() {
    pendingDeleteId = null;
    els.deleteModal.hidden = true;
  }

  async function confirmDelete() {
    if (!pendingDeleteId) return;
    try {
      await deleteBook(pendingDeleteId);
      closeDeleteModal();
      await refresh();
      showToast('Buku berhasil dihapus dari perpustakaan.', 'info');
    } catch (err) {
      showToast(`Gagal menghapus buku: ${err.message}`, 'error');
    }
  }

  function getFilteredBooks() {
    const q = searchQuery.trim().toLowerCase();
    let list = allBooks.filter((b) => {
      if (q) {
        const hay = `${b.title || ''} ${b.author || ''} ${b.publisher || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const p = Math.round(b.progress || 0);
      if (currentFilter === 'reading') return p > 0 && p < 99;
      if (currentFilter === 'finished') return p >= 99;
      if (currentFilter === 'new') return p === 0;
      return true;
    });

    list.sort((a, b) => {
      if (currentSort === 'title') {
        return (a.title || '').localeCompare(b.title || '', 'id');
      }
      if (currentSort === 'added') {
        return (b.addedAt || 0) - (a.addedAt || 0);
      }
      // recent: prioritize lastOpenedAt, then addedAt
      const aTime = a.lastOpenedAt || a.addedAt || 0;
      const bTime = b.lastOpenedAt || b.addedAt || 0;
      return bTime - aTime;
    });

    return list;
  }

  function render() {
    const total = allBooks.length;
    els.stats.textContent = total === 0
      ? 'Belum ada buku di rak'
      : `${total} buku tersimpan secara lokal`;

    if (total === 0) {
      els.empty.hidden = false;
      els.noMatch.hidden = true;
      els.grid.innerHTML = '';
      return;
    }

    els.empty.hidden = true;
    const visible = getFilteredBooks();
    if (visible.length === 0) {
      els.noMatch.hidden = false;
      els.grid.innerHTML = '';
      return;
    }

    els.noMatch.hidden = true;
    els.grid.innerHTML = visible.map((book) => {
      const pct = Math.min(100, Math.max(0, Math.round(book.progress || 0)));
      const isCbz = book.format === 'cbz';
      const badgeLabel = pct >= 99 ? 'Selesai' : pct > 0 ? `${pct}%` : 'Baru';
      const badgeClass = pct >= 99 ? 'is-done' : pct > 0 ? 'is-reading' : 'is-new';
      const coverHtml = book.coverDataUrl
        ? `<img src="${book.coverDataUrl}" alt="Sampul ${escapeHtml(book.title)}" loading="lazy"/>`
        : buildFallbackCoverHtml(book);

      return `
        <article class="book-card" data-book-id="${escapeHtml(book.id)}" tabindex="0" role="button" aria-label="Buka ${isCbz ? 'komik' : 'buku'} ${escapeHtml(book.title)}">
          <div class="book-cover-wrap">
            <div class="book-cover">
              ${coverHtml}
              <div class="book-spine-sheen"></div>
            </div>
            <span class="book-badge ${badgeClass}">${badgeLabel}</span>
            ${isCbz ? '<span class="book-format-pill">CBZ</span>' : ''}
            <button type="button" class="book-delete-btn" data-delete-id="${escapeHtml(book.id)}" title="Hapus buku" aria-label="Hapus ${escapeHtml(book.title)}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
            </button>
          </div>
          <div class="book-info">
            <h3 class="book-title" title="${escapeHtml(book.title)}">${escapeHtml(book.title)}</h3>
            <p class="book-author" title="${escapeHtml(book.author)}">${escapeHtml(book.author)}</p>
            <div class="book-meta-row">
              <span>${book.chapterCount || 1} ${isCbz ? 'hal.' : 'bab'}</span>
              <span>${formatFileSize(book.fileSize)}</span>
            </div>
            <div class="book-progress-track" aria-hidden="true">
              <div class="book-progress-fill" style="width: ${pct}%;"></div>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  async function refresh() {
    allBooks = await listBooks();
    render();
  }

  // Event listeners
  els.btnUpload?.addEventListener('click', () => els.fileInput.click());
  els.btnUploadEmpty?.addEventListener('click', () => els.fileInput.click());
  els.fileInput?.addEventListener('change', (e) => {
    if (e.target.files?.length) {
      importFiles(e.target.files);
      e.target.value = '';
    }
  });

  els.btnUrl?.addEventListener('click', openUrlModal);
  els.btnUrlEmpty?.addEventListener('click', openUrlModal);
  els.urlCloseBtns.forEach((btn) => btn.addEventListener('click', closeUrlModal));
  els.urlModal?.addEventListener('click', (e) => {
    if (e.target === els.urlModal) closeUrlModal();
  });
  els.urlForm?.addEventListener('submit', handleUrlSubmit);
  els.urlPresetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.urlInput.value = btn.getAttribute('data-url-preset') || '';
      els.urlInput.focus();
    });
  });

  els.btnSample?.addEventListener('click', openSampleBook);
  els.btnSampleEmpty?.addEventListener('click', openSampleBook);

  els.deleteCloseBtns.forEach((btn) => btn.addEventListener('click', closeDeleteModal));
  els.deleteModal?.addEventListener('click', (e) => {
    if (e.target === els.deleteModal) closeDeleteModal();
  });
  els.deleteConfirmBtn?.addEventListener('click', confirmDelete);

  els.search?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    render();
  });

  els.sort?.addEventListener('change', (e) => {
    currentSort = e.target.value;
    render();
  });

  els.filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      currentFilter = btn.getAttribute('data-lib-filter') || 'all';
      els.filterBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      render();
    });
  });

  // Card click & delete delegation
  els.grid?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn) {
      e.stopPropagation();
      const book = allBooks.find((b) => b.id === delBtn.getAttribute('data-delete-id'));
      if (book) openDeleteModal(book);
      return;
    }
    const card = e.target.closest('[data-book-id]');
    if (card) {
      const book = allBooks.find((b) => b.id === card.getAttribute('data-book-id'));
      if (book) onOpenBook(book);
    }
  });

  els.grid?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const card = e.target.closest('[data-book-id]');
      if (card && !e.target.closest('[data-delete-id]')) {
        e.preventDefault();
        const book = allBooks.find((b) => b.id === card.getAttribute('data-book-id'));
        if (book) onOpenBook(book);
      }
    }
  });

  // Drag & Drop anywhere on Library view
  window.addEventListener('dragenter', (e) => {
    if (els.view.hidden) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragCounter++;
    els.dropOverlay.hidden = false;
  });

  window.addEventListener('dragover', (e) => {
    if (els.view.hidden) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });

  window.addEventListener('dragleave', (e) => {
    if (els.view.hidden) return;
    dragCounter = Math.max(0, dragCounter - 1);
    if (dragCounter === 0) els.dropOverlay.hidden = true;
  });

  window.addEventListener('drop', (e) => {
    if (els.view.hidden) return;
    e.preventDefault();
    dragCounter = 0;
    els.dropOverlay.hidden = true;
    if (e.dataTransfer?.files?.length) {
      importFiles(e.dataTransfer.files);
    }
  });

  return {
    refresh,
    importFiles,
    openSampleBook,
    openUrlModal,
    closeModals: () => {
      closeUrlModal();
      closeDeleteModal();
    },
  };
}
