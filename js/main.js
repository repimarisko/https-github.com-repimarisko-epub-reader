/**
 * Main entry point for LuminaRead Web EPUB Reader.
 * Bootstraps preferences, toast notifications, Library & Reader views, and keyboard shortcuts.
 */

import { loadPrefs, savePrefs } from './storage.js';
import { createLibraryController } from './library-ui.js';
import { createReaderEngine } from './reader-engine.js';

function createToastManager() {
  const container = document.getElementById('toast-container');
  return function showToast(message, type = 'info') {
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = message;
    container.appendChild(el);
    requestAnimationFrame(() => el.classList.add('is-visible'));
    setTimeout(() => {
      el.classList.remove('is-visible');
      setTimeout(() => el.remove(), 260);
    }, 3200);
  };
}

async function init() {
  const showToast = createToastManager();
  const prefs = loadPrefs();

  // Apply saved theme immediately on Library view too
  document.documentElement.dataset.theme = prefs.theme || 'light';

  const themeQuickBtn = document.getElementById('btn-lib-theme');
  const THEME_CYCLE = ['light', 'sepia', 'dark', 'night'];

  const handlePrefsChange = (patch) => {
    const updated = savePrefs(patch);
    Object.assign(prefs, updated);
    document.documentElement.dataset.theme = prefs.theme || 'light';
  };

  let library = null;
  const reader = createReaderEngine({
    prefs,
    onPrefsChange: handlePrefsChange,
    showToast,
    onBackToLibrary: () => {
      library?.refresh();
    },
  });

  library = createLibraryController({
    onOpenBook: (bookMeta) => reader.openBook(bookMeta),
    showToast,
  });

  themeQuickBtn?.addEventListener('click', () => {
    const idx = THEME_CYCLE.indexOf(prefs.theme || 'light');
    const nextTheme = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
    handlePrefsChange({ theme: nextTheme });
    const labels = { light: 'Terang', sepia: 'Sepia', dark: 'Gelap', night: 'Malam' };
    showToast(`Tema: ${labels[nextTheme]}`, 'info');
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable;

    if (e.key === 'Escape') {
      reader.closeOverlays();
      library.closeModals();
      return;
    }

    if (!reader.isOpen()) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      reader.openSearch();
      return;
    }

    if (isTyping) return;

    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      if (e.key === 'ArrowRight') reader.navRight();
      else reader.nextPage();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      if (e.key === 'ArrowLeft') reader.navLeft();
      else reader.prevPage();
    } else if (e.key === ' ') {
      // In paginated mode, Space turns page; in scroll mode let browser scroll naturally
      if (prefs.layoutMode !== 'scroll') {
        e.preventDefault();
        if (e.shiftKey) reader.prevPage();
        else reader.nextPage();
      }
    } else if (e.key.toLowerCase() === 'b' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      reader.toggleBookmark();
    }
  });

  // Load persisted books into Library
  await library.refresh();
}

init().catch((err) => {
  console.error('Initialization failed:', err);
});
