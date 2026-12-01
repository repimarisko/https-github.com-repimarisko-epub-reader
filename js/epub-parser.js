/**
 * Custom EPUB 2 & EPUB 3 Parser and Sanitized Chapter Renderer.
 * Handles container.xml, OPF metadata/manifest/spine, cover extraction,
 * EPUB 3 Nav & EPUB 2 NCX TOC, relative resource Blob URLs, and scoped CSS.
 */

import { openZip, isZipBuffer } from './zip.js';

const domParser = new DOMParser();

const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  css: 'text/css',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  mp4: 'video/mp4',
  xhtml: 'application/xhtml+xml',
  html: 'text/html',
  htm: 'text/html',
};

function guessMime(path, fallback = 'application/octet-stream') {
  const ext = String(path || '').split('.').pop().toLowerCase();
  return MIME_BY_EXT[ext] || fallback;
}

export function getDirname(path) {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx + 1);
}

/**
 * Resolve a relative path against a base directory inside the EPUB archive.
 */
export function resolveEpubPath(baseDir, relPath) {
  if (!relPath) return '';
  const clean = relPath.split('#')[0].split('?')[0];
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    // Keep original if malformed percent-encoding
  }

  const combined = decoded.startsWith('/') ? decoded.slice(1) : `${baseDir}${decoded}`;
  const parts = combined.split('/');
  const resolved = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function splitHrefAndHash(href) {
  if (!href) return { path: '', hash: '' };
  const idx = href.indexOf('#');
  if (idx === -1) return { path: href, hash: '' };
  return { path: href.slice(0, idx), hash: href.slice(idx + 1) };
}

function parseXml(xmlText) {
  const doc = domParser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return domParser.parseFromString(xmlText, 'text/html');
  }
  return doc;
}

function parseXhtml(xhtmlText) {
  const doc = domParser.parseFromString(xhtmlText, 'application/xhtml+xml');
  if (doc.querySelector('parsererror') || !doc.body) {
    return domParser.parseFromString(xhtmlText, 'text/html');
  }
  return doc;
}

function getElementsByLocalName(root, localName) {
  const target = localName.toLowerCase();
  const result = [];
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if ((el.localName || el.nodeName).toLowerCase() === target) {
      result.push(el);
    }
  }
  return result;
}

