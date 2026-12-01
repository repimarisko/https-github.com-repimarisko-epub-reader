/**
 * IndexedDB & localStorage persistence layer for LuminaRead.
 * Stores book metadata, raw EPUB ArrayBuffers, bookmarks/highlights, and reader preferences.
 */

const DB_NAME = 'LuminaReadDB';
const DB_VERSION = 1;
const PREFS_KEY = 'luminaread_prefs_v1';

export const DEFAULT_PREFS = {
  theme: 'light',          // light | sepia | dark | night
  fontFamily: 'serif',     // serif | sans | georgia | mono | accessible
  fontSize: 19,            // px (14 - 32)
  lineHeight: 1.75,        // 1.3 - 2.2
  layoutMode: 'paginated-1', // paginated-1 | paginated-2 | scroll
  pageWidth: 740,          // px max width for scroll / 1-col
  textAlign: 'left',       // left | justify
  comicDirection: 'ltr',   // ltr | rtl (Manga right-to-left)
  ttsRate: 1.0,            // 0.6 - 2.0
  ttsVoiceURI: '',
};

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('annotations')) {
        const store = db.createObjectStore('annotations', { keyPath: 'id' });
        store.createIndex('by_book', 'bookId', { unique: false });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka IndexedDB.'));
  });
  return dbPromise;
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaksi database dibatalkan.'));
  });
}

export function generateId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function listBooks() {
  const db = await openDb();
  const tx = db.transaction('books', 'readonly');
  const books = await reqToPromise(tx.objectStore('books').getAll());
  return books || [];
}

export async function getBook(id) {
  const db = await openDb();
  const tx = db.transaction('books', 'readonly');
  return reqToPromise(tx.objectStore('books').get(id));
}

export async function getBookFile(id) {
  const db = await openDb();
  const tx = db.transaction('files', 'readonly');
  const record = await reqToPromise(tx.objectStore('files').get(id));
  return record ? record.buffer : null;
}

export async function saveBook(bookMeta, arrayBuffer) {
  const db = await openDb();
  const tx = db.transaction(['books', 'files'], 'readwrite');
  tx.objectStore('books').put(bookMeta);
  tx.objectStore('files').put({ id: bookMeta.id, buffer: arrayBuffer });
  await txDone(tx);
  return bookMeta;
}

export async function updateBook(id, patch) {
  const db = await openDb();
  const tx = db.transaction('books', 'readwrite');
  const store = tx.objectStore('books');
  const existing = await reqToPromise(store.get(id));
  if (!existing) return null;
  const updated = { ...existing, ...patch };
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function deleteBook(id) {
  const db = await openDb();
  const tx = db.transaction(['books', 'files', 'annotations'], 'readwrite');
  tx.objectStore('books').delete(id);
  tx.objectStore('files').delete(id);

  // Also delete all annotations belonging to this book
  const annStore = tx.objectStore('annotations');
  const idx = annStore.index('by_book');
  const keys = await reqToPromise(idx.getAllKeys(id));
  for (const key of keys) {
    annStore.delete(key);
  }
  await txDone(tx);
}

export async function listAnnotations(bookId) {
  const db = await openDb();
  const tx = db.transaction('annotations', 'readonly');
  const idx = tx.objectStore('annotations').index('by_book');
  const items = await reqToPromise(idx.getAll(bookId));
  return (items || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function saveAnnotation(annotation) {
  const db = await openDb();
  const tx = db.transaction('annotations', 'readwrite');
  tx.objectStore('annotations').put(annotation);
  await txDone(tx);
  return annotation;
}

export async function updateAnnotation(id, patch) {
  const db = await openDb();
  const tx = db.transaction('annotations', 'readwrite');
  const store = tx.objectStore('annotations');
  const existing = await reqToPromise(store.get(id));
  if (!existing) return null;
  const updated = { ...existing, ...patch };
  store.put(updated);
  await txDone(tx);
  return updated;
}

export async function deleteAnnotation(id) {
  const db = await openDb();
  const tx = db.transaction('annotations', 'readwrite');
  tx.objectStore('annotations').delete(id);
  await txDone(tx);
}

export function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(patch) {
  const merged = { ...loadPrefs(), ...patch };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
  return merged;
}
