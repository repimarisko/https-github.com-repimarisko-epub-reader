/**
 * Reader Engine: Manages active EPUB session, chapter rendering,
 * paginated (1-col & 2-col) and continuous scroll layouts, TOC,
 * appearance settings, progress tracking, search jump, annotations, and TTS.
 */

import { getBookFile, updateBook } from './storage.js';
import { parseEpub } from './epub-parser.js';
import { createAnnotationsController } from './annotations.js';
import { createSearchController } from './search.js';
import { createTtsController } from './tts.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createReaderEngine({ prefs, onPrefsChange, showToast, onBackToLibrary }) {
  const els = {
    view: document.getElementById('reader-view'),
    btnBack: document.getElementById('btn-back-library'),
    title: document.getElementById('reader-book-title'),
    chapterLabel: document.getElementById('reader-chapter-label'),
    viewport: document.getElementById('reader-viewport'),
    stage: document.getElementById('reader-stage'),
    content: document.getElementById('epub-content'),
    bookStyle: document.getElementById('epub-book-style'),
    scrollFooter: document.getElementById('scroll-chapter-footer'),
    btnScrollPrev: document.getElementById('btn-scroll-prev'),
    btnScrollNext: document.getElementById('btn-scroll-next'),
    btnPrevPage: document.getElementById('btn-prev-page'),
    btnNextPage: document.getElementById('btn-next-page'),
    progressSlider: document.getElementById('progress-slider'),
    progressPercent: document.getElementById('progress-percent'),
    pageIndicator: document.getElementById('page-indicator'),
    btnFullscreen: document.getElementById('btn-fullscreen'),

    // Sidebar
    btnSidebar: document.getElementById('btn-sidebar-toggle'),
    sidebar: document.getElementById('reader-sidebar'),
    sidebarClose: document.getElementById('btn-sidebar-close'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    sidebarTabs: Array.from(document.querySelectorAll('[data-sidebar-tab]')),
    sidebarPanels: Array.from(document.querySelectorAll('[data-sidebar-panel]')),
    tocTree: document.getElementById('toc-tree'),

    // Appearance settings popover
    btnSettings: document.getElementById('btn-settings-toggle'),
    settingsPopover: document.getElementById('settings-popover'),
    themeBtns: Array.from(document.querySelectorAll('[data-pref-theme]')),
    layoutBtns: Array.from(document.querySelectorAll('[data-pref-layout]')),
    fontBtns: Array.from(document.querySelectorAll('[data-pref-font]')),
    alignBtns: Array.from(document.querySelectorAll('[data-pref-align]')),
    fontSizeDec: document.getElementById('font-size-dec'),
    fontSizeInc: document.getElementById('font-size-inc'),
    fontSizeVal: document.getElementById('font-size-val'),
    lineHeightRange: document.getElementById('line-height-range'),
    lineHeightVal: document.getElementById('line-height-val'),
    pageWidthRange: document.getElementById('page-width-range'),
    pageWidthVal: document.getElementById('page-width-val'),
  };

  let bookMeta = null;
  let epubBook = null;
  let chapterWeights = [];
  let currentChapter = 0;
  let currentChapterTitle = '';
  let currentPage = 0;
  let totalPages = 1;
  let pageStride = 0;
  let chapterProgress = 0;
  let saveTimer = null;
  let resizeTimer = null;
  let flashTimer = null;
  let activeFlashMarks = [];
  let isTransitioning = false;

  // Sub-controllers
  const annotations = createAnnotationsController({
    getState: () => ({
      bookMeta,
      epubBook,
      chapterIndex: currentChapter,
      chapterTitle: currentChapterTitle,
      chapterProgress,
      contentEl: els.content,
      visibleExcerpt: getVisibleExcerpt(),
    }),
    onJumpToAnnotation: async (annot) => {
      closeSidebar();
      if (annot.chapterIndex !== currentChapter) {
        await loadChapter(annot.chapterIndex, {
          progress: annot.type === 'bookmark' ? (annot.chapterProgress || 0) : 0,
        });
      }
      if (annot.type === 'highlight') {
        const mark = els.content.querySelector(`mark[data-hl-id="${CSS.escape(annot.id)}"]`);
        if (mark) {
          scrollToElement(mark);
        } else if (typeof annot.chapterProgress === 'number') {
          goToChapterProgress(annot.chapterProgress);
        }
      } else {
        goToChapterProgress(annot.chapterProgress || 0);
      }
    },
    onSpeakText: (text) => tts.speakSnippet(text),
    showToast,
  });

  const search = createSearchController({
    getBook: () => epubBook,
    onJumpToResult: async (result) => {
      closeSidebar();
      if (result.chapterIndex !== currentChapter) {
        await loadChapter(result.chapterIndex, { progress: 0 });
      }
      highlightAndScrollSearchMatch(result.query, result.occurrenceInChapter);
    },
  });

  const tts = createTtsController({
    getChapterBlocks: () => {
      if (!els.content) return [];
      const selector = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, figcaption';
      const nodes = Array.from(els.content.querySelectorAll(selector));
      // Filter out nested containers (e.g. blockquote containing p) so text isn't read twice
      return nodes.filter((el) => {
        const text = (el.textContent || '').trim();
        if (!text) return false;
        const hasReadableChild = el.querySelector('p, li, h1, h2, h3, h4, h5, h6');
        return !hasReadableChild;
      });
    },
    getBookLanguage: () => epubBook?.metadata?.language || 'id',
    onActiveBlockChange: (el) => scrollToElement(el),
    onChapterFinished: async () => {
      if (epubBook && currentChapter < epubBook.chapterCount - 1) {
        await loadChapter(currentChapter + 1, { progress: 0, keepTtsPlaying: true });
      } else {
        showToast('Selesai membacakan seluruh buku.', 'info');
      }
    },
    prefs,
    onPrefsChange: (patch) => {
      Object.assign(prefs, patch);
      onPrefsChange(patch);
    },
    showToast,
  });

  function isPaginated() {
    return prefs.layoutMode === 'paginated-1' || prefs.layoutMode === 'paginated-2';
  }

  function applyPreferencesToDom() {
    document.documentElement.dataset.theme = prefs.theme || 'light';
    document.documentElement.dataset.font = prefs.fontFamily || 'serif';

    const root = document.documentElement;
    root.style.setProperty('--reader-font-size', `${prefs.fontSize}px`);
    root.style.setProperty('--reader-line-height', String(prefs.lineHeight));
    root.style.setProperty('--reader-page-width', `${prefs.pageWidth}px`);
    root.style.setProperty('--reader-text-align', prefs.textAlign || 'left');

    // Sync settings UI controls
    els.themeBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.prefTheme === prefs.theme));
    els.layoutBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.prefLayout === prefs.layoutMode));
    els.fontBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.prefFont === prefs.fontFamily));
    els.alignBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.prefAlign === prefs.textAlign));
    if (els.fontSizeVal) els.fontSizeVal.textContent = `${prefs.fontSize}px`;
    if (els.lineHeightRange) els.lineHeightRange.value = String(prefs.lineHeight);
    if (els.lineHeightVal) els.lineHeightVal.textContent = Number(prefs.lineHeight).toFixed(2);
    if (els.pageWidthRange) els.pageWidthRange.value = String(prefs.pageWidth);
    if (els.pageWidthVal) els.pageWidthVal.textContent = `${prefs.pageWidth}px`;

    // Update layout mode classes
    if (els.viewport) {
      els.viewport.classList.toggle('is-paginated', isPaginated());
      els.viewport.classList.toggle('is-scroll', !isPaginated());
    }
    if (els.scrollFooter) {
      els.scrollFooter.hidden = isPaginated();
    }
    if (els.btnPrevPage) els.btnPrevPage.hidden = !isPaginated();
    if (els.btnNextPage) els.btnNextPage.hidden = !isPaginated();
  }

  function updatePrefs(patch, relayout = true) {
    const savedProgress = chapterProgress;
    Object.assign(prefs, patch);
    onPrefsChange(patch);
    applyPreferencesToDom();
    if (relayout && epubBook && !els.view.hidden) {
      requestAnimationFrame(() => {
        layoutContent(savedProgress);
      });
    }
  }

  function layoutContent(targetProgress = null) {
    if (!els.viewport || !els.stage || !els.content) return;

    if (!isPaginated()) {
      // Scroll mode
      els.stage.style.width = '';
      els.stage.style.height = '';
      els.content.style.width = '';
      els.content.style.height = '';
      els.content.style.columnWidth = '';
      els.content.style.columnGap = '';
      els.content.style.setProperty('--stage-height', '75vh');

      totalPages = 1;
      currentPage = 0;
      pageStride = 0;

      if (targetProgress !== null) {
        const maxScroll = Math.max(0, els.viewport.scrollHeight - els.viewport.clientHeight);
        els.viewport.scrollTop = Math.round(maxScroll * targetProgress);
      }
      syncScrollProgress();
      return;
    }

    // Paginated mode (1 or 2 columns)
    const vpWidth = els.viewport.clientWidth;
    const vpHeight = els.viewport.clientHeight;
    if (vpWidth < 120 || vpHeight < 120) return;

    const isNarrow = vpWidth < 680;
    const horizMargin = isNarrow ? 28 : 112;
    const vertMargin = isNarrow ? 24 : 36;
    const gap = isNarrow ? 32 : 48;

    const availW = Math.max(240, vpWidth - horizMargin);
    const stageH = Math.max(220, vpHeight - vertMargin);

    let cols = 1;
    let stageW;
    let colW;

    if (prefs.layoutMode === 'paginated-2' && availW >= 780) {
      cols = 2;
      const targetSpread = Math.min(1220, availW);
      colW = Math.floor((targetSpread - gap) / 2);
      stageW = colW * 2 + gap;
    } else {
      cols = 1;
      stageW = Math.min(prefs.pageWidth || 740, availW);
      colW = stageW;
    }

    els.stage.style.width = `${stageW}px`;
    els.stage.style.height = `${stageH}px`;
    els.content.style.width = `${stageW}px`;
    els.content.style.height = `${stageH}px`;
    els.content.style.columnWidth = `${colW}px`;
    els.content.style.columnGap = `${gap}px`;
    els.content.style.setProperty('--stage-height', `${stageH}px`);

    pageStride = stageW + gap;

    // Force layout read
    const scrollW = els.content.scrollWidth;
    if (scrollW <= stageW + 4) {
      totalPages = 1;
    } else {
      totalPages = Math.max(1, Math.round((scrollW + gap) / pageStride));
    }

    if (targetProgress !== null) {
      if (targetProgress >= 0.999) {
        currentPage = totalPages - 1;
      } else {
        currentPage = Math.max(0, Math.min(totalPages - 1, Math.round(targetProgress * (totalPages - 1))));
      }
    } else {
      currentPage = Math.max(0, Math.min(totalPages - 1, currentPage));
    }

    applyPageOffset(false);
    updateProgressUI();
  }

  function applyPageOffset(smooth = true) {
    if (!isPaginated()) return;
    const targetLeft = currentPage * pageStride;
    if (smooth) {
      els.stage.scrollTo({ left: targetLeft, behavior: 'smooth' });
    } else {
      els.stage.scrollLeft = targetLeft;
    }
    chapterProgress = totalPages <= 1 ? 0 : currentPage / (totalPages - 1);
  }

  function goToChapterProgress(progress) {
    const clamped = Math.max(0, Math.min(1, progress));
    if (isPaginated()) {
      currentPage = totalPages <= 1 ? 0 : Math.round(clamped * (totalPages - 1));
      applyPageOffset(false);
    } else {
      const maxScroll = Math.max(0, els.viewport.scrollHeight - els.viewport.clientHeight);
      els.viewport.scrollTop = Math.round(maxScroll * clamped);
      chapterProgress = clamped;
    }
    updateProgressUI();
    scheduleSaveProgress();
  }

  function scrollToElement(el) {
    if (!el || !els.content.contains(el)) return;
    if (isPaginated()) {
      const contentRect = els.content.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const offsetLeft = elRect.left - contentRect.left;
      const targetPage = pageStride > 0
        ? Math.max(0, Math.min(totalPages - 1, Math.floor((offsetLeft + 4) / pageStride)))
        : 0;
      currentPage = targetPage;
      applyPageOffset(true);
      updateProgressUI();
      scheduleSaveProgress();
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function getVisibleExcerpt() {
    if (!els.content) return '';
    const blocks = els.content.querySelectorAll('p, h1, h2, h3, blockquote, li');
    if (isPaginated()) {
      const stageRect = els.stage.getBoundingClientRect();
      for (const b of blocks) {
        const r = b.getBoundingClientRect();
        if (r.right > stageRect.left + 8 && r.left < stageRect.right - 8 && b.textContent.trim().length > 10) {
          return b.textContent.replace(/\s+/g, ' ').trim();
        }
      }
    } else {
      const vpRect = els.viewport.getBoundingClientRect();
      for (const b of blocks) {
        const r = b.getBoundingClientRect();
        if (r.bottom > vpRect.top + 10 && r.top < vpRect.bottom && b.textContent.trim().length > 10) {
          return b.textContent.replace(/\s+/g, ' ').trim();
        }
      }
    }
    return (els.content.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  function computeOverallProgress() {
    if (!epubBook || epubBook.chapterCount === 0) return 0;
    const weights = chapterWeights.length === epubBook.chapterCount
      ? chapterWeights
      : new Array(epubBook.chapterCount).fill(1);
    const totalW = weights.reduce((a, b) => a + b, 0) || 1;

    let beforeW = 0;
    for (let i = 0; i < currentChapter; i++) beforeW += weights[i];

    // If on the very last page of the last chapter, report 100%
    const isAtEnd = currentChapter === epubBook.chapterCount - 1 &&
      (isPaginated() ? currentPage >= totalPages - 1 : chapterProgress >= 0.96);
    if (isAtEnd) return 100;

    const currentContribution = weights[currentChapter] * Math.max(0, Math.min(1, chapterProgress));
    return Math.min(99.9, Math.max(0, ((beforeW + currentContribution) / totalW) * 100));
  }

  function updateProgressUI() {
    const overall = computeOverallProgress();
    const rounded = Math.round(overall);

    if (els.progressPercent) els.progressPercent.textContent = `${rounded}%`;
    if (els.progressSlider) els.progressSlider.value = String(rounded);

    if (els.pageIndicator) {
      if (isPaginated()) {
        els.pageIndicator.textContent = `Hal. ${currentPage + 1} / ${totalPages} • Bab ${currentChapter + 1}/${epubBook?.chapterCount || 1}`;
      } else {
        els.pageIndicator.textContent = `Bab ${currentChapter + 1} / ${epubBook?.chapterCount || 1}`;
      }
    }

    if (els.btnScrollPrev) els.btnScrollPrev.disabled = currentChapter <= 0;
    if (els.btnScrollNext) els.btnScrollNext.disabled = !epubBook || currentChapter >= epubBook.chapterCount - 1;

    annotations.updateBookmarkButtonState();
  }

  function syncScrollProgress() {
    if (isPaginated()) return;
    const maxScroll = Math.max(0, els.viewport.scrollHeight - els.viewport.clientHeight);
    chapterProgress = maxScroll <= 0 ? 1 : Math.max(0, Math.min(1, els.viewport.scrollTop / maxScroll));
    updateProgressUI();
  }

  function scheduleSaveProgress() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSaveProgress, 350);
  }

  async function flushSaveProgress() {
    clearTimeout(saveTimer);
    if (!bookMeta || !epubBook) return;
    const overall = computeOverallProgress();
    bookMeta.progress = overall;
    bookMeta.currentChapter = currentChapter;
    bookMeta.chapterProgress = chapterProgress;
    bookMeta.lastOpenedAt = Date.now();
    await updateBook(bookMeta.id, {
      progress: overall,
      currentChapter,
      chapterProgress,
      lastOpenedAt: bookMeta.lastOpenedAt,
    });
  }

  async function loadChapter(index, { progress = 0, hash = '', keepTtsPlaying = false } = {}) {
    if (!epubBook || isTransitioning) return;
    const clamped = Math.max(0, Math.min(epubBook.chapterCount - 1, index));
    isTransitioning = true;
    annotations.hidePopover();
    clearSearchFlash();

    try {
      const chapter = await epubBook.getChapter(clamped);
      currentChapter = clamped;
      currentChapterTitle = chapter.title;
      chapterProgress = progress;

      if (els.chapterLabel) els.chapterLabel.textContent = chapter.title;
      if (els.bookStyle) els.bookStyle.textContent = chapter.css || '';
      els.content.innerHTML = chapter.html || '<p><em>(Bab kosong)</em></p>';

      // Re-apply saved highlights for this chapter
      annotations.applyChapterHighlights(els.content, clamped);

      // Update active TOC highlight
      highlightActiveToc(clamped);

      // Layout and navigate
      await new Promise((r) => requestAnimationFrame(r));
      layoutContent(progress);

      if (hash) {
        const targetEl = els.content.querySelector(`#${CSS.escape(hash)}, [name="${CSS.escape(hash)}"]`);
        if (targetEl) scrollToElement(targetEl);
      }

      // Recalculate pagination cleanly if any images load late
      const imgs = els.content.querySelectorAll('img');
      imgs.forEach((img) => {
        if (!img.complete) {
          img.addEventListener('load', () => layoutContent(chapterProgress), { once: true });
        }
      });

      tts.onChapterChanged(keepTtsPlaying);
      updateProgressUI();
      scheduleSaveProgress();
    } catch (err) {
      console.error('Gagal memuat bab:', err);
      showToast(`Gagal memuat bab: ${err.message}`, 'error');
    } finally {
      isTransitioning = false;
    }
  }

  async function nextPage() {
    if (!epubBook) return;
    if (isPaginated()) {
      if (currentPage < totalPages - 1) {
        currentPage++;
        applyPageOffset(true);
        updateProgressUI();
        scheduleSaveProgress();
        return;
      }
    }
    if (currentChapter < epubBook.chapterCount - 1) {
      await loadChapter(currentChapter + 1, { progress: 0 });
    } else {
      showToast('Anda sudah di akhir buku.', 'info');
    }
  }

  async function prevPage() {
    if (!epubBook) return;
    if (isPaginated()) {
      if (currentPage > 0) {
        currentPage--;
        applyPageOffset(true);
        updateProgressUI();
        scheduleSaveProgress();
        return;
      }
    }
    if (currentChapter > 0) {
      await loadChapter(currentChapter - 1, { progress: 1 });
    }
  }

  function renderToc() {
    if (!els.tocTree || !epubBook) return;
    const renderItems = (items, depth = 0) => {
      if (!items || items.length === 0) return '';
      return `<ul class="toc-list depth-${depth}">` + items.map((item) => {
        const clickable = item.chapterIndex >= 0;
        const attrs = clickable
          ? `data-toc-chapter="${item.chapterIndex}" data-toc-hash="${escapeHtml(item.hash || '')}"`
          : 'disabled';
        return `
          <li class="toc-item">
            <button type="button" class="toc-link" ${attrs} style="padding-left: ${14 + depth * 16}px;">
              ${escapeHtml(item.label)}
            </button>
            ${item.children?.length ? renderItems(item.children, depth + 1) : ''}
          </li>
        `;
      }).join('') + '</ul>';
    };

    els.tocTree.innerHTML = renderItems(epubBook.toc);
  }

  function highlightActiveToc(chapterIdx) {
    if (!els.tocTree) return;
    const buttons = els.tocTree.querySelectorAll('.toc-link');
    let matched = false;
    buttons.forEach((btn) => {
      const ch = Number(btn.getAttribute('data-toc-chapter'));
      const hash = btn.getAttribute('data-toc-hash');
      const isMatch = ch === chapterIdx && !hash && !matched;
      if (isMatch) matched = true;
      btn.classList.toggle('is-active', isMatch);
    });
  }

  function clearSearchFlash() {
    clearTimeout(flashTimer);
    activeFlashMarks.forEach((mark) => {
      if (!mark.parentNode) return;
      const parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    });
    activeFlashMarks = [];
  }

  function highlightAndScrollSearchMatch(query, occurrenceIndex = 0) {
    clearSearchFlash();
    if (!query || !els.content) return;

    const walker = document.createTreeWalker(els.content, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let fullText = '';
    let n;
    while ((n = walker.nextNode())) {
      const start = fullText.length;
      fullText += n.nodeValue;
      nodes.push({ node: n, start, end: fullText.length });
    }

    const lower = fullText.toLowerCase();
    const needle = query.toLowerCase();
    let pos = -1;
    let from = 0;
    for (let k = 0; k <= occurrenceIndex; k++) {
      pos = lower.indexOf(needle, from);
      if (pos === -1) break;
      from = pos + needle.length;
    }
    if (pos === -1) return;

    const endPos = pos + needle.length;
    const overlapping = nodes.filter((x) => x.end > pos && x.start < endPos);
    let firstMark = null;

    for (let i = overlapping.length - 1; i >= 0; i--) {
      const item = overlapping[i];
      const localStart = Math.max(0, pos - item.start);
      const localEnd = Math.min(item.node.nodeValue.length, endPos - item.start);
      let targetNode = item.node;
      if (localEnd < targetNode.nodeValue.length) targetNode.splitText(localEnd);
      if (localStart > 0) targetNode = targetNode.splitText(localStart);

      const mark = document.createElement('mark');
      mark.className = 'epub-search-flash';
      targetNode.parentNode.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      activeFlashMarks.push(mark);
      firstMark = mark;
    }

    if (firstMark) {
      scrollToElement(firstMark);
      flashTimer = setTimeout(clearSearchFlash, 4000);
    }
  }

  // Sidebar & Popover controls
  function openSidebar(tabName = null) {
    els.sidebar.classList.add('is-open');
    els.sidebarBackdrop.hidden = false;
    closeSettings();
    if (tabName) switchSidebarTab(tabName);
  }

  function closeSidebar() {
    els.sidebar.classList.remove('is-open');
    els.sidebarBackdrop.hidden = true;
  }

  function switchSidebarTab(tabName) {
    els.sidebarTabs.forEach((t) => {
      const active = t.dataset.sidebarTab === tabName;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    els.sidebarPanels.forEach((p) => {
      p.hidden = p.dataset.sidebarPanel !== tabName;
    });
    if (tabName === 'search') {
      setTimeout(() => search.focus(), 60);
    }
  }

  function toggleSettings() {
    const willOpen = els.settingsPopover.hidden;
    els.settingsPopover.hidden = !willOpen;
    els.btnSettings.classList.toggle('is-active', willOpen);
    if (willOpen) closeSidebar();
  }

  function closeSettings() {
    if (els.settingsPopover) els.settingsPopover.hidden = true;
    if (els.btnSettings) els.btnSettings.classList.remove('is-active');
  }

  async function openBook(meta) {
    try {
      const buffer = await getBookFile(meta.id);
      if (!buffer) {
        showToast('File buku tidak ditemukan di penyimpanan browser.', 'error');
        return false;
      }

      if (epubBook) epubBook.destroy();
      epubBook = await parseEpub(buffer, meta.title);
      bookMeta = { ...meta };
      chapterWeights = new Array(epubBook.chapterCount).fill(1000);

      if (els.title) els.title.textContent = epubBook.metadata.title;
      applyPreferencesToDom();
      renderToc();
      search.reset();
      await annotations.loadForBook(bookMeta.id);
      tts.refreshVoices();

      // Switch view visible BEFORE measuring layout
      document.getElementById('library-view').hidden = true;
      els.view.hidden = false;

      const startChapter = Math.min(epubBook.chapterCount - 1, Math.max(0, bookMeta.currentChapter || 0));
      const startProgress = Math.min(1, Math.max(0, bookMeta.chapterProgress || 0));
      await loadChapter(startChapter, { progress: startProgress });

      // Compute accurate character weights in the background
      epubBook.getChapterWeights().then((weights) => {
        if (!epubBook) return;
        chapterWeights = weights;
        updateProgressUI();
      });

      return true;
    } catch (err) {
      console.error('Gagal membuka buku:', err);
      showToast(`Gagal membuka buku: ${err.message}`, 'error');
      return false;
    }
  }

  async function closeBook() {
    await flushSaveProgress();
    tts.hideBar();
    closeSidebar();
    closeSettings();
    annotations.clearMemory();
    clearSearchFlash();

    if (epubBook) {
      epubBook.destroy();
      epubBook = null;
    }
    bookMeta = null;
    els.content.innerHTML = '';
    if (els.bookStyle) els.bookStyle.textContent = '';

    els.view.hidden = true;
    document.getElementById('library-view').hidden = false;
    onBackToLibrary();
  }

  // Event bindings
  els.btnBack?.addEventListener('click', closeBook);
  els.btnPrevPage?.addEventListener('click', prevPage);
  els.btnNextPage?.addEventListener('click', nextPage);
  els.btnScrollPrev?.addEventListener('click', () => loadChapter(currentChapter - 1, { progress: 0 }));
  els.btnScrollNext?.addEventListener('click', () => loadChapter(currentChapter + 1, { progress: 0 }));

  els.btnSidebar?.addEventListener('click', () => {
    if (els.sidebar.classList.contains('is-open')) closeSidebar();
    else openSidebar();
  });
  els.sidebarClose?.addEventListener('click', closeSidebar);
  els.sidebarBackdrop?.addEventListener('click', closeSidebar);
  els.sidebarTabs.forEach((tab) => {
    tab.addEventListener('click', () => switchSidebarTab(tab.dataset.sidebarTab));
  });

  els.tocTree?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-toc-chapter]');
    if (!btn) return;
    const ch = Number(btn.getAttribute('data-toc-chapter'));
    const hash = btn.getAttribute('data-toc-hash') || '';
    closeSidebar();
    loadChapter(ch, { progress: 0, hash });
  });

  // Settings popover bindings
  els.btnSettings?.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSettings();
  });
  document.addEventListener('click', (e) => {
    if (!els.settingsPopover.hidden && !els.settingsPopover.contains(e.target) && e.target !== els.btnSettings) {
      closeSettings();
    }
  });

  els.themeBtns.forEach((btn) => {
    btn.addEventListener('click', () => updatePrefs({ theme: btn.dataset.prefTheme }, false));
  });
  els.layoutBtns.forEach((btn) => {
    btn.addEventListener('click', () => updatePrefs({ layoutMode: btn.dataset.prefLayout }, true));
  });
  els.fontBtns.forEach((btn) => {
    btn.addEventListener('click', () => updatePrefs({ fontFamily: btn.dataset.prefFont }, true));
  });
  els.alignBtns.forEach((btn) => {
    btn.addEventListener('click', () => updatePrefs({ textAlign: btn.dataset.prefAlign }, true));
  });

  els.fontSizeDec?.addEventListener('click', () => {
    updatePrefs({ fontSize: Math.max(14, (prefs.fontSize || 19) - 1) }, true);
  });
  els.fontSizeInc?.addEventListener('click', () => {
    updatePrefs({ fontSize: Math.min(32, (prefs.fontSize || 19) + 1) }, true);
  });
  els.lineHeightRange?.addEventListener('input', (e) => {
    updatePrefs({ lineHeight: parseFloat(e.target.value) }, true);
  });
  els.pageWidthRange?.addEventListener('input', (e) => {
    updatePrefs({ pageWidth: parseInt(e.target.value, 10) }, true);
  });

  // Bookmark button
  document.getElementById('btn-bookmark')?.addEventListener('click', () => annotations.toggleBookmark());

  // Fullscreen toggle
  els.btnFullscreen?.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  });

  // Progress scrubber across entire book
  els.progressSlider?.addEventListener('change', (e) => {
    if (!epubBook) return;
    const pct = Math.max(0, Math.min(100, Number(e.target.value))) / 100;
    const weights = chapterWeights.length === epubBook.chapterCount
      ? chapterWeights
      : new Array(epubBook.chapterCount).fill(1);
    const totalW = weights.reduce((a, b) => a + b, 0) || 1;
    const targetWeight = pct * totalW;

    let acc = 0;
    for (let i = 0; i < weights.length; i++) {
      if (acc + weights[i] >= targetWeight || i === weights.length - 1) {
        const localProg = weights[i] > 0 ? Math.max(0, Math.min(1, (targetWeight - acc) / weights[i])) : 0;
        if (i === currentChapter) {
          goToChapterProgress(localProg);
        } else {
          loadChapter(i, { progress: localProg });
        }
        return;
      }
      acc += weights[i];
    }
  });

  // Scroll mode progress tracking
  els.viewport?.addEventListener('scroll', () => {
    if (isPaginated() || !epubBook) return;
    syncScrollProgress();
    scheduleSaveProgress();
  }, { passive: true });

  // Internal EPUB link clicks + existing highlight clicks
  els.content?.addEventListener('click', (e) => {
    const hlMark = e.target.closest('mark.epub-hl');
    if (hlMark) {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        annotations.openNoteModalForExisting(hlMark.dataset.hlId);
        return;
      }
    }

    const link = e.target.closest('a[data-epub-chapter]');
    if (link) {
      e.preventDefault();
      const ch = Number(link.getAttribute('data-epub-chapter'));
      const hash = link.getAttribute('data-epub-hash') || '';
      loadChapter(ch, { progress: 0, hash });
    }
  });

  // Text selection popover trigger
  els.content?.addEventListener('mouseup', () => {
    setTimeout(() => annotations.handleSelectionRelease(), 10);
  });
  els.content?.addEventListener('touchend', () => {
    setTimeout(() => annotations.handleSelectionRelease(), 60);
  });

  // Touch swipe pagination on mobile/tablet
  let touchStartX = 0;
  let touchStartY = 0;
  els.stage?.addEventListener('touchstart', (e) => {
    if (!isPaginated() || e.touches.length !== 1) return;
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  els.stage?.addEventListener('touchend', (e) => {
    if (!isPaginated() || !touchStartX) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    touchStartX = 0;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) nextPage();
      else prevPage();
    }
  }, { passive: true });

  // Responsive resize recalculation
  window.addEventListener('resize', () => {
    if (els.view.hidden || !epubBook) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => layoutContent(chapterProgress), 120);
  });

  // Apply initial theme/preferences immediately on load
  applyPreferencesToDom();

  return {
    openBook,
    closeBook,
    nextPage,
    prevPage,
    toggleBookmark: () => annotations.toggleBookmark(),
    openSearch: () => openSidebar('search'),
    closeOverlays: () => {
      closeSidebar();
      closeSettings();
      annotations.hidePopover();
      annotations.closeNoteModal();
    },
    isOpen: () => !els.view.hidden,
  };
}
