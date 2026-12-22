// XML Comparator (ES module)
// Modes:
//  - structure: compares the parsed documents. orderSensitive=false sorts children by their
//    full canonical content, so reordered siblings (even with the same tag) are equal.
//    Attribute order never matters; whitespace around text is trimmed.
//  - identical: byte-for-byte check (see compareCommon.js).
// Batch: keeps only the distinct files, "same" meaning the same as in the selected mode.
// Parsing uses DOMParser, which only exists on the page (not in workers): structure jobs run
// on the page; identical jobs are DOM-free and can run in compare.worker.js.

import { readText, groupDistinct, identicalBatch, compareSources, bytesFingerprint, fingerprintText, capLines } from './compareCommon.js';

const TEXT_NODE = 3, CDATA_NODE = 4, ELEMENT_NODE = 1;
const tick = () => new Promise((r) => setTimeout(r, 0)); // let the page repaint between steps

function parseXml(text, label = 'XML') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'application/xml');
  const err = doc.querySelector('parsererror');
  if (err) {
    const msg = err.textContent || 'Unknown parse error';
    throw new Error(`${label} parse error: ${msg.replace(/\s+/g, ' ').trim()}`);
  }
  return doc.documentElement; // root element
}

// Normalized node: a string for text, or { tag, attrib, children } for elements (attrib with
// sorted keys). Returns [node, canon]: canon is a canonical text of the node, built once per
// node, used to sort unordered children and as the document's fingerprint.
function normalize(node, orderSensitive) {
  if (node.nodeType === TEXT_NODE || node.nodeType === CDATA_NODE) {
    const t = (node.nodeValue || '').trim();
    return t ? [t, 't' + JSON.stringify(t)] : null;
  }
  if (node.nodeType !== ELEMENT_NODE) return null; // comments, processing instructions
  const attrib = Object.create(null);
  const names = Array.from(node.attributes, (a) => a.name).sort();
  for (const name of names) attrib[name] = node.getAttribute(name);
  const children = [];
  for (const ch of node.childNodes) {
    const n = normalize(ch, orderSensitive);
    if (n) children.push(n);
  }
  if (!orderSensitive) children.sort((p, q) => (p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0));
  const canon = 'e' + JSON.stringify(node.tagName) + JSON.stringify(names.map((k) => [k, attrib[k]]))
    + '[' + children.map((c) => c[1]).join(',') + ']';
  return [{ tag: node.tagName, attrib, children: children.map((c) => c[0]) }, canon];
}

function* diff(n1, n2, path = '') {
  // Text nodes (strings)
  const isText1 = typeof n1 === 'string';
  const isText2 = typeof n2 === 'string';
  if (isText1 || isText2) {
    if (n1 !== n2) yield `Text diff at ${path || '/'}: '${n1}' != '${n2}'`;
    return;
  }

  // Element nodes
  if (n1.tag !== n2.tag) yield `Tag diff at ${path || '/'}: ${n1.tag} != ${n2.tag}`;

  const a1 = JSON.stringify(n1.attrib || {});
  const a2 = JSON.stringify(n2.attrib || {});
  if (a1 !== a2) yield `Attrib diff at ${path || '/'}: ${a1} != ${a2}`;

  const c1 = n1.children || [];
  const c2 = n2.children || [];
  const min = Math.min(c1.length, c2.length);
  for (let i = 0; i < min; i++) {
    const child = c1[i];
    const tag = typeof child === 'string' ? '#text' : child.tag;
    yield* diff(c1[i], c2[i], `${path}/${tag}`);
  }
  if (c1.length > c2.length) {
    for (let i = c2.length; i < c1.length; i++) {
      const tag = typeof c1[i] === 'string' ? '#text' : c1[i].tag;
      yield `Extra element ${path || '/'}${path ? '/' : ''}${tag} in first.`;
    }
  } else if (c2.length > c1.length) {
    for (let i = c1.length; i < c2.length; i++) {
      const tag = typeof c2[i] === 'string' ? '#text' : c2[i].tag;
      yield `Extra element ${path || '/'}${path ? '/' : ''}${tag} in second.`;
    }
  }
}

// job: { type: 'pair' | 'batch', mode: 'structure' | 'identical', orderSensitive, a, b, files, lineLimit }
export async function runJob(job, onProgress, signal) {
  const orderSensitive = !!job.orderSensitive;

  if (job.type === 'batch') {
    if (job.mode === 'identical') return identicalBatch(job, onProgress, signal);
    const res = await groupDistinct(job.files, async (file) => {
      let root;
      try { root = parseXml(await file.text()); }
      catch (_) {
        const raw = await bytesFingerprint(file);
        return { fingerprint: 'raw:' + raw.fingerprint, note: 'not valid XML — compared byte-for-byte' };
      }
      return { fingerprint: await fingerprintText(normalize(root, orderSensitive)[1]) };
    }, { onProgress, signal, yieldBetween: true });
    return { ...res, compareMode: orderSensitive ? 'ordered' : 'unordered' };
  }

  if (job.mode === 'identical') return compareSources(job.a, job.b, onProgress);

  onProgress?.('Reading files', null);
  const [textA, textB] = await Promise.all([readText(job.a), readText(job.b)]);
  onProgress?.('Parsing A', null); await tick();
  const root1 = parseXml(textA, 'XML A');
  onProgress?.('Parsing B', null); await tick();
  const root2 = parseXml(textB, 'XML B');
  onProgress?.('Comparing', null); await tick();
  const [n1, k1] = normalize(root1, orderSensitive);
  const [n2, k2] = normalize(root2, orderSensitive);
  const result = k1 === k2 ? { lines: [], count: 0 } : capLines(diff(n1, n2, `/${root1.tagName}`), job.lineLimit ?? 2000);
  return { mode: 'structure', diff: result };
}

export default { runJob };
