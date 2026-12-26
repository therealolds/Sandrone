// CSV Comparator (ES module)
// Two modes:
//  - rows:      multiset comparison of records — row order is ignored, duplicates are counted.
//  - identical: byte-for-byte comparison (see compareCommon.js).
// Batch: the same two notions of "same", applied to many files to keep only the distinct ones.

import { readText, groupDistinct, identicalBatch, compareSources } from './compareCommon.js';

const LF = 10, CR = 13, QUOTE = 34;

// Parse a record that contains quotes, starting at `start`. Returns its key and the index of
// its line terminator. Fields without delimiter / quote / newline are re-joined, so the key
// equals the raw text of the same record written without quotes ("Enzo";Ferrari = Enzo;Ferrari);
// otherwise the key is the JSON of the fields, which always contains '"' and so can never
// clash with a raw (quote-free) key.
function parseQuotedRecord(text, start, delimiter) {
  const n = text.length;
  const fields = [];
  let field = '';
  let inQuotes = false;
  let quoted = false; // a quote is special only at the start of a field, elsewhere it's plain text
  let k = start;
  for (; k < n; k++) {
    const ch = text[k];
    if (inQuotes) {
      if (ch === '"') {
        if (text[k + 1] === '"') { field += '"'; k++; }
        else inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !quoted && !field.trim()) { inQuotes = quoted = true; continue; }
    if (ch === delimiter) { fields.push(field); field = ''; quoted = false; continue; }
    if (ch === '\n' || ch === '\r') break;
    field += ch;
  }
  fields.push(field);
  const plain = fields.every((f) => !f.includes(delimiter) && !/[\r\n"]/.test(f));
  return { key: plain ? fields.join(delimiter) : JSON.stringify(fields), end: k };
}

// Call fn(key) for every record of `text`. Records without quotes (the common case) are keyed
// by their raw text, with no per-character work.
export function forEachRecord(text, delimiter, { ignoreHeader = false, ignoreEmpty = true, onProgress } = {}, fn) {
  const n = text.length;
  let skipHeader = ignoreHeader;
  let i = 0;
  let step = 0;

  while (i < n) {
    let j = i;
    let c = 0;
    while (j < n) {
      c = text.charCodeAt(j);
      if (c === LF || c === CR || c === QUOTE) break;
      j++;
    }
    let key;
    if (j < n && c === QUOTE) {
      const rec = parseQuotedRecord(text, i, delimiter);
      key = rec.key;
      j = rec.end;
    } else {
      key = text.slice(i, j);
    }
    // Skip the line terminator: CRLF, LF or a lone CR. A final newline does not start a new record.
    if (text.charCodeAt(j) === CR && text.charCodeAt(j + 1) === LF) j += 2;
    else if (j < n) j += 1;
    i = j;

    if (ignoreEmpty && key === '') continue;
    if (skipHeader) { skipHeader = false; continue; }
    fn(key);
    if (onProgress && (++step & 0xffff) === 0) onProgress(i / n);
  }
}

// Count every record of `text` by key.
export function countRecords(text, delimiter, opts = {}) {
  const counts = new Map();
  let records = 0;
  forEachRecord(text, delimiter, opts, (key) => {
    counts.set(key, (counts.get(key) || 0) + 1);
    records++;
  });
  return { counts, records };
}

// 64-bit string hash as two 32-bit lanes (cyrb53 mixing), left in h1 / h2 to avoid allocations.
let h1 = 0, h2 = 0;
function hashString(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  h1 = a >>> 0;
  h2 = b >>> 0;
}

// Fingerprint of a file's rows that ignores their order: the sum of every record's hash
// (duplicates included), plus the record count. Same rows in any order → same fingerprint.
export function rowsFingerprint(text, delimiter, opts = {}) {
  let s1 = 0, s2 = 0, records = 0;
  forEachRecord(text, delimiter, opts, (key) => {
    hashString(key);
    s1 = (s1 + h1) >>> 0;
    s2 = (s2 + h2) >>> 0;
    records++;
  });
  return { fingerprint: `${records}:${s1.toString(16)}:${s2.toString(16)}`, records };
}

// Records of `a` that `b` doesn't have (as many times as they are missing).
function missingFrom(a, b, sampleLimit) {
  let count = 0;
  const sample = [];
  for (const [key, n] of a) {
    const extra = n - (b.get(key) || 0);
    if (extra <= 0) continue;
    count += extra;
    for (let k = 0; k < extra && sample.length < sampleLimit; k++) sample.push(key);
  }
  return { count, sample };
}

// Turn a record key back into a CSV line for display.
export function keyToLine(key, delimiter) {
  if (!key.startsWith('["')) return key;
  const needsQuotes = (f) => f.includes(delimiter) || /[\r\n"]/.test(f);
  return JSON.parse(key).map((f) => (needsQuotes(f) ? '"' + f.replace(/"/g, '""') + '"' : f)).join(delimiter);
}

export function compareRows(textA, textB, { delimiter = ',', ignoreHeader = false, ignoreEmpty = true, sampleLimit = 200, onProgress } = {}) {
  const opts = (label) => ({ ignoreHeader, ignoreEmpty, onProgress: onProgress && ((f) => onProgress(label, f)) });
  const a = countRecords(textA, delimiter, opts('Parsing A'));
  const b = countRecords(textB, delimiter, opts('Parsing B'));
  onProgress?.('Comparing', null);
  const missingInB = missingFrom(a.counts, b.counts, sampleLimit);
  const missingInA = missingFrom(b.counts, a.counts, sampleLimit);
  const toLines = (m) => ({ count: m.count, sample: m.sample.map((k) => keyToLine(k, delimiter)) });
  return {
    mode: 'rows',
    recordsA: a.records,
    recordsB: b.records,
    missingInB: toLines(missingInB),
    missingInA: toLines(missingInA),
  };
}

// job: { type: 'pair' | 'batch', mode: 'rows' | 'identical', a, b, files, delimiter, ignoreHeader, ignoreEmpty, sampleLimit }
export async function runJob(job, onProgress, signal) {
  if (job.type === 'batch') {
    if (job.mode === 'identical') return identicalBatch(job, onProgress, signal);
    const opts = { ignoreHeader: job.ignoreHeader, ignoreEmpty: job.ignoreEmpty };
    const res = await groupDistinct(job.files, async (file, label) => {
      const text = await file.text();
      return rowsFingerprint(text, job.delimiter, { ...opts, onProgress: onProgress && ((f) => onProgress(label, f)) });
    }, { onProgress, signal, yieldBetween: !!signal });
    return { ...res, compareMode: 'rows' };
  }
  if (job.mode === 'identical') return compareSources(job.a, job.b, onProgress);
  onProgress?.('Reading A', null);
  const textA = await readText(job.a);
  onProgress?.('Reading B', null);
  const textB = await readText(job.b);
  return compareRows(textA, textB, { ...job, onProgress });
}

export default { runJob, compareRows, countRecords, rowsFingerprint, keyToLine };
