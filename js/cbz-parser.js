/**
 * Native CBZ (Comic Book ZIP Archive) Parser.
 * Supports natural page sorting, optional ComicInfo.xml metadata,
 * thumbnail cover generation, folder-based TOC, and lazy Blob URL loading.
 */

import { openZip, isZipBuffer } from './zip.js';

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const domParser = new DOMParser();

const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

function guessImageMime(path) {
  const ext = String(path || '').split('.').pop().toLowerCase();
  return MIME_BY_EXT[ext] || 'image/jpeg';
}

function isIgnoredEntry(path) {
  const norm = String(path || '').replace(/\\/g, '/');
  if (norm.startsWith('__MACOSX/') || norm.includes('/__MACOSX/')) return true;
  const base = norm.split('/').pop() || '';
  if (base.startsWith('.') || base.startsWith('._') || base.toLowerCase() === 'thumbs.db') {
    return true;
  }
  return false;
}

function getFolderName(path) {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

function getXmlTagText(doc, tagName) {
  const el = doc.getElementsByTagName(tagName)[0];
  return (el?.textContent || '').trim();
}

function bytesToDataUrl(bytes, mimeType) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

/**
 * Downscale a large comic cover image into a crisp lightweight thumbnail Data URL
 * so IndexedDB bookshelf listing stays fast.
 */
async function createCoverThumbnail(blob, fallbackBytes, mimeType) {
  try {
    const tempUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = tempUrl;
      });
      const maxWidth = 420;
      const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, targetW, targetH);
        return canvas.toDataURL('image/jpeg', 0.82);
      }
    } finally {
      URL.revokeObjectURL(tempUrl);
    }
  } catch {
    // Fallback to raw base64 if canvas/image decode fails
  }
  return bytesToDataUrl(fallbackBytes, mimeType);
}

/**
 * Parse a CBZ ArrayBuffer into an interactive Book controller compatible with reader-engine.
 */
