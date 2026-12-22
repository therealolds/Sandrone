// Shared, DOM-free helpers for the comparators (CSV / JSON / XML).
// Used both by compare.worker.js and, as a fallback, by the pages themselves.

const LF = 10, CR = 13;

// ---- Reading inputs: a source is { file: File } or { text: string } ----
export const readText = (src) => (src.file ? src.file.text() : Promise.resolve(src.text ?? ''));
export const readBytes = async (src) => (src.file ? new Uint8Array(await src.file.arrayBuffer()) : new TextEncoder().encode(src.text ?? ''));

// ---- Hashes ----
export async function sha256Hex(u8) {
  if (!globalThis.crypto?.subtle) return null; // only in secure contexts (https, localhost, file)
  const digest = await crypto.subtle.digest('SHA-256', u8);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// 64-bit non-cryptographic hash (cyrb53 mixing) of bytes or of a string's char codes.
function hash64(len, at) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < len; i++) {
    const c = at(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${len}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`;
}
export const hashBytes = (u8) => hash64(u8.length, (i) => u8[i]);

// Fingerprint of a (possibly large) canonical string: SHA-256 when available, else 64-bit hash.
export async function fingerprintText(s) {
  return (await sha256Hex(new TextEncoder().encode(s))) ?? hash64(s.length, (i) => s.charCodeAt(i));
}

// ---- Identical (byte-for-byte) comparison ----
const hasBom = (u8) => u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf;

function lineAt(u8, start) {
  let end = u8.indexOf(LF, start);
  if (end === -1) end = u8.length;
  const clipped = Math.min(end, start + 200);
  const text = new TextDecoder().decode(u8.subarray(start, clipped)).replace(/\r$/, '');
  return clipped < end ? text + '…' : text;
}

export async function compareBytes(a, b) {
  const [hashA, hashB] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  const result = { mode: 'identical', sizeA: a.length, sizeB: b.length, hashA, hashB };
  const len = Math.min(a.length, b.length);
  let i = 0;
  while (i < len && a[i] === b[i]) i++;
  if (i === len && a.length === b.length) return { ...result, identical: true };

  let line = 1, lineStart = 0;
  for (let k = 0; k < i; k++) if (a[k] === LF) { line++; lineStart = k + 1; }

  const hints = [];
  const crA = a.includes(CR), crB = b.includes(CR);
  if (crA !== crB) hints.push(`Different line endings: ${crA ? 'A' : 'B'} uses Windows (CRLF), ${crA ? 'B' : 'A'} uses Unix (LF).`);
  if (hasBom(a) !== hasBom(b)) hints.push(`Only ${hasBom(a) ? 'A' : 'B'} starts with a UTF-8 BOM (invisible marker added by some editors, e.g. Excel).`);

  return {
    ...result,
    identical: false,
    firstDiff: {
      offset: i,
      line,
      column: i - lineStart + 1,
      lineA: lineStart < a.length ? lineAt(a, lineStart) : null,
      lineB: lineStart < b.length ? lineAt(b, lineStart) : null,
      endOf: i === a.length ? 'A' : i === b.length ? 'B' : null, // one input is a prefix of the other
    },
    hints,
  };
}

export async function compareSources(a, b, onProgress) {
  onProgress?.('Reading files', null);
  const [ba, bb] = await Promise.all([readBytes(a), readBytes(b)]);
  onProgress?.('Comparing bytes', null);
  return compareBytes(ba, bb);
}

// ---- Batch: keep only the distinct files ----
export const byName = (x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0);

export function checkCancelled(signal) {
  if (signal?.cancelled) throw new Error('Cancelled');
}

// fingerprintOf(file, label, onProgress) → { fingerprint, records?, note? }.
// Files are processed one at a time in name order; from each group of files with the same
// fingerprint, the first (alphabetically lowest name) is kept.
export async function groupDistinct(files, fingerprintOf, { onProgress, signal, yieldBetween = false } = {}) {
  const order = files.map((file, index) => ({ file, index }))
    .sort((x, y) => byName(x.file, y.file) || x.index - y.index);
  const groups = new Map();
  for (let i = 0; i < order.length; i++) {
    checkCancelled(signal);
    if (yieldBetween) await new Promise((r) => setTimeout(r, 0)); // let the page repaint / handle Cancel
    const { file, index } = order[i];
    const label = `File ${i + 1}/${order.length} (${file.name})`;
    onProgress?.(label, null);
    const { fingerprint, records = null, note = null } = await fingerprintOf(file, label, onProgress);
    const group = groups.get(fingerprint);
    if (group) group.duplicates.push({ index, name: file.name });
    else groups.set(fingerprint, { keep: { index, name: file.name, size: file.size }, records, note, fingerprint, duplicates: [] });
  }
  return { mode: 'batch', total: order.length, groups: [...groups.values()] };
}

export async function bytesFingerprint(file) {
  const u8 = new Uint8Array(await file.arrayBuffer());
  return { fingerprint: (await sha256Hex(u8)) ?? 'h:' + hashBytes(u8) };
}

export const identicalBatch = (job, onProgress, signal) =>
  groupDistinct(job.files, bytesFingerprint, { onProgress, signal, yieldBetween: !!signal }).then((r) => ({ ...r, compareMode: 'identical' }));

// ---- CRC-32 (needed by the zip format) ----
let crcTable = null;
function crc32(u8) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export async function crc32Files(files, onProgress, signal) {
  const out = [];
  for (let i = 0; i < files.length; i++) {
    checkCancelled(signal);
    onProgress?.(`Preparing zip ${i + 1}/${files.length}`, null);
    out.push(crc32(new Uint8Array(await files[i].arrayBuffer())));
  }
  return out;
}

// Cap a (possibly huge) iterable of diff lines: keep the first `limit`, count them all.
export function capLines(iterable, limit) {
  const lines = [];
  let count = 0;
  for (const line of iterable) {
    if (count < limit) lines.push(line);
    count++;
  }
  return { lines, count };
}
