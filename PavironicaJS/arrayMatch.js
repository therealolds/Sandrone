// Pairs up the items of two JSON arrays when their order doesn't matter (used by the JSON
// Comparator's "full" mode), so that one extra item doesn't shift all the others:
//   1. identical items;
//   2. objects with the same id, if the arrays have an id-like key;
//   3. otherwise the most similar objects / arrays, if at least half of their values are equal.

import { isContainer } from './jsonText.js';

// id, _id, code, user_id, userId… but not words like "paid".
const isIdKey = (k) => /^_?(id|uuid|guid|key|code|codice)$|[_-](id|uuid|guid)$/i.test(k) || /[a-z\d](Id|ID|Uuid|UUID|Guid|GUID)$/.test(k);
const MIN_SIMILARITY = 0.5;

// Limits that keep the similarity search fast on large arrays: how many item pairs to look at in
// total, and how many of the best ones to score exactly for each item.
const MAX_CANDIDATES = 2_000_000;
const SCORED_PER_ITEM = 5;

const isObject = (v) => isContainer(v) && !Array.isArray(v);

// The key that identifies the items: in every item, never repeated within an array, and with
// values in common between the two arrays. Returns { a, b } (each item's id) or null.
function findIds(a, b, canonical) {
  if (!a.every(isObject) || !b.every(isObject)) return null;
  let best = null;
  for (const key of Object.keys(a[0])) {
    if (!isIdKey(key)) continue;
    const idsOf = (items) => {
      const ids = [];
      for (const item of items) {
        if (!Object.hasOwn(item, key) || item[key] === null || isContainer(item[key])) return null;
        ids.push(canonical(item[key]));
      }
      return new Set(ids).size === ids.length ? ids : null;
    };
    const ia = idsOf(a), ib = ia && idsOf(b);
    if (!ib) continue;
    const inB = new Set(ib);
    const common = ia.reduce((n, id) => n + inB.has(id), 0);
    if (common > (best?.common ?? 0)) best = { a: ia, b: ib, common };
  }
  return best;
}

// All the values inside an item with their path, as a set of strings (repeated ones numbered).
function valuesOf(item, canonical) {
  const out = new Set();
  const visit = (v, path) => {
    const keys = isContainer(v) ? Object.keys(v) : [];
    if (keys.length) {
      for (const k of keys) visit(v[k], Array.isArray(v) ? `${path}[]` : `${path}.${JSON.stringify(k)}`);
      return;
    }
    const text = `${path}=${canonical(v)}`;
    let token = text;
    for (let n = 2; out.has(token); n++) token = `${text}#${n}`;
    out.add(token);
  };
  visit(item, '');
  return out;
}

// Share of equal values, from 0 to 1.
function similarity(p, q) {
  let shared = 0;
  for (const v of p) if (q.has(v)) shared++;
  return (2 * shared) / (p.size + q.size);
}

function pairSimilar(a, b, leftA, leftB, canonical) {
  const itemsA = leftA.filter((i) => isContainer(a[i])).map((i) => ({ i, values: valuesOf(a[i], canonical) }));
  const itemsB = leftB.filter((j) => isContainer(b[j])).map((j) => ({ j, values: valuesOf(b[j], canonical) }));

  const holders = new Map(); // value → positions in itemsB
  itemsB.forEach(({ values }, at) => {
    for (const v of values) { if (holders.has(v)) holders.get(v).push(at); else holders.set(v, [at]); }
  });
  // Values shared by many items (like a status) say little about which one is the right match.
  const total = itemsA.reduce((n, { values }) => n + values.size, 0);
  const common = Math.max(1, Math.min(itemsB.length, Math.floor(MAX_CANDIDATES / Math.max(1, total))));

  const candidates = [];
  for (const { i, values } of itemsA) {
    const hits = new Map();
    for (const v of values) {
      const at = holders.get(v);
      if (at && at.length <= common) for (const x of at) hits.set(x, (hits.get(x) ?? 0) + 1);
    }
    const best = [...hits].sort((p, q) => q[1] - p[1] || p[0] - q[0]).slice(0, SCORED_PER_ITEM);
    for (const [x] of best) {
      const score = similarity(values, itemsB[x].values);
      if (score >= MIN_SIMILARITY) candidates.push({ i, j: itemsB[x].j, score });
    }
  }
  candidates.sort((p, q) => q.score - p.score || Math.abs(p.i - p.j) - Math.abs(q.i - q.j) || p.i - q.i);
  const usedA = new Set(), usedB = new Set(), pairs = [];
  for (const { i, j } of candidates) {
    if (usedA.has(i) || usedB.has(j)) continue;
    usedA.add(i); usedB.add(j);
    pairs.push([i, j]);
  }
  // What's left has nothing distinctive in common: try it in the order it comes.
  const restB = itemsB.filter(({ j }) => !usedB.has(j));
  itemsA.filter(({ i }) => !usedA.has(i)).slice(0, restB.length).forEach(({ i, values }, at) => {
    if (similarity(values, restB[at].values) >= MIN_SIMILARITY) pairs.push([i, restB[at].j]);
  });
  return pairs;
}

/**
 * canonical(value) must give the same text for equal values.
 * Returns the differing items only: { pairs: [[i, j], …], onlyA: [i, …], onlyB: [j, …] }.
 */
export function matchItems(a, b, canonical) {
  const waiting = new Map(); // text → positions in b, last one first
  for (let j = b.length - 1; j >= 0; j--) {
    const c = canonical(b[j]);
    if (waiting.has(c)) waiting.get(c).push(j); else waiting.set(c, [j]);
  }
  const leftA = [];
  for (let i = 0; i < a.length; i++) {
    if (waiting.get(canonical(a[i]))?.pop() === undefined) leftA.push(i);
  }
  const leftB = [...waiting.values()].flat().sort((p, q) => p - q);
  if (!leftA.length || !leftB.length) return { pairs: [], onlyA: leftA, onlyB: leftB };

  let pairs;
  const ids = findIds(a, b, canonical);
  if (ids) {
    const byId = new Map(leftB.map((j) => [ids.b[j], j]));
    pairs = leftA.filter((i) => byId.has(ids.a[i])).map((i) => [i, byId.get(ids.a[i])]);
  } else if (leftA.length === 1 && leftB.length === 1) {
    pairs = [[leftA[0], leftB[0]]]; // nothing else it could be
  } else {
    pairs = pairSimilar(a, b, leftA, leftB, canonical);
  }
  const usedA = new Set(pairs.map((p) => p[0])), usedB = new Set(pairs.map((p) => p[1]));
  return {
    pairs: pairs.sort((p, q) => p[0] - q[0]),
    onlyA: leftA.filter((i) => !usedA.has(i)),
    onlyB: leftB.filter((j) => !usedB.has(j)),
  };
}
