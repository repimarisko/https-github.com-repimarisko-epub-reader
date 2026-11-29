/**
 * Zero-dependency ZIP Reader (Store + Deflate via native DecompressionStream)
 * and ZIP Writer (Store + CRC32) for EPUB files.
 */

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

// Precompute CRC-32 lookup table
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Check if ArrayBuffer starts with ZIP local file header signature (PK\x03\x04)
 */
export function isZipBuffer(buffer) {
  if (!buffer || buffer.byteLength < 22) return false;
  const bytes = new Uint8Array(buffer, 0, 4);
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function normalizeZipPath(path) {
  return String(path || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
}

async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser ini tidak mendukung DecompressionStream. Gunakan Chrome/Edge/Firefox/Safari versi terbaru.');
  }
  const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Open a ZIP archive from an ArrayBuffer
 */
export function openZip(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Locate End of Central Directory (EOCD) signature: 0x06054b50
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error('File bukan arsip ZIP/EPUB yang valid (EOCD tidak ditemukan).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const entries = new Map();
  const entriesLower = new Map();

  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > bytes.length) break;
    const sig = view.getUint32(offset, true);
    if (sig !== 0x02014b50) {
      throw new Error('Struktur Central Directory ZIP rusak.');
    }

    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    const rawName = bytes.subarray(offset + 46, offset + 46 + nameLen);
    const name = normalizeZipPath(textDecoder.decode(rawName));

    const entry = {
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    };

    if (!name.endsWith('/')) {
      entries.set(name, entry);
      entriesLower.set(name.toLowerCase(), entry);
    }

    offset += 46 + nameLen + extraLen + commentLen;
  }

  function findEntry(path) {
    const norm = normalizeZipPath(path);
    if (entries.has(norm)) return entries.get(norm);
    try {
      const decoded = normalizeZipPath(decodeURIComponent(norm));
      if (entries.has(decoded)) return entries.get(decoded);
      if (entriesLower.has(decoded.toLowerCase())) return entriesLower.get(decoded.toLowerCase());
    } catch {
      // Ignore malformed URI sequences
    }
    if (entriesLower.has(norm.toLowerCase())) return entriesLower.get(norm.toLowerCase());
    return null;
  }

  async function getBytes(path) {
    const entry = findEntry(path);
    if (!entry) return null;

    const lfh = entry.localHeaderOffset;
    if (lfh + 30 > bytes.length || view.getUint32(lfh, true) !== 0x04034b50) {
      throw new Error(`Header lokal ZIP tidak valid untuk: ${entry.name}`);
    }

    const localNameLen = view.getUint16(lfh + 26, true);
    const localExtraLen = view.getUint16(lfh + 28, true);
    const dataStart = lfh + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + entry.compressedSize;

    if (dataEnd > bytes.length) {
      throw new Error(`Data ZIP terpotong untuk: ${entry.name}`);
    }

    const slice = bytes.subarray(dataStart, dataEnd);
    if (entry.method === 0) {
      return new Uint8Array(slice);
    }
    if (entry.method === 8) {
      return inflateRaw(slice);
    }
    throw new Error(`Metode kompresi ZIP tidak didukung (${entry.method}) untuk: ${entry.name}`);
  }

  async function getText(path) {
    const data = await getBytes(path);
    if (!data) return null;
    // Strip UTF-8 BOM if present
    const start = (data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) ? 3 : 0;
    return textDecoder.decode(start ? data.subarray(start) : data);
  }

  async function getBlob(path, mimeType = 'application/octet-stream') {
    const data = await getBytes(path);
    if (!data) return null;
    return new Blob([data], { type: mimeType });
  }

  return {
    entries,
    listEntries: () => Array.from(entries.keys()),
    has: (path) => findEntry(path) !== null,
    getBytes,
    getText,
    getBlob,
  };
}

/**
 * Create a valid ZIP ArrayBuffer (uncompressed Store method, UTF-8 filenames).
 * Useful for building the built-in sample EPUB file.
 * @param {Array<{ path: string, data: string | Uint8Array }>} files
 * @returns {ArrayBuffer}
 */
export function createZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = textEncoder.encode(normalizeZipPath(file.path));
    const dataBytes = typeof file.data === 'string'
      ? textEncoder.encode(file.data)
      : new Uint8Array(file.data);
    const checksum = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const lfhView = new DataView(lfh.buffer);
    lfhView.setUint32(0, 0x04034b50, true); // signature
    lfhView.setUint16(4, 20, true);         // version needed
    lfhView.setUint16(6, 0x0800, true);     // UTF-8 flag
    lfhView.setUint16(8, 0, true);          // method: Store
    lfhView.setUint16(10, 0, true);         // mod time
    lfhView.setUint16(12, 0, true);         // mod date
    lfhView.setUint32(14, checksum, true);  // crc32
    lfhView.setUint32(18, size, true);      // compressed size
    lfhView.setUint32(22, size, true);      // uncompressed size
    lfhView.setUint16(26, nameBytes.length, true);
    lfhView.setUint16(28, 0, true);         // extra len
    lfh.set(nameBytes, 30);

    localParts.push(lfh, dataBytes);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdhView = new DataView(cdh.buffer);
    cdhView.setUint32(0, 0x02014b50, true); // signature
    cdhView.setUint16(4, 20, true);         // version made by
    cdhView.setUint16(6, 20, true);         // version needed
    cdhView.setUint16(8, 0x0800, true);     // UTF-8 flag
    cdhView.setUint16(10, 0, true);         // method: Store
    cdhView.setUint16(12, 0, true);         // mod time
    cdhView.setUint16(14, 0, true);         // mod date
    cdhView.setUint32(16, checksum, true);  // crc32
    cdhView.setUint32(20, size, true);      // compressed size
    cdhView.setUint32(24, size, true);      // uncompressed size
    cdhView.setUint16(28, nameBytes.length, true);
    cdhView.setUint16(30, 0, true);         // extra len
    cdhView.setUint16(32, 0, true);         // comment len
    cdhView.setUint16(34, 0, true);         // disk start
    cdhView.setUint16(36, 0, true);         // internal attr
    cdhView.setUint32(38, 0, true);         // external attr
    cdhView.setUint32(42, offset, true);    // local header offset
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + dataBytes.length;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const part of centralParts) cdSize += part.length;

  // End of Central Directory (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, files.length, true);
  eocdView.setUint16(10, files.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, cdStart, true);
  eocdView.setUint16(20, 0, true);

  const totalSize = cdStart + cdSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);

  return out.buffer;
}
