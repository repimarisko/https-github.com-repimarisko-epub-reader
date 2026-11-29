/**
 * Full-text search across all chapters of the active EPUB book.
 */

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createSearchController({ getBook, onJumpToResult }) {
  const inputEl = document.getElementById('search-input');
  const clearBtn = document.getElementById('search-clear');
  const summaryEl = document.getElementById('search-summary');
  const resultsEl = document.getElementById('search-results');

  let debounceTimer = null;
  let lastQuery = '';
  let currentResults = [];

  function reset() {
    lastQuery = '';
    currentResults = [];
    if (inputEl) inputEl.value = '';
    if (clearBtn) clearBtn.hidden = true;
    if (summaryEl) summaryEl.textContent = '';
    if (resultsEl) {
      resultsEl.innerHTML = `
        <div class="sidebar-empty">
          <p>Cari kata atau frasa di seluruh buku.</p>
          <span>Ketik minimal 2 karakter untuk mulai mencari.</span>
        </div>`;
    }
  }

  async function executeSearch(rawQuery) {
    const query = rawQuery.trim();
    lastQuery = query;
    if (clearBtn) clearBtn.hidden = !query;

    if (query.length < 2) {
      currentResults = [];
      if (summaryEl) summaryEl.textContent = '';
      if (resultsEl) {
        resultsEl.innerHTML = `
          <div class="sidebar-empty">
            <p>Cari kata atau frasa di seluruh buku.</p>
            <span>Ketik minimal 2 karakter untuk mulai mencari.</span>
          </div>`;
      }
      return;
    }

    const book = getBook();
    if (!book) return;

    if (summaryEl) summaryEl.textContent = 'Mencari di seluruh bab...';
    const needle = query.toLowerCase();
    const matches = [];
    const MAX_RESULTS = 120;

    for (let chIdx = 0; chIdx < book.chapterCount; chIdx++) {
      if (lastQuery !== query) return; // Aborted by newer query
      const text = await book.getChapterPlainText(chIdx);
      if (!text) continue;
      const lower = text.toLowerCase();
      const chapterTitle = book.getChapterTitle(chIdx);

      let pos = 0;
      let occurrenceInChapter = 0;
      while ((pos = lower.indexOf(needle, pos)) !== -1) {
        const startCtx = Math.max(0, pos - 42);
        const endCtx = Math.min(text.length, pos + query.length + 58);
        matches.push({
          chapterIndex: chIdx,
          chapterTitle,
          occurrenceInChapter,
          query,
          before: (startCtx > 0 ? '…' : '') + text.slice(startCtx, pos),
          matchText: text.slice(pos, pos + query.length),
          after: text.slice(pos + query.length, endCtx) + (endCtx < text.length ? '…' : ''),
        });
        occurrenceInChapter++;
        pos += needle.length;
        if (matches.length >= MAX_RESULTS) break;
      }
      if (matches.length >= MAX_RESULTS) break;
    }

    if (lastQuery !== query) return;
    currentResults = matches;

    if (matches.length === 0) {
      if (summaryEl) summaryEl.textContent = `Tidak ditemukan hasil untuk "${query}".`;
      if (resultsEl) {
        resultsEl.innerHTML = `
          <div class="sidebar-empty">
            <p>Tidak ada kecocokan.</p>
            <span>Coba gunakan kata kunci yang lebih singkat.</span>
          </div>`;
      }
      return;
    }

    if (summaryEl) {
      summaryEl.textContent = matches.length >= MAX_RESULTS
        ? `Menampilkan ${MAX_RESULTS}+ hasil untuk "${query}"`
        : `Ditemukan ${matches.length} hasil untuk "${query}"`;
    }

    if (resultsEl) {
      resultsEl.innerHTML = matches.map((m, idx) => `
        <button type="button" class="search-result-item" data-search-idx="${idx}">
          <span class="search-result-chapter">${escapeHtml(m.chapterTitle)}</span>
          <span class="search-result-snippet">
            ${escapeHtml(m.before)}<mark>${escapeHtml(m.matchText)}</mark>${escapeHtml(m.after)}
          </span>
        </button>
      `).join('');
    }
  }

  inputEl?.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => executeSearch(inputEl.value), 220);
  });

  clearBtn?.addEventListener('click', () => {
    reset();
    inputEl?.focus();
  });

  resultsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-search-idx]');
    if (!btn) return;
    const idx = Number(btn.getAttribute('data-search-idx'));
    const result = currentResults[idx];
    if (result) onJumpToResult(result);
  });

  return {
    reset,
    focus: () => inputEl?.focus(),
    executeSearch,
  };
}
