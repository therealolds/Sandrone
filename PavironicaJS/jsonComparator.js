// JSON Comparator (ES module)
// Modes:
//  - exact: byte-for-byte check (see compareCommon.js) plus simple +/- line diffs
//  - full: structural compare; sorts object keys and arrays (order-insensitive arrays)
//  - ordered: structural compare; sorts object keys but preserves array order
// Batch: keeps only the distinct files, "same" meaning the same as in the selected mode.

import { readText, readBytes, compareBytes, groupDistinct, identicalBatch, bytesFingerprint, fingerprintText, capLines } from './compareCommon.js';

// Normalize bottom-up. Returns [value, canon]: value has sorted keys (and, in full mode, sorted
// array items); canon is its canonical JSON text, built once per node and used both to sort
// array items and as the document's fingerprint.
function normalize(x, full) {
  if (x === null || typeof x !== 'object') return [x, JSON.stringify(x)];
  if (Array.isArray(x)) {
    const items = x.map((v) => normalize(v, full));
    if (full) items.sort((p, q) => (p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0));
    return [items.map((i) => i[0]), '[' + items.map((i) => i[1]).join(',') + ']'];
  }
  const out = Object.create(null); // keys like "__proto__" stay plain keys
  const parts = [];
  for (const k of Object.keys(x).sort()) {
    const [v, c] = normalize(x[k], full);
    out[k] = v;
    parts.push(JSON.stringify(k) + ':' + c);
  }
  return [out, '{' + parts.join(',') + '}'];
}

function* findDifferences(o1, o2, path = '') {
  const here = (p) => (p ? p : '');
  if (Array.isArray(o1) && Array.isArray(o2)) {
    const n = Math.min(o1.length, o2.length);
    for (let i = 0; i < n; i++) {
      yield* findDifferences(o1[i], o2[i], `${path}[${i}]`);
    }
    if (o1.length > o2.length) {
      for (let i = o2.length; i < o1.length; i++) {
        yield `Item '${here(path)}[${i}]' only in first.`;
      }
    } else if (o2.length > o1.length) {
      for (let i = o1.length; i < o2.length; i++) {
        yield `Item '${here(path)}[${i}]' only in second.`;
      }
    }
    return;
  }

  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  if (isObj(o1) && isObj(o2)) {
    const keys = new Set([...Object.keys(o1), ...Object.keys(o2)]);
    for (const k of [...keys].sort()) {
      const p = path ? `${path}.${k}` : k;
      if (!(k in o1)) {
        yield `Key '${p}' only in second file.`;
      } else if (!(k in o2)) {
        yield `Key '${p}' only in first file.`;
      } else {
        yield* findDifferences(o1[k], o2[k], p);
      }
    }
    return;
  }

  // Primitive compare
  if (o1 !== o2) {
    const show = (v) => {
      if (v === null || typeof v !== 'object') return typeof v === 'string' ? JSON.stringify(v) : String(v);
      const s = JSON.stringify(v); // objects / arrays (normalized objects have no prototype, so no String())
      return s.length > 120 ? s.slice(0, 117) + '…' : s;
    };
    yield `Diff at '${here(path)}': ${show(o1)} != ${show(o2)}`;
  }
}

function* lineDiff(aText, bText) {
  const a = (aText || '').split(/\r?\n/);
  const b = (bText || '').split(/\r?\n/);
  const max = Math.max(a.length, b.length);
  for (let i = 0; i < max; i++) {
    const la = a[i];
    const lb = b[i];
    if (la === undefined) yield `+ ${lb}`;
    else if (lb === undefined) yield `- ${la}`;
    else if (la !== lb) { yield `- ${la}`; yield `+ ${lb}`; }
  }
}

function parse(text, label) {
  try { return JSON.parse(text); } catch (e) { throw new Error(`${label} is not valid JSON: ${e.message}`); }
}

// job: { type: 'pair' | 'batch', mode: 'full' | 'ordered' | 'exact', a, b, files, lineLimit }
export async function runJob(job, onProgress, signal) {
  const full = job.mode === 'full';
  const limit = job.lineLimit ?? 2000;

  if (job.type === 'batch') {
    if (job.mode === 'exact') return identicalBatch(job, onProgress, signal).then((r) => ({ ...r, compareMode: 'exact' }));
    const res = await groupDistinct(job.files, async (file, label) => {
      let parsed;
      try { parsed = JSON.parse(await file.text()); }
      catch (_) {
        const raw = await bytesFingerprint(file);
        return { fingerprint: 'raw:' + raw.fingerprint, note: 'not valid JSON — compared byte-for-byte' };
      }
      onProgress?.(`${label} — normalizing`, null);
      return { fingerprint: await fingerprintText(normalize(parsed, full)[1]) };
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
  onProgress?.('Normalizing', null);
  const [s1, c1] = normalize(j1, full);
  const [s2, c2] = normalize(j2, full);
  onProgress?.('Comparing', null);
  const diff = c1 === c2 ? { lines: [], count: 0 } : capLines(findDifferences(s1, s2), limit);
  return { mode: 'structure', diff };
}

export default { runJob };
