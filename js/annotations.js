/**
 * Annotations Controller: Bookmarks, Text Highlights (4 colors) & Notes.
 * Uses context-aware quote anchoring (quote + prefix/suffix) so highlights
 * persist reliably across font size, theme, layout switches, and page reloads.
 */

import {
  listAnnotations,
  saveAnnotation,
  updateAnnotation,
  deleteAnnotation,
  generateId,
} from './storage.js';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(ts) {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

/**
 * Collect all visible text nodes inside a root container and build a flat
 * offset index map so we can locate & wrap text ranges cleanly across tags.
 */
function buildTextMap(rootEl) {
  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.length) return NodeFilter.FILTER_REJECT;
      const parentTag = node.parentElement?.tagName?.toLowerCase();
      if (parentTag === 'style' || parentTag === 'script') return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes = [];
  let fullText = '';
  let current;
  while ((current = walker.nextNode())) {
    const start = fullText.length;
    const text = current.nodeValue;
    fullText += text;
    nodes.push({ node: current, start, end: fullText.length });
  }
  return { nodes, fullText };
}

/**
 * Find the best character start offset for a quote using prefix/suffix context.
 */
function findQuoteOffset(fullText, quote, prefix = '', suffix = '') {
  if (!quote || !fullText) return -1;
  let idx = fullText.indexOf(quote);
  if (idx === -1) return -1;

  // If there is only one match, return it directly
  if (fullText.indexOf(quote, idx + 1) === -1) return idx;

  // Score multiple occurrences by prefix/suffix match
  let bestIdx = idx;
  let bestScore = -1;
  let searchFrom = 0;

  while ((idx = fullText.indexOf(quote, searchFrom)) !== -1) {
    let score = 0;
    if (prefix) {
      const actualPre = fullText.slice(Math.max(0, idx - prefix.length), idx);
      if (actualPre === prefix) score += 20;
      else if (actualPre.endsWith(prefix.slice(-10))) score += 10;
    }
    if (suffix) {
      const after = idx + quote.length;
      const actualSuf = fullText.slice(after, after + suffix.length);
      if (actualSuf === suffix) score += 20;
      else if (actualSuf.startsWith(suffix.slice(0, 10))) score += 10;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
    searchFrom = idx + 1;
  }
  return bestIdx;
}

/**
 * Wrap a character range [startOffset, endOffset) inside rootEl with <mark> elements.
 */
function wrapTextRange(rootEl, startOffset, endOffset, hlId, color, hasNote) {
  const { nodes } = buildTextMap(rootEl);
  const overlapping = nodes.filter((n) => n.end > startOffset && n.start < endOffset);

  // Iterate in reverse so splitting text nodes never shifts earlier offsets
  for (let i = overlapping.length - 1; i >= 0; i--) {
    const item = overlapping[i];
    if (item.node.parentElement?.closest(`mark[data-hl-id="${hlId}"]`)) continue;

    const localStart = Math.max(0, startOffset - item.start);
    const localEnd = Math.min(item.node.nodeValue.length, endOffset - item.start);
    if (localEnd <= localStart) continue;

    let targetNode = item.node;
    if (localEnd < targetNode.nodeValue.length) {
      targetNode.splitText(localEnd);
    }
    if (localStart > 0) {
      targetNode = targetNode.splitText(localStart);
    }

    const mark = document.createElement('mark');
    mark.className = `epub-hl epub-hl-${color || 'yellow'}${hasNote ? ' has-note' : ''}`;
    mark.dataset.hlId = hlId;
    mark.title = hasNote ? 'Klik untuk melihat/edit catatan' : 'Klik untuk edit highlight';
    targetNode.parentNode.insertBefore(mark, targetNode);
    mark.appendChild(targetNode);
  }
}

export function createAnnotationsController({
  getState,
  onJumpToAnnotation,
  onSpeakText,
  showToast,
}) {
  const els = {
    popover: document.getElementById('selection-popover'),
    btnBookmark: document.getElementById('btn-bookmark'),
    bookmarksList: document.getElementById('bookmarks-list'),
    highlightsList: document.getElementById('highlights-list'),
    bookmarksCount: document.getElementById('bookmarks-count'),
    highlightsCount: document.getElementById('highlights-count'),

    // Note Modal
    noteModal: document.getElementById('note-modal'),
    noteQuote: document.getElementById('note-modal-quote'),
    noteTextarea: document.getElementById('note-textarea'),
    noteColorBtns: Array.from(document.querySelectorAll('#note-modal [data-note-color]')),
    noteSaveBtn: document.getElementById('note-save-btn'),
    noteDeleteBtn: document.getElementById('note-delete-btn'),
    noteCloseBtns: Array.from(document.querySelectorAll('[data-close-note-modal]')),
  };

  let annotations = [];
  let pendingSelection = null; // { quote, prefix, suffix }
  let editingHighlightId = null;
  let modalSelectedColor = 'yellow';

  async function loadForBook(bookId) {
    annotations = await listAnnotations(bookId);
    renderLists();
    updateBookmarkButtonState();
  }

  function clearMemory() {
    annotations = [];
    hidePopover();
    closeNoteModal();
  }

  function getBookmarks() {
    return annotations.filter((a) => a.type === 'bookmark');
  }

  function getHighlights() {
    return annotations.filter((a) => a.type === 'highlight');
  }

  function applyChapterHighlights(contentEl, chapterIndex) {
    if (!contentEl) return;
    // Remove any previous highlight marks cleanly (unwrap)
    const existingMarks = contentEl.querySelectorAll('mark.epub-hl');
    existingMarks.forEach((mark) => {
      const parent = mark.parentNode;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    });
    contentEl.normalize();

    const chapterHighlights = getHighlights().filter((h) => h.chapterIndex === chapterIndex);
    if (chapterHighlights.length === 0) return;

    for (const hl of chapterHighlights) {
      const { fullText } = buildTextMap(contentEl);
      const start = findQuoteOffset(fullText, hl.quote, hl.prefix, hl.suffix);
      if (start !== -1) {
        wrapTextRange(contentEl, start, start + hl.quote.length, hl.id, hl.color, Boolean(hl.note));
      }
    }
  }

  function findNearbyBookmark() {
    const state = getState();
    if (!state.bookMeta) return null;
    return getBookmarks().find(
      (b) =>
        b.chapterIndex === state.chapterIndex &&
        Math.abs((b.chapterProgress || 0) - (state.chapterProgress || 0)) < 0.08
    );
  }

  function updateBookmarkButtonState() {
    if (!els.btnBookmark) return;
    const active = Boolean(findNearbyBookmark());
    els.btnBookmark.classList.toggle('is-active', active);
    els.btnBookmark.setAttribute('aria-pressed', active ? 'true' : 'false');
    els.btnBookmark.title = active ? 'Hapus Bookmark (B)' : 'Tambah Bookmark (B)';
  }

  async function toggleBookmark() {
    const state = getState();
    if (!state.bookMeta) return;

    const existing = findNearbyBookmark();
    if (existing) {
      await deleteAnnotation(existing.id);
      annotations = annotations.filter((a) => a.id !== existing.id);
      renderLists();
      updateBookmarkButtonState();
      showToast('Bookmark dihapus.', 'info');
      return;
    }

    const excerpt = (state.visibleExcerpt || state.chapterTitle || '').slice(0, 120);
    const bookmark = {
      id: generateId(),
      bookId: state.bookMeta.id,
      type: 'bookmark',
      chapterIndex: state.chapterIndex,
      chapterTitle: state.chapterTitle,
      chapterProgress: state.chapterProgress || 0,
      quote: excerpt,
      createdAt: Date.now(),
    };

    await saveAnnotation(bookmark);
    annotations.unshift(bookmark);
    renderLists();
    updateBookmarkButtonState();
    showToast('Halaman ditandai ke Bookmark!', 'success');
  }

  function captureSelectionContext(contentEl) {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!contentEl.contains(range.commonAncestorContainer)) return null;

    const quote = sel.toString();
    if (!quote || !quote.trim() || quote.trim().length < 2) return null;

    // Compute prefix & suffix from fullText relative to startContainer
    const preRange = document.createRange();
    preRange.selectNodeContents(contentEl);
    preRange.setEnd(range.startContainer, range.startOffset);
    const beforeText = preRange.toString();

    const postRange = document.createRange();
    postRange.selectNodeContents(contentEl);
    postRange.setStart(range.endContainer, range.endOffset);
    const afterText = postRange.toString();

    return {
      quote,
      prefix: beforeText.slice(-32),
      suffix: afterText.slice(0, 32),
      rect: range.getBoundingClientRect(),
    };
  }

  function handleSelectionRelease() {
    const state = getState();
    if (!state.contentEl) return;

    const captured = captureSelectionContext(state.contentEl);
    if (!captured) {
      hidePopover();
      return;
    }

    pendingSelection = captured;
    showPopoverAt(captured.rect);
  }

  function showPopoverAt(rect) {
    if (!els.popover || !rect) return;
    els.popover.hidden = false;
    const popRect = els.popover.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const left = Math.max(12, Math.min(window.innerWidth - popRect.width - 12, centerX - popRect.width / 2));
    let top = rect.top - popRect.height - 10;
    if (top < 64) {
      top = Math.min(window.innerHeight - popRect.height - 12, rect.bottom + 10);
    }
    els.popover.style.left = `${left}px`;
    els.popover.style.top = `${top}px`;
  }

  function hidePopover() {
    if (els.popover) els.popover.hidden = true;
  }

  async function createHighlight(color = 'yellow', note = '') {
    const state = getState();
    if (!pendingSelection || !state.bookMeta) return null;

    const item = {
      id: generateId(),
      bookId: state.bookMeta.id,
      type: 'highlight',
      chapterIndex: state.chapterIndex,
      chapterTitle: state.chapterTitle,
      chapterProgress: state.chapterProgress || 0,
      quote: pendingSelection.quote,
      prefix: pendingSelection.prefix,
      suffix: pendingSelection.suffix,
      color,
      note: note.trim(),
      createdAt: Date.now(),
    };

    await saveAnnotation(item);
    annotations.unshift(item);
    window.getSelection()?.removeAllRanges();
    hidePopover();
    pendingSelection = null;

    applyChapterHighlights(state.contentEl, state.chapterIndex);
    renderLists();
    showToast(note ? 'Highlight & catatan tersimpan!' : 'Teks disorot!', 'success');
    return item;
  }

  function setModalColor(color) {
    modalSelectedColor = color;
    els.noteColorBtns.forEach((btn) => {
      btn.classList.toggle('is-selected', btn.getAttribute('data-note-color') === color);
    });
  }

  function openNoteModalForNew(color = 'yellow') {
    if (!pendingSelection) return;
    editingHighlightId = null;
    els.noteQuote.textContent = pendingSelection.quote.trim();
    els.noteTextarea.value = '';
    els.noteDeleteBtn.hidden = true;
    setModalColor(color);
    hidePopover();
    els.noteModal.hidden = false;
    setTimeout(() => els.noteTextarea.focus(), 40);
  }

  function openNoteModalForExisting(hlId) {
    const hl = getHighlights().find((h) => h.id === hlId);
    if (!hl) return;
    editingHighlightId = hl.id;
    els.noteQuote.textContent = hl.quote.trim();
    els.noteTextarea.value = hl.note || '';
    els.noteDeleteBtn.hidden = false;
    setModalColor(hl.color || 'yellow');
    hidePopover();
    els.noteModal.hidden = false;
    setTimeout(() => els.noteTextarea.focus(), 40);
  }

  function closeNoteModal() {
    editingHighlightId = null;
    if (els.noteModal) els.noteModal.hidden = true;
  }

  async function saveNoteModal() {
    const state = getState();
    const noteText = els.noteTextarea.value.trim();

    if (editingHighlightId) {
      const updated = await updateAnnotation(editingHighlightId, {
        note: noteText,
        color: modalSelectedColor,
      });
      if (updated) {
        annotations = annotations.map((a) => (a.id === editingHighlightId ? updated : a));
        applyChapterHighlights(state.contentEl, state.chapterIndex);
        renderLists();
        showToast('Highlight diperbarui.', 'success');
      }
      closeNoteModal();
    } else {
      const saved = await createHighlight(modalSelectedColor, noteText);
      if (saved) closeNoteModal();
    }
  }

  async function deleteEditingHighlight() {
    if (!editingHighlightId) return;
    const state = getState();
    await deleteAnnotation(editingHighlightId);
    annotations = annotations.filter((a) => a.id !== editingHighlightId);
    closeNoteModal();
    applyChapterHighlights(state.contentEl, state.chapterIndex);
    renderLists();
    showToast('Highlight dihapus.', 'info');
  }

  function renderLists() {
    const bookmarks = getBookmarks();
    const highlights = getHighlights();

    if (els.bookmarksCount) els.bookmarksCount.textContent = bookmarks.length ? `(${bookmarks.length})` : '';
    if (els.highlightsCount) els.highlightsCount.textContent = highlights.length ? `(${highlights.length})` : '';

    if (els.bookmarksList) {
      if (bookmarks.length === 0) {
        els.bookmarksList.innerHTML = `
          <div class="sidebar-empty">
            <p>Belum ada bookmark.</p>
            <span>Tekan ikon pita di atas atau tombol <strong>B</strong> untuk menandai halaman.</span>
          </div>`;
      } else {
        els.bookmarksList.innerHTML = bookmarks.map((b) => `
          <div class="annot-item" data-jump-id="${escapeHtml(b.id)}">
            <div class="annot-item-head">
              <span class="annot-chapter">${escapeHtml(b.chapterTitle || `Bab ${b.chapterIndex + 1}`)}</span>
              <button type="button" class="annot-del-btn" data-del-annot="${escapeHtml(b.id)}" title="Hapus bookmark">&times;</button>
            </div>
            ${b.quote ? `<p class="annot-excerpt">${escapeHtml(b.quote)}...</p>` : ''}
            <span class="annot-time">${formatDate(b.createdAt)}</span>
          </div>
        `).join('');
      }
    }

    if (els.highlightsList) {
      if (highlights.length === 0) {
        els.highlightsList.innerHTML = `
          <div class="sidebar-empty">
            <p>Belum ada highlight atau catatan.</p>
            <span>Blok teks apa saja di dalam buku untuk menyorot atau menambahkan catatan.</span>
          </div>`;
      } else {
        els.highlightsList.innerHTML = highlights.map((h) => `
          <div class="annot-item annot-hl-${escapeHtml(h.color || 'yellow')}" data-jump-id="${escapeHtml(h.id)}">
            <div class="annot-item-head">
              <span class="annot-chapter">${escapeHtml(h.chapterTitle || `Bab ${h.chapterIndex + 1}`)}</span>
              <div class="annot-actions">
                <button type="button" class="annot-edit-btn" data-edit-hl="${escapeHtml(h.id)}" title="Edit catatan">Edit</button>
                <button type="button" class="annot-del-btn" data-del-annot="${escapeHtml(h.id)}" title="Hapus">&times;</button>
              </div>
            </div>
            <blockquote class="annot-quote">“${escapeHtml(h.quote.trim())}”</blockquote>
            ${h.note ? `<p class="annot-note">${escapeHtml(h.note)}</p>` : ''}
            <span class="annot-time">${formatDate(h.createdAt)}</span>
          </div>
        `).join('');
      }
    }
  }

  // Bind popover actions
  els.popover?.addEventListener('mousedown', (e) => {
    // Prevent losing text selection when clicking toolbar buttons
    e.preventDefault();
  });

  els.popover?.addEventListener('click', async (e) => {
    const colorBtn = e.target.closest('[data-hl-color]');
    if (colorBtn) {
      await createHighlight(colorBtn.getAttribute('data-hl-color'));
      return;
    }

    const actionBtn = e.target.closest('[data-sel-action]');
    if (!actionBtn || !pendingSelection) return;
    const action = actionBtn.getAttribute('data-sel-action');

    if (action === 'note') {
      openNoteModalForNew('yellow');
    } else if (action === 'copy') {
      try {
        await navigator.clipboard.writeText(pendingSelection.quote);
        showToast('Teks disalin ke clipboard.', 'success');
      } catch {
        showToast('Gagal menyalin teks.', 'error');
      }
      window.getSelection()?.removeAllRanges();
      hidePopover();
    } else if (action === 'speak') {
      const text = pendingSelection.quote;
      window.getSelection()?.removeAllRanges();
      hidePopover();
      onSpeakText(text);
    }
  });

  // Bind sidebar list clicks
  function handleSidebarListClick(e) {
    const delBtn = e.target.closest('[data-del-annot]');
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.getAttribute('data-del-annot');
      deleteAnnotation(id).then(() => {
        annotations = annotations.filter((a) => a.id !== id);
        const state = getState();
        applyChapterHighlights(state.contentEl, state.chapterIndex);
        renderLists();
        updateBookmarkButtonState();
        showToast('Anotasi dihapus.', 'info');
      });
      return;
    }

    const editBtn = e.target.closest('[data-edit-hl]');
    if (editBtn) {
      e.stopPropagation();
      openNoteModalForExisting(editBtn.getAttribute('data-edit-hl'));
      return;
    }

    const itemEl = e.target.closest('[data-jump-id]');
    if (itemEl) {
      const id = itemEl.getAttribute('data-jump-id');
      const annot = annotations.find((a) => a.id === id);
      if (annot) onJumpToAnnotation(annot);
    }
  }

  els.bookmarksList?.addEventListener('click', handleSidebarListClick);
  els.highlightsList?.addEventListener('click', handleSidebarListClick);

  // Bind note modal
  els.noteColorBtns.forEach((btn) => {
    btn.addEventListener('click', () => setModalColor(btn.getAttribute('data-note-color')));
  });
  els.noteSaveBtn?.addEventListener('click', saveNoteModal);
  els.noteDeleteBtn?.addEventListener('click', deleteEditingHighlight);
  els.noteCloseBtns.forEach((btn) => btn.addEventListener('click', closeNoteModal));
  els.noteModal?.addEventListener('click', (e) => {
    if (e.target === els.noteModal) closeNoteModal();
  });

  // Hide popover if user clicks elsewhere
  document.addEventListener('mousedown', (e) => {
    if (els.popover && !els.popover.hidden && !els.popover.contains(e.target)) {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) hidePopover();
    }
  });

  return {
    loadForBook,
    clearMemory,
    applyChapterHighlights,
    toggleBookmark,
    updateBookmarkButtonState,
    handleSelectionRelease,
    openNoteModalForExisting,
    hidePopover,
    closeNoteModal,
  };
}
