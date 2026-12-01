/**
 * Unified Book Parser Dispatcher.
 * Auto-detects and parses both EPUB (.epub) and Comic Book ZIP (.cbz) archives.
 */

import { openZip, isZipBuffer } from './zip.js';
import { parseEpub } from './epub-parser.js';
import { parseCbz } from './cbz-parser.js';

export function detectBookFormat(arrayBuffer, fileName = '', forcedFormat = '') {
  if (forcedFormat === 'cbz' || forcedFormat === 'epub') return forcedFormat;

  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.cbz')) return 'cbz';
  if (lower.endsWith('.epub')) return 'epub';

  // Inspect ZIP structure when filename extension is absent or generic
  const zip = openZip(arrayBuffer);
  if (zip.has('META-INF/container.xml')) return 'epub';
  const entries = zip.listEntries();
  if (entries.some((p) => p.toLowerCase().endsWith('.opf'))) return 'epub';
  return 'cbz';
}

export async function parseBook(arrayBuffer, fileName = 'Buku', forcedFormat = '') {
  if (!isZipBuffer(arrayBuffer)) {
    throw new Error('File tidak valid. Pastikan file berformat .epub atau .cbz.');
  }
  const format = detectBookFormat(arrayBuffer, fileName, forcedFormat);
  if (format === 'cbz') {
    return parseCbz(arrayBuffer, fileName);
  }
  return parseEpub(arrayBuffer, fileName);
}
