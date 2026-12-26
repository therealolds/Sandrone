// JSON Comparator (ES module)
// Modes:
//  - exact: byte-for-byte check (see compareCommon.js) plus simple +/- line diffs
//  - full: structural compare; ignores key order and array order (see arrayMatch.js)
//  - ordered: structural compare; ignores key order, compares arrays position by position
// Batch: keeps only the distinct files, "same" meaning the same as in the selected mode.

import { readText, readBytes, compareBytes, groupDistinct, identicalBatch, bytesFingerprint, fingerprintText, capLines } from './compareCommon.js';
import { parseJson, stringifyJson, isContainer, ExactNumber, canonicalNumber } from './jsonText.js';
import { matchItems } from './arrayMatch.js';

// Above this many changed lines the line diff falls back to a position-by-position one:
// time and memory of the exact diff grow with the square of the changes.
const MAX_EDITS = 2000;

// Canonical JSON text: sorted keys (and, in full mode, sorted array items), so that values that
// are the same in the selected mode give the same text. Also the document's fingerprint.
function canonicalText(x, full) {
  if (x instanceof ExactNumber || typeof x === 'number') return canonicalNumber(x);
  if (!isContainer(x)) return JSON.stringify(x);
  if (Array.isArray(x)) {
    const items = x.map((v) => canonicalText(v, full));
    if (full) items.sort();
    return '[' + items.join(',') + ']';
  }
  return '{' + Object.keys(x).sort().map((k) => JSON.stringify(k) + ':' + canonicalText(x[k], full)).join(',') + '}';
}

function show(value) {
  const s = stringifyJson(value);
  return s.length > 120 ? s.slice(0, 117) + '…' : s;
}

// In full mode the items of an array are paired up whatever their position, and [2→5] means
// "item 2 in the first file, item 5 in the second".
function* findDifferences(o1, o2, full, path = '') {
  if (Array.isArray(o1) && Array.isArray(o2)) {
    if (full) {
      const { pairs, onlyA, onlyB } = matchItems(o1, o2, (v) => canonicalText(v, true));
      for (const [i, j] of pairs) yield* findDifferences(o1[i], o2[j], full, `${path}[${i === j ? i : `${i}→${j}`}]`);
      for (const i of onlyA) yield `Item '${path}[${i}]' only in first: ${show(o1[i])}`;
      for (const j of onlyB) yield `Item '${path}[${j}]' only in second: ${show(o2[j])}`;
      return;
    }
    const n = Math.min(o1.length, o2.length);
    for (let i = 0; i < n; i++) yield* findDifferences(o1[i], o2[i], full, `${path}[${i}]`);
    for (let i = n; i < o1.length; i++) yield `Item '${path}[${i}]' only in first: ${show(o1[i])}`;
    for (let i = n; i < o2.length; i++) yield `Item '${path}[${i}]' only in second: ${show(o2[i])}`;
    return;
  }

  const isObj = (v) => isContainer(v) && !Array.isArray(v);
  if (isObj(o1) && isObj(o2)) {
    const keys = new Set([...Object.keys(o1), ...Object.keys(o2)]);
    for (const k of [...keys].sort()) {
      const p = path ? `${path}.${k}` : k;
      if (!Object.hasOwn(o1, k)) yield `Key '${p}' only in second file.`;
      else if (!Object.hasOwn(o2, k)) yield `Key '${p}' only in first file.`;
      else yield* findDifferences(o1[k], o2[k], full, p);
    }
    return;
  }

  // At least one is a plain value
  if (isContainer(o1) || isContainer(o2) || canonicalText(o1) !== canonicalText(o2)) {
    yield `Diff at '${path}': ${show(o1)} != ${show(o2)}`;
  }
}