export async function parseCbz(arrayBuffer, fallbackTitle = 'Komik Tanpa Judul') {
  if (!isZipBuffer(arrayBuffer)) {
    throw new Error('File bukan arsip CBZ/ZIP yang valid.');
  }

  const zip = openZip(arrayBuffer);
  const allEntries = zip.listEntries();

  // 1. Collect & naturally sort comic image pages
  const pageEntries = allEntries
    .filter((name) => !isIgnoredEntry(name) && IMAGE_EXT_REGEX.test(name))
    .sort((a, b) => naturalCollator.compare(a, b));

  if (pageEntries.length === 0) {
    throw new Error('Arsip CBZ ini tidak berisi file gambar (JPG/PNG/WebP/GIF).');
  }

  // 2. Parse optional ComicInfo.xml metadata
  const cleanFallback = fallbackTitle.replace(/\.(cbz|zip)$/i, '').trim() || 'Komik Tanpa Judul';
  const metadata = {
    title: cleanFallback,
    author: 'Komik CBZ',
    language: 'id',
    publisher: '',
    description: '',
    identifier: '',
  };
  let defaultDirection = 'ltr';

  const comicInfoPath = allEntries.find(
    (name) => !isIgnoredEntry(name) && name.split('/').pop().toLowerCase() === 'comicinfo.xml'
  );
  if (comicInfoPath) {
    const xmlText = await zip.getText(comicInfoPath);
    if (xmlText) {
      const doc = domParser.parseFromString(xmlText, 'application/xml');
      if (!doc.querySelector('parsererror')) {
        const series = getXmlTagText(doc, 'Series');
        const title = getXmlTagText(doc, 'Title');
        const number = getXmlTagText(doc, 'Number');
        const writer = getXmlTagText(doc, 'Writer') || getXmlTagText(doc, 'Penciller') || getXmlTagText(doc, 'Artist');
        const publisher = getXmlTagText(doc, 'Publisher');
        const summary = getXmlTagText(doc, 'Summary');
        const lang = getXmlTagText(doc, 'LanguageISO');
        const manga = getXmlTagText(doc, 'Manga').toLowerCase();

        if (series && title && series.toLowerCase() !== title.toLowerCase()) {
          metadata.title = number ? `${series} #${number} — ${title}` : `${series} — ${title}`;
        } else if (title) {
          metadata.title = title;
        } else if (series) {
          metadata.title = number ? `${series} #${number}` : series;
        }
        if (writer) metadata.author = writer;
        if (publisher) metadata.publisher = publisher;
        if (summary) metadata.description = summary;
        if (lang) metadata.language = lang;
        if (manga === 'yesandrighttoleft' || manga === 'yes') {
          defaultDirection = 'rtl';
        }
      }
    }
  }

  // 3. Extract Cover thumbnail from first page
  let coverDataUrl = '';
  const firstPath = pageEntries[0];
  const firstMime = guessImageMime(firstPath);
  const firstBytes = await zip.getBytes(firstPath);
  if (firstBytes && firstBytes.length > 0) {
    const firstBlob = new Blob([firstBytes], { type: firstMime });
    coverDataUrl = await createCoverThumbnail(firstBlob, firstBytes, firstMime);
  }

  // 4. Build Table of Contents (folder-grouped if multi-folder, else page list / milestones)
  const folderFirstPage = new Map();
  pageEntries.forEach((p, idx) => {
    const folder = getFolderName(p);
    if (folder && !folderFirstPage.has(folder)) {
      folderFirstPage.set(folder, idx);
    }
  });

  let toc = [];
  if (folderFirstPage.size > 1) {
    for (const [folder, pageIdx] of folderFirstPage.entries()) {
      const label = folder.split('/').pop() || folder;
      toc.push({
        label: `${label} (Hal. ${pageIdx + 1})`,
        href: pageEntries[pageIdx],
        fullPath: pageEntries[pageIdx],
        hash: '',
        chapterIndex: pageIdx,
        children: [],
      });
    }
  } else if (pageEntries.length <= 40) {
    toc = pageEntries.map((p, idx) => ({
      label: `Halaman ${idx + 1}`,
      href: p,
      fullPath: p,
      hash: '',
      chapterIndex: idx,
      children: [],
    }));
  } else {
    // Milestone entries every 10 pages for long comics
    const step = 10;
    for (let idx = 0; idx < pageEntries.length; idx += step) {
      toc.push({
        label: `Halaman ${idx + 1}`,
        href: pageEntries[idx],
        fullPath: pageEntries[idx],
        hash: '',
        chapterIndex: idx,
        children: [],
      });
    }
    const lastIdx = pageEntries.length - 1;
    if (toc[toc.length - 1]?.chapterIndex !== lastIdx) {
      toc.push({
        label: `Halaman ${lastIdx + 1} (Akhir)`,
        href: pageEntries[lastIdx],
        fullPath: pageEntries[lastIdx],
        hash: '',
        chapterIndex: lastIdx,
        children: [],
      });
    }
  }

  // 5. Lazy Blob URL cache & true pre-rendering (decoded Image cache)
  const blobUrlCache = new Map();
  const pendingLoads = new Map();
  const readyImages = new Map();
  const pendingImages = new Map();
  let preRenderSession = 0;
  let isDestroyed = false;

  async function getPageUrl(index) {
    if (isDestroyed || index < 0 || index >= pageEntries.length) return '';
    if (blobUrlCache.has(index)) return blobUrlCache.get(index);
    if (pendingLoads.has(index)) return pendingLoads.get(index);

    const promise = (async () => {
      const path = pageEntries[index];
      const mime = guessImageMime(path);
      const blob = await zip.getBlob(path, mime);
      if (!blob || isDestroyed) {
        pendingLoads.delete(index);
        return '';
      }
      const url = URL.createObjectURL(blob);
      blobUrlCache.set(index, url);
      pendingLoads.delete(index);
      return url;
    })();

    pendingLoads.set(index, promise);
    return promise;
  }

  function getReadyImage(index) {
    return readyImages.get(index) || null;
  }

  async function getPreRenderedImage(index) {
    if (isDestroyed || index < 0 || index >= pageEntries.length) return null;
    if (readyImages.has(index)) return readyImages.get(index);
    if (pendingImages.has(index)) return pendingImages.get(index);

    const promise = (async () => {
      try {
        const url = await getPageUrl(index);
        if (!url || isDestroyed) return null;

        const img = new Image();
        img.className = 'comic-page-img';
        img.alt = `Halaman ${index + 1}`;
        img.draggable = false;
        img.decoding = 'async';
        img.src = url;

        if (typeof img.decode === 'function') {
          try {
            await img.decode();
          } catch {
            if (!img.complete) {
              await new Promise((resolve) => {
                img.onload = resolve;
                img.onerror = resolve;
              });
            }
          }
        } else if (!img.complete) {
          await new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        }

        if (isDestroyed) return null;
        readyImages.set(index, img);
        return img;
      } finally {
        pendingImages.delete(index);
      }
    })();

    pendingImages.set(index, promise);
    return promise;
  }

  /**
   * Pre-render and decode the next N slides ahead (and 1 slide behind) in priority order.
   * Evicts decoded bitmaps far from the current page to keep memory bounded.
   */
  function preRenderSlides(
    anchorIndex,
    { forwardSlides = 3, backwardSlides = 1, pagesPerSlide = 1, backwardAnchor = anchorIndex } = {}
  ) {
    if (isDestroyed) return;
    const session = ++preRenderSession;
    const forwardCount = forwardSlides * pagesPerSlide;
    const backwardCount = backwardSlides * pagesPerSlide;

    const queue = [];
    for (let d = 1; d <= forwardCount; d++) {
      const idx = anchorIndex + d;
      if (idx < pageEntries.length) queue.push(idx);
    }
    for (let d = 1; d <= backwardCount; d++) {
      const idx = backwardAnchor - d;
      if (idx >= 0) queue.push(idx);
    }

    // Evict decoded bitmaps outside sliding window (keep Blob URLs for quick re-decode)
    const keepRadius = Math.max(12, forwardCount + backwardCount + 6);
    for (const key of Array.from(readyImages.keys())) {
      if (Math.abs(key - anchorIndex) > keepRadius) {
        readyImages.delete(key);
      }
    }

    (async () => {
      for (const idx of queue) {
        if (isDestroyed || session !== preRenderSession) return;
        if (!readyImages.has(idx)) {
          await getPreRenderedImage(idx);
        }
      }
    })();
  }

  function preloadAround(index, radius = 3) {
    preRenderSlides(index, { forwardSlides: radius, backwardSlides: 1, pagesPerSlide: 1 });
  }

  function getChapterTitle(index) {
    const clamped = Math.max(0, Math.min(pageEntries.length - 1, index));
    const folder = getFolderName(pageEntries[clamped]);
    if (folder && folderFirstPage.size > 1) {
      const folderLabel = folder.split('/').pop() || folder;
      return `${folderLabel} • Hal. ${clamped + 1} / ${pageEntries.length}`;
    }
    return `Halaman ${clamped + 1} / ${pageEntries.length}`;
  }

  function destroy() {
    isDestroyed = true;
    preRenderSession++;
    for (const url of blobUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    blobUrlCache.clear();
    pendingLoads.clear();
    readyImages.clear();
    pendingImages.clear();
  }

  return {
    format: 'cbz',
    isComic: true,
    defaultDirection,
    metadata,
    coverDataUrl,
    toc,
    pages: pageEntries,
    spine: pageEntries.map((p, i) => ({ idref: `page-${i}`, href: p, fullPath: p })),
    chapterCount: pageEntries.length,
    pageCount: pageEntries.length,
    getChapterTitle,
    getPageUrl,
    getReadyImage,
    getPreRenderedImage,
    preRenderSlides,
    preloadAround,
    getChapter: async (idx) => ({
      index: idx,
      title: getChapterTitle(idx),
      html: '',
      css: '',
      textContent: '',
      fullPath: pageEntries[idx] || '',
    }),
    getChapterPlainText: async () => '',
    getChapterWeights: async () => new Array(pageEntries.length).fill(1),
    destroy,
  };
}
