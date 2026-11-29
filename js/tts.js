/**
 * Text-to-Speech Controller using Web Speech API (window.speechSynthesis).
 * Reads chapter paragraphs sequentially, highlights active block, auto-scrolls/pages,
 * and supports play/pause/stop, speed adjustment, and voice selection.
 */

export function createTtsController({
  getChapterBlocks,
  getBookLanguage,
  onActiveBlockChange,
  onChapterFinished,
  prefs,
  onPrefsChange,
  showToast,
}) {
  const els = {
    bar: document.getElementById('tts-bar'),
    toggleBtn: document.getElementById('btn-tts-toggle'),
    playPauseBtn: document.getElementById('tts-play-pause'),
    stopBtn: document.getElementById('tts-stop'),
    prevBtn: document.getElementById('tts-prev'),
    nextBtn: document.getElementById('tts-next'),
    rateInput: document.getElementById('tts-rate'),
    rateVal: document.getElementById('tts-rate-val'),
    voiceSelect: document.getElementById('tts-voice'),
    status: document.getElementById('tts-status'),
    closeBtn: document.getElementById('tts-close'),
  };

  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  let blocks = [];
  let currentIndex = 0;
  let isPlaying = false;
  let isPaused = false;
  let activeEl = null;
  let voices = [];
  let utteranceToken = 0;

  function populateVoices() {
    if (!supported || !els.voiceSelect) return;
    voices = window.speechSynthesis.getVoices() || [];
    if (voices.length === 0) {
      els.voiceSelect.innerHTML = '<option value="">Suara Default Browser</option>';
      return;
    }

    const bookLang = (getBookLanguage?.() || 'id').toLowerCase().slice(0, 2);
    // Sort: book language first, then Indonesian/English, then alphabetical
    const sorted = [...voices].sort((a, b) => {
      const aMatch = a.lang.toLowerCase().startsWith(bookLang) ? 0 : 1;
      const bMatch = b.lang.toLowerCase().startsWith(bookLang) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return a.name.localeCompare(b.name);
    });

    els.voiceSelect.innerHTML =
      '<option value="">Suara Otomatis</option>' +
      sorted.map((v) => `<option value="${v.voiceURI}">${v.name} (${v.lang})</option>`).join('');

    if (prefs.ttsVoiceURI && sorted.some((v) => v.voiceURI === prefs.ttsVoiceURI)) {
      els.voiceSelect.value = prefs.ttsVoiceURI;
    }
  }

  function pickVoice() {
    if (!voices.length) voices = window.speechSynthesis?.getVoices?.() || [];
    if (prefs.ttsVoiceURI) {
      const exact = voices.find((v) => v.voiceURI === prefs.ttsVoiceURI);
      if (exact) return exact;
    }
    const bookLang = (getBookLanguage?.() || 'id').toLowerCase().slice(0, 2);
    return (
      voices.find((v) => v.lang.toLowerCase().startsWith(bookLang)) ||
      voices.find((v) => v.default) ||
      voices[0] ||
      null
    );
  }

  function clearActiveHighlight() {
    if (activeEl) {
      activeEl.classList.remove('tts-speaking');
      activeEl = null;
    }
  }

  function updateControlsUI() {
    if (els.playPauseBtn) {
      els.playPauseBtn.innerHTML = isPlaying && !isPaused
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
      els.playPauseBtn.title = isPlaying && !isPaused ? 'Jeda' : 'Putar';
    }
    if (els.toggleBtn) {
      els.toggleBtn.classList.toggle('is-active', !els.bar.hidden);
    }
    if (els.rateInput) els.rateInput.value = String(prefs.ttsRate || 1.0);
    if (els.rateVal) els.rateVal.textContent = `${Number(prefs.ttsRate || 1.0).toFixed(1)}x`;
  }

  function speakBlock(index) {
    if (!supported) {
      showToast('Browser ini tidak mendukung fitur Text-to-Speech.', 'warning');
      return;
    }
    blocks = getChapterBlocks();
    if (!blocks.length) {
      if (els.status) els.status.textContent = 'Tidak ada teks untuk dibacakan.';
      stop();
      return;
    }

    if (index < 0) index = 0;
    if (index >= blocks.length) {
      clearActiveHighlight();
      isPlaying = false;
      isPaused = false;
      updateControlsUI();
      if (onChapterFinished) onChapterFinished();
      return;
    }

    currentIndex = index;
    clearActiveHighlight();

    const blockEl = blocks[currentIndex];
    const text = (blockEl.textContent || '').replace(/\s+/g, ' ').trim();
    if (!text) {
      speakBlock(currentIndex + 1);
      return;
    }

    activeEl = blockEl;
    activeEl.classList.add('tts-speaking');
    onActiveBlockChange?.(activeEl);

    const token = ++utteranceToken;
    window.speechSynthesis.cancel();

    const utter = new SpeechSynthesisUtterance(text);
    const voice = pickVoice();
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = getBookLanguage?.() || 'id-ID';
    }
    utter.rate = Number(prefs.ttsRate || 1.0);

    utter.onend = () => {
      if (token !== utteranceToken) return;
      if (isPlaying && !isPaused) {
        speakBlock(currentIndex + 1);
      }
    };

    utter.onerror = (ev) => {
      if (token !== utteranceToken) return;
      if (ev.error === 'interrupted' || ev.error === 'canceled') return;
      console.warn('TTS error:', ev.error);
      isPlaying = false;
      isPaused = false;
      updateControlsUI();
      if (els.status) els.status.textContent = 'Gagal memutar suara.';
    };

    isPlaying = true;
    isPaused = false;
    if (els.status) els.status.textContent = `Paragraf ${currentIndex + 1} / ${blocks.length}`;
    updateControlsUI();
    window.speechSynthesis.speak(utter);
  }

  function playFromStart(startIndex = 0) {
    if (!supported) {
      showToast('Browser ini tidak mendukung Text-to-Speech.', 'warning');
      return;
    }
    showBar();
    speakBlock(startIndex);
  }

  function speakSnippet(text) {
    if (!supported || !text?.trim()) {
      showToast('Browser ini tidak mendukung Text-to-Speech.', 'warning');
      return;
    }
    showBar();
    clearActiveHighlight();
    const token = ++utteranceToken;
    window.speechSynthesis.cancel();

    const utter = new SpeechSynthesisUtterance(text.trim());
    const voice = pickVoice();
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }
    utter.rate = Number(prefs.ttsRate || 1.0);
    utter.onend = () => {
      if (token !== utteranceToken) return;
      isPlaying = false;
      isPaused = false;
      updateControlsUI();
      if (els.status) els.status.textContent = 'Selesai membacakan kutipan';
    };

    isPlaying = true;
    isPaused = false;
    if (els.status) els.status.textContent = 'Membacakan teks terpilih...';
    updateControlsUI();
    window.speechSynthesis.speak(utter);
  }

  function togglePlayPause() {
    if (!supported) {
      showToast('Browser ini tidak mendukung Text-to-Speech.', 'warning');
      return;
    }
    if (!isPlaying) {
      speakBlock(currentIndex);
      return;
    }
    if (isPaused) {
      window.speechSynthesis.resume();
      isPaused = false;
      if (els.status) els.status.textContent = `Paragraf ${currentIndex + 1} / ${blocks.length}`;
    } else {
      window.speechSynthesis.pause();
      isPaused = true;
      if (els.status) els.status.textContent = 'Dijeda';
    }
    updateControlsUI();
  }

  function stop() {
    utteranceToken++;
    if (supported) window.speechSynthesis.cancel();
    clearActiveHighlight();
    isPlaying = false;
    isPaused = false;
    currentIndex = 0;
    if (els.status) els.status.textContent = 'Siap membacakan';
    updateControlsUI();
  }

  function showBar() {
    if (!els.bar) return;
    els.bar.hidden = false;
    populateVoices();
    updateControlsUI();
  }

  function hideBar() {
    stop();
    if (els.bar) els.bar.hidden = true;
    updateControlsUI();
  }

  function toggleBar() {
    if (els.bar.hidden) {
      showBar();
    } else {
      hideBar();
    }
  }

  // Bind controls
  els.toggleBtn?.addEventListener('click', toggleBar);
  els.playPauseBtn?.addEventListener('click', togglePlayPause);
  els.stopBtn?.addEventListener('click', stop);
  els.prevBtn?.addEventListener('click', () => speakBlock(Math.max(0, currentIndex - 1)));
  els.nextBtn?.addEventListener('click', () => speakBlock(currentIndex + 1));
  els.closeBtn?.addEventListener('click', hideBar);

  els.rateInput?.addEventListener('input', (e) => {
    const rate = parseFloat(e.target.value);
    onPrefsChange({ ttsRate: rate });
    if (els.rateVal) els.rateVal.textContent = `${rate.toFixed(1)}x`;
    if (isPlaying && !isPaused) {
      speakBlock(currentIndex);
    }
  });

  els.voiceSelect?.addEventListener('change', (e) => {
    onPrefsChange({ ttsVoiceURI: e.target.value });
    if (isPlaying && !isPaused) {
      speakBlock(currentIndex);
    }
  });

  if (supported) {
    populateVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', populateVoices);
  }

  return {
    playFromStart,
    speakSnippet,
    stop,
    hideBar,
    toggleBar,
    isPlaying: () => isPlaying,
    onChapterChanged: (autoContinue = false) => {
      if (autoContinue && isPlaying) {
        currentIndex = 0;
        setTimeout(() => speakBlock(0), 120);
      } else {
        stop();
      }
    },
    refreshVoices: populateVoices,
  };
}