// Shortest edit script between two lists of ints (Myers' algorithm): a list of
// [op, index] with op '-' (index in a) or '+' (index in b), or null past maxEdits edits.
function shortestEdits(a, b, maxEdits) {
  const n = a.length, m = b.length;
  const limit = Math.min(n + m, maxEdits);
  const trace = [];
  let prev = new Int32Array(3); // furthest x per diagonal k, stored at k + d + 1
  for (let d = 0; d <= limit; d++) {
    const cur = new Int32Array(2 * d + 5);
    for (let k = -d; k <= d; k += 2) {
      const at = k + d; // index of diagonal k - 1 in the previous step; k + 1 is at + 2
      let x = d === 0 ? 0 : (k === -d || (k !== d && prev[at - 1] < prev[at + 1])) ? prev[at + 1] : prev[at - 1] + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      cur[k + d + 1] = x;
      if (x >= n && x - k >= m) {
        trace.push(cur);
        return walkBack(trace, n, m);
      }
    }
    trace.push(cur);
    prev = cur;
  }
  return null;
}

function walkBack(trace, n, m) {
  const edits = [];
  let x = n, y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1];
    const k = x - y;
    const at = k + d;
    const down = k === -d || (k !== d && prev[at - 1] < prev[at + 1]);
    x = down ? prev[at + 1] : prev[at - 1];
    y = x - (down ? k + 1 : k - 1);
    edits.push(down ? ['+', y] : ['-', x]);
  }
  return edits.reverse();
}

// Line diff: "- line" only in the first text, "+ line" only in the second.
function* lineDiff(aText, bText) {
  let a = (aText || '').split(/\r?\n/);
  let b = (bText || '').split(/\r?\n/);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  a = a.slice(start, endA);
  b = b.slice(start, endB);

  const ids = new Map(); // compare lines as ints
  const toIds = (lines) => Int32Array.from(lines, (l) => { if (!ids.has(l)) ids.set(l, ids.size); return ids.get(l); });
  const edits = shortestEdits(toIds(a), toIds(b), MAX_EDITS);
  if (edits) {
    for (const [op, i] of edits) yield `${op} ${(op === '-' ? a : b)[i]}`;
    return;
  }
  // Too different for an exact diff: compare the lines by position.
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    if (i < a.length) yield `- ${a[i]}`;
    if (i < b.length) yield `+ ${b[i]}`;
  }
}

function parse(text, label) {
  try { return parseJson(text); } catch (e) { throw new Error(`${label} is not valid JSON: ${e.message}`); }
}

// job: { type: 'pair' | 'batch', mode: 'full' | 'ordered' | 'exact', a, b, files, lineLimit }
export async function runJob(job, onProgress, signal) {
  const full = job.mode === 'full';
  const limit = job.lineLimit ?? 2000;

  if (job.type === 'batch') {
    if (job.mode === 'exact') return identicalBatch(job, onProgress, signal).then((r) => ({ ...r, compareMode: 'exact' }));
    const res = await groupDistinct(job.files, async (file, label) => {
      let parsed;
      try { parsed = parseJson(await file.text()); }
      catch (_) {
        const raw = await bytesFingerprint(file);
        return { fingerprint: 'raw:' + raw.fingerprint, note: 'not valid JSON — compared byte-for-byte' };
      }
      onProgress?.(`${label} — normalizing`, null);
      return { fingerprint: await fingerprintText(canonicalText(parsed, full)) };
    }, { onProgress, signal, yieldBetween: !!signal });
    return { ...res, compareMode: job.mode };
  }

  if (job.mode === 'exact') {
    onProgress?.('Reading files', null);
    const [ba, bb] = await Promise.all([readBytes(job.a), readBytes(job.b)]);
    onProgress?.('Comparing', null);
    const bytes = await compareBytes(ba, bb);
    const dec = new TextDecoder();
    const diff = bytes.identical ? { lines: [], count: 0 } : capLines(lineDiff(dec.decode(ba), dec.decode(bb)), limit);
    return { ...bytes, mode: 'exact', diff };
  }

  onProgress?.('Reading A', null);
  const textA = await readText(job.a);
  onProgress?.('Reading B', null);
  const textB = await readText(job.b);
  onProgress?.('Parsing A', null);
  const j1 = parse(textA, 'File A');
  onProgress?.('Parsing B', null);
  const j2 = parse(textB, 'File B');
  onProgress?.('Comparing', null);
  const diff = canonicalText(j1, full) === canonicalText(j2, full)
    ? { lines: [], count: 0 } : capLines(findDifferences(j1, j2, full), limit);
  return { mode: 'structure', diff };
}

export default { runJob };