function getFirstTextByLocalName(root, localName) {
  const els = getElementsByLocalName(root, localName);
  for (const el of els) {
    const text = (el.textContent || '').trim();
    if (text) return text;
  }
  return '';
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
 * Scope book CSS rules under `.epub-chapter-body` so publisher styles
 * never leak into the reader chrome.
 */
function scopeBookCss(cssText, scopeSelector = '.epub-chapter-body') {
  if (!cssText) return '';
  // Remove comments and @import/@charset/@namespace rules
  let cleaned = cssText
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@(import|charset|namespace)[^;]*;/gi, '');

  // Rewrite selectors outside @-blocks cleanly (including minified @media blocks)
  return cleaned.replace(/(^|[{}\n])\s*([^{}@]+?)\s*\{/g, (match, prefix, selectorGroup) => {
    const trimmed = selectorGroup.trim();
    if (!trimmed || trimmed.startsWith('@') || /^(from|to|\d+%)$/i.test(trimmed)) {
      return match;
    }
    const scoped = trimmed
      .split(',')
      .map((sel) => {
        const s = sel.trim();
        if (!s) return '';
        // Replace html/body selectors with the scope container itself
        if (/^(html|body)(\s|$|:|\.|#)/i.test(s)) {
          return s.replace(/^(html|body)/i, scopeSelector);
        }
        return `${scopeSelector} ${s}`;
      })
      .filter(Boolean)
      .join(', ');
    return `${prefix}\n${scoped} {`;
  });
}

const DANGEROUS_TAGS = new Set([
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed',
  'applet', 'form', 'input', 'button', 'textarea', 'select',
  'meta', 'base', 'link', 'title', 'noscript',
]);

/**
 * Parse an EPUB ArrayBuffer into an interactive EpubBook controller.
 */
export async function parseEpub(arrayBuffer, fallbackTitle = 'Buku Tanpa Judul') {
  if (!isZipBuffer(arrayBuffer)) {
    throw new Error('File tidak valid. Pastikan file berformat .epub yang benar.');
  }

  const zip = openZip(arrayBuffer);

  // 1. Locate OPF path from META-INF/container.xml
  const containerXml = await zip.getText('META-INF/container.xml');
  let opfPath = '';
  if (containerXml) {
    const containerDoc = parseXml(containerXml);
    const rootfiles = getElementsByLocalName(containerDoc, 'rootfile');
    if (rootfiles.length > 0) {
      opfPath = rootfiles[0].getAttribute('full-path') || '';
    }
  }
  if (!opfPath) {
    opfPath = zip.listEntries().find((p) => p.toLowerCase().endsWith('.opf')) || '';
  }
  if (!opfPath) {
    throw new Error('File OPF tidak ditemukan di dalam arsip EPUB.');
  }

  const opfText = await zip.getText(opfPath);
  if (!opfText) {
    throw new Error(`Gagal membaca file OPF: ${opfPath}`);
  }

  const opfDoc = parseXml(opfText);
  const opfDir = getDirname(opfPath);

  // 2. Extract Metadata
  const metadataEl = getElementsByLocalName(opfDoc, 'metadata')[0] || opfDoc;
  const cleanFallback = fallbackTitle.replace(/\.epub$/i, '').trim() || 'Buku Tanpa Judul';
  const metadata = {
    title: getFirstTextByLocalName(metadataEl, 'title') || cleanFallback,
    author: getFirstTextByLocalName(metadataEl, 'creator') || 'Penulis Tidak Diketahui',
    language: getFirstTextByLocalName(metadataEl, 'language') || 'id',
    publisher: getFirstTextByLocalName(metadataEl, 'publisher') || '',
    description: getFirstTextByLocalName(metadataEl, 'description') || '',
    identifier: getFirstTextByLocalName(metadataEl, 'identifier') || '',
  };

  // 3. Parse Manifest
  const manifest = new Map();
  const manifestByPath = new Map();
  const manifestItems = getElementsByLocalName(opfDoc, 'item');
  for (const item of manifestItems) {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    const mediaType = (item.getAttribute('media-type') || guessMime(href)).toLowerCase();
    const properties = (item.getAttribute('properties') || '').split(/\s+/).filter(Boolean);
    const fullPath = resolveEpubPath(opfDir, href);

    const record = { id, href, fullPath, mediaType, properties };
    if (id) manifest.set(id, record);
    if (fullPath) manifestByPath.set(fullPath.toLowerCase(), record);
  }

  // 4. Parse Spine
  const spineEl = getElementsByLocalName(opfDoc, 'spine')[0];
  const tocNcxId = spineEl ? (spineEl.getAttribute('toc') || '') : '';
  const itemrefs = getElementsByLocalName(opfDoc, 'itemref');

  const allSpine = [];
  for (const ref of itemrefs) {
    const idref = ref.getAttribute('idref');
    const linear = (ref.getAttribute('linear') || 'yes').toLowerCase() !== 'no';
    const item = manifest.get(idref);
    if (item) {
      allSpine.push({
        idref,
        href: item.href,
        fullPath: item.fullPath,
        mediaType: item.mediaType,
        linear,
      });
    }
  }

  const spine = allSpine.filter((s) => s.linear);
  const effectiveSpine = spine.length > 0 ? spine : allSpine;
  if (effectiveSpine.length === 0) {
    throw new Error('EPUB ini tidak memiliki daftar bab (spine kosong).');
  }

  const spineIndexByPath = new Map();
  effectiveSpine.forEach((item, idx) => {
    spineIndexByPath.set(item.fullPath.toLowerCase(), idx);
  });

  // 5. Extract Cover Image as Data URL
  let coverDataUrl = '';
  let coverItem = Array.from(manifest.values()).find((m) => m.properties.includes('cover-image'));
  if (!coverItem) {
    const metaEls = getElementsByLocalName(metadataEl, 'meta');
    for (const meta of metaEls) {
      if ((meta.getAttribute('name') || '').toLowerCase() === 'cover') {
        const content = meta.getAttribute('content') || '';
        coverItem = manifest.get(content) || manifestByPath.get(resolveEpubPath(opfDir, content).toLowerCase());
        if (coverItem) break;
      }
    }
  }
  if (!coverItem) {
    coverItem = Array.from(manifest.values()).find(
      (m) => m.mediaType.startsWith('image/') && /cover/i.test(`${m.id} ${m.href}`)
    );
  }
  if (coverItem && coverItem.mediaType.startsWith('image/')) {
    const coverBytes = await zip.getBytes(coverItem.fullPath);
    if (coverBytes && coverBytes.length > 0) {
      coverDataUrl = bytesToDataUrl(coverBytes, coverItem.mediaType);
    }
  }

  // 6. Parse Table of Contents (EPUB 3 Nav -> EPUB 2 NCX -> Spine fallback)
  let toc = [];

  const navItem = Array.from(manifest.values()).find((m) => m.properties.includes('nav'));
  if (navItem) {
    const navText = await zip.getText(navItem.fullPath);
    if (navText) {
      const navDoc = parseXhtml(navText);
      const navDir = getDirname(navItem.fullPath);
      const navEls = getElementsByLocalName(navDoc, 'nav');
      let tocNav = navEls.find((n) => {
        const epubType = n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '';
        const role = n.getAttribute('role') || '';
        return /\btoc\b/i.test(epubType) || /doc-toc/i.test(role);
      }) || navEls[0];

      if (tocNav) {
        const parseOl = (olEl) => {
          const items = [];
          for (const child of Array.from(olEl.children)) {
            if ((child.localName || child.nodeName).toLowerCase() !== 'li') continue;
            const link = Array.from(child.children).find((c) => (c.localName || c.nodeName).toLowerCase() === 'a');
            const span = Array.from(child.children).find((c) => (c.localName || c.nodeName).toLowerCase() === 'span');
            const subOl = Array.from(child.children).find((c) => (c.localName || c.nodeName).toLowerCase() === 'ol');

            const label = ((link || span)?.textContent || '').replace(/\s+/g, ' ').trim();
            const rawHref = link?.getAttribute('href') || '';
            const { path, hash } = splitHrefAndHash(rawHref);
            const fullPath = path ? resolveEpubPath(navDir, path) : '';
            const chapterIndex = fullPath ? (spineIndexByPath.get(fullPath.toLowerCase()) ?? -1) : -1;

            const children = subOl ? parseOl(subOl) : [];
            if (label && (chapterIndex >= 0 || children.length > 0)) {
              items.push({ label, href: rawHref, fullPath, hash, chapterIndex, children });
            }
          }
          return items;
        };
        const rootOl = getElementsByLocalName(tocNav, 'ol')[0];
        if (rootOl) toc = parseOl(rootOl);
      }
    }
  }

  if (toc.length === 0) {
    const ncxItem = (tocNcxId && manifest.get(tocNcxId))
      || Array.from(manifest.values()).find((m) => m.mediaType === 'application/x-dtbncx+xml' || m.href.toLowerCase().endsWith('.ncx'));
    if (ncxItem) {
      const ncxText = await zip.getText(ncxItem.fullPath);
      if (ncxText) {
        const ncxDoc = parseXml(ncxText);
        const ncxDir = getDirname(ncxItem.fullPath);
        const navMap = getElementsByLocalName(ncxDoc, 'navMap')[0];
        if (navMap) {
          const parseNavPoints = (parent) => {
            const items = [];
            for (const child of Array.from(parent.children)) {
              if ((child.localName || child.nodeName).toLowerCase() !== 'navpoint') continue;
              const labelEl = getElementsByLocalName(child, 'text')[0];
              const contentEl = Array.from(child.children).find((c) => (c.localName || c.nodeName).toLowerCase() === 'content');
              const label = (labelEl?.textContent || '').replace(/\s+/g, ' ').trim();
              const rawHref = contentEl?.getAttribute('src') || '';
              const { path, hash } = splitHrefAndHash(rawHref);
              const fullPath = path ? resolveEpubPath(ncxDir, path) : '';
              const chapterIndex = fullPath ? (spineIndexByPath.get(fullPath.toLowerCase()) ?? -1) : -1;
              const children = parseNavPoints(child);
              if (label && (chapterIndex >= 0 || children.length > 0)) {
                items.push({ label, href: rawHref, fullPath, hash, chapterIndex, children });
              }
            }
            return items;
          };
          toc = parseNavPoints(navMap);
        }
      }
    }
  }

  if (toc.length === 0) {
    toc = effectiveSpine.map((item, idx) => ({
      label: `Bab ${idx + 1}`,
      href: item.href,
      fullPath: item.fullPath,
      hash: '',
      chapterIndex: idx,
      children: [],
    }));
  }

  // Build quick lookup from chapterIndex -> TOC title
  const titleByChapter = new Map();
  const indexTocTitles = (items) => {
    for (const item of items) {
      if (item.chapterIndex >= 0 && !titleByChapter.has(item.chapterIndex)) {
        titleByChapter.set(item.chapterIndex, item.label);
      }
      if (item.children?.length) indexTocTitles(item.children);
    }
  };
  indexTocTitles(toc);

  // Managed Blob URL cache for clean disposal
  const blobUrlCache = new Map();
  const chapterCache = new Map();
  const plainTextCache = new Map();

  async function getResourceBlobUrl(fullPath) {
    if (!fullPath) return '';
    const key = fullPath.toLowerCase();
    if (blobUrlCache.has(key)) return blobUrlCache.get(key);

    const manifestItem = manifestByPath.get(key);
    const mime = manifestItem?.mediaType || guessMime(fullPath);
    const blob = await zip.getBlob(fullPath, mime);
    if (!blob) return '';

    const url = URL.createObjectURL(blob);
    blobUrlCache.set(key, url);
    return url;
  }

  async function rewriteCssUrls(cssText, cssBaseDir) {
    const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
    const matches = Array.from(cssText.matchAll(urlRegex));
    let output = cssText;

    for (const m of matches) {
      const rawUrl = m[2].trim();
      if (!rawUrl || /^(data:|blob:|https?:|\/\/)/i.test(rawUrl)) continue;
      const fullPath = resolveEpubPath(cssBaseDir, rawUrl);
      const blobUrl = await getResourceBlobUrl(fullPath);
      if (blobUrl) {
        output = output.replace(m[0], `url("${blobUrl}")`);
      }
    }
    return output;
  }

  /**
   * Load, sanitize, and resolve assets for a spine chapter.
   */
  async function getChapter(index) {
    if (chapterCache.has(index)) return chapterCache.get(index);
    const spineItem = effectiveSpine[index];
    if (!spineItem) throw new Error(`Bab ${index} tidak ditemukan.`);

    const rawXhtml = await zip.getText(spineItem.fullPath);
    if (rawXhtml == null) {
      return {
        index,
        title: titleByChapter.get(index) || `Bab ${index + 1}`,
        html: '<p><em>Konten bab ini tidak dapat dimuat dari arsip EPUB.</em></p>',
        css: '',
        textContent: '',
        fullPath: spineItem.fullPath,
      };
    }

    const doc = parseXhtml(rawXhtml);
    const baseDir = getDirname(spineItem.fullPath);

    // Gather CSS from linked stylesheets & inline <style>
    const cssChunks = [];
    const links = getElementsByLocalName(doc, 'link');
    for (const link of links) {
      const rel = (link.getAttribute('rel') || '').toLowerCase();
      const href = link.getAttribute('href') || '';
      if (rel.includes('stylesheet') && href) {
        const cssPath = resolveEpubPath(baseDir, href);
        const cssRaw = await zip.getText(cssPath);
        if (cssRaw) {
          const withUrls = await rewriteCssUrls(cssRaw, getDirname(cssPath));
          cssChunks.push(scopeBookCss(withUrls));
        }
      }
    }

    const styleEls = getElementsByLocalName(doc, 'style');
    for (const styleEl of styleEls) {
      if (styleEl.textContent) {
        const withUrls = await rewriteCssUrls(styleEl.textContent, baseDir);
        cssChunks.push(scopeBookCss(withUrls));
      }
      styleEl.remove();
    }

    const body = doc.body || doc.documentElement;

    // Sanitize dangerous tags and event attributes
    const allNodes = Array.from(body.getElementsByTagName('*'));
    for (const el of allNodes) {
      const tag = (el.localName || el.nodeName).toLowerCase();
      if (DANGEROUS_TAGS.has(tag)) {
        el.remove();
        continue;
      }

      // Remove event handlers & javascript: URIs
      for (const attr of Array.from(el.attributes)) {
        const attrName = attr.name.toLowerCase();
        const attrVal = (attr.value || '').trim();
        if (attrName.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if (
          (attrName === 'href' || attrName === 'src' || attrName === 'xlink:href') &&
          /^javascript:/i.test(attrVal)
        ) {
          el.removeAttribute(attr.name);
        }
      }

      // Resolve images, SVG <image>, audio, video, source
      if (tag === 'img' || tag === 'audio' || tag === 'video' || tag === 'source') {
        const src = el.getAttribute('src');
        if (src && !/^(data:|blob:|https?:)/i.test(src)) {
          const full = resolveEpubPath(baseDir, src);
          const blobUrl = await getResourceBlobUrl(full);
          if (blobUrl) el.setAttribute('src', blobUrl);
        }
      } else if (tag === 'image') {
        const href = el.getAttribute('href') || el.getAttribute('xlink:href');
        if (href && !/^(data:|blob:|https?:)/i.test(href)) {
          const full = resolveEpubPath(baseDir, href);
          const blobUrl = await getResourceBlobUrl(full);
          if (blobUrl) {
            el.setAttribute('href', blobUrl);
            el.setAttribute('xlink:href', blobUrl);
          }
        }
      } else if (tag === 'a') {
        const href = el.getAttribute('href');
        if (href) {
          if (/^(https?:|mailto:)/i.test(href)) {
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          } else {
            const { path, hash } = splitHrefAndHash(href);
            const targetPath = path ? resolveEpubPath(baseDir, path) : spineItem.fullPath;
            const targetChapter = spineIndexByPath.get(targetPath.toLowerCase());
            if (targetChapter !== undefined) {
              el.setAttribute('data-epub-chapter', String(targetChapter));
              if (hash) el.setAttribute('data-epub-hash', hash);
              el.setAttribute('href', `#chapter-${targetChapter}${hash ? `-${hash}` : ''}`);
            }
          }
        }
      }
    }

    // Derive chapter title
    let title = titleByChapter.get(index);
    if (!title) {
      const heading = body.querySelector('h1, h2, h3');
      title = (heading?.textContent || '').replace(/\s+/g, ' ').trim() || `Bab ${index + 1}`;
    }

    const textContent = (body.textContent || '').replace(/\s+/g, ' ').trim();
    plainTextCache.set(index, textContent);

    // Serialize via HTMLDocument so self-closing XHTML tags (<a id="x"/>, <div/>)
    // become valid HTML5 (<a id="x"></a>, <div></div>) when injected into the page
    const htmlDoc = document.implementation.createHTMLDocument('');
    for (const child of Array.from(body.childNodes)) {
      htmlDoc.body.appendChild(htmlDoc.importNode(child, true));
    }
    const html = htmlDoc.body.innerHTML;

    const chapter = {
      index,
      title,
      html,
      css: cssChunks.join('\n'),
      textContent,
      fullPath: spineItem.fullPath,
    };
    chapterCache.set(index, chapter);
    return chapter;
  }

  /**
   * Extract lightweight plain text for all chapters (for search & progress weighting).
   */
  async function getChapterPlainText(index) {
    if (plainTextCache.has(index)) return plainTextCache.get(index);
    const spineItem = effectiveSpine[index];
    if (!spineItem) return '';
    const rawXhtml = await zip.getText(spineItem.fullPath);
    if (!rawXhtml) {
      plainTextCache.set(index, '');
      return '';
    }
    const doc = parseXhtml(rawXhtml);
    const body = doc.body || doc.documentElement;
    // Strip scripts/styles before extracting text
    for (const tag of ['script', 'style']) {
      const nodes = getElementsByLocalName(body, tag);
      nodes.forEach((n) => n.remove());
    }
    const text = (body.textContent || '').replace(/\s+/g, ' ').trim();
    plainTextCache.set(index, text);
    return text;
  }

  async function getChapterWeights() {
    const weights = [];
    for (let i = 0; i < effectiveSpine.length; i++) {
      const text = await getChapterPlainText(i);
      weights.push(Math.max(100, text.length));
    }
    return weights;
  }

  function destroy() {
    for (const url of blobUrlCache.values()) {
      URL.revokeObjectURL(url);
    }
    blobUrlCache.clear();
    chapterCache.clear();
  }

  return {
    format: 'epub',
    isComic: false,
    metadata,
    coverDataUrl,
    toc,
    spine: effectiveSpine,
    chapterCount: effectiveSpine.length,
    getChapterTitle: (idx) => titleByChapter.get(idx) || `Bab ${idx + 1}`,
    getChapter,
    getChapterPlainText,
    getChapterWeights,
    destroy,
  };
}
