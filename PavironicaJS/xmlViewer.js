// XML Viewer helpers (ES module)
// - parseXmlText: parse with a readable error
// - formatXml: pretty-print XML
// - renderXmlTree: render interactive collapsible XML tree
//   (lines carry data-path like catalog/book[2]/@id; Alt+click a toggle
//    expands/collapses the whole subtree)
// - renderXmlTable / setTableViewOpen / toggleTablePath: grouped table view

// Parses XML text: { ok: true, root } or { ok: false, message }.
export function parseXmlText(text) {
  const src = String(text ?? '');
  if (!src.trim()) return { ok: false, message: 'Empty document.' };
  // The parser rejects blanks before <?xml …?>: move them after it, so that the line numbers in
  // its error messages still match the editor.
  const doc = new DOMParser().parseFromString(src.replace(/^(\s+)(<\?xml\s[\s\S]*?\?>)/, '$2$1'), 'application/xml');
  const err = doc.querySelector('parsererror');
  if (err) return { ok: false, message: (err.textContent || 'Invalid XML').replace(/\s+/g, ' ').trim() };
  return { ok: true, root: doc.documentElement };
}

// -------- Formatting --------
// Works on the source text, not on the parsed DOM: comments, CDATA, entities, the declaration
// and the DOCTYPE are kept exactly as written.

const XML_TOKENS = new RegExp([
  '<!--[\\s\\S]*?-->',
  '<!\\[CDATA\\[[\\s\\S]*?\\]\\]>',
  '<\\?[\\s\\S]*?\\?>',
  // DOCTYPE, with its optional [internal subset] (where "]" can also be in comments and strings)
  '<!DOCTYPE(?:"[^"]*"|\'[^\']*\'|\\[(?:<!--[\\s\\S]*?-->|<\\?[\\s\\S]*?\\?>|"[^"]*"|\'[^\']*\'|<(?!!--|\\?)|[^\\]"\'<])*\\]|[^>\\["\'])*>',
  '<(?:"[^"]*"|\'[^\']*\'|[^"\'>])*>', // start, end and empty-element tags
  '[^<]+',
].join('|'), 'g');

// Tree of { kind: 'element' | 'text' | 'cdata' | 'other', start, end } spans over well-formed
// XML; elements also have tag (without the closing "/>" or ">") and children.
function buildSpans(src) {
  const top = { children: [] };
  const stack = [top];
  for (const m of src.matchAll(XML_TOKENS)) {
    const token = m[0];
    const span = { kind: 'other', start: m.index, end: m.index + token.length };
    const parent = stack[stack.length - 1];
    if (token[0] !== '<') span.kind = 'text';
    else if (token.startsWith('<![CDATA[')) span.kind = 'cdata';
    else if (token[1] === '/') {
      parent.end = span.end;
      stack.pop();
      continue;
    } else if (token[1] !== '!' && token[1] !== '?') {
      const empty = token.endsWith('/>');
      Object.assign(span, { kind: 'element', tag: cleanTag(token.slice(1, empty ? -2 : -1)), children: [] });
      if (!empty) stack.push(span);
    }
    parent.children.push(span);
  }
  // Can't happen on well-formed XML. If it does, stop rather than drop part of the document.
  if (stack.length !== 1 || top.children.some((c) => c.kind === 'text' && src.slice(c.start, c.end).trim())) {
    throw new Error('This XML can\'t be formatted without changing it.');
  }
  return top.children;
}

// One space between attributes; values, quotes and order don't change.
function cleanTag(inner) {
  const name = inner.match(/^[^\s]+/)[0];
  const attrs = Array.from(inner.slice(name.length).matchAll(/([^\s=]+)\s*=\s*("[^"]*"|'[^']*')/g), (a) => `${a[1]}=${a[2]}`);
  return [name, ...attrs].join(' ');
}

function formatSpan(src, span, indent, depth) {
  const pad = ' '.repeat(indent * depth);
  const raw = src.slice(span.start, span.end);
  if (span.kind !== 'element') return pad + raw.trim();
  const { tag, children } = span;
  const preserve = /\sxml:space=["']preserve["']/.test(tag);
  const isBlank = (c) => c.kind === 'text' && !src.slice(c.start, c.end).trim();
  const content = children.filter((c) => !isBlank(c));

  if (!content.length) {
    const blank = children.map((c) => src.slice(c.start, c.end)).join('');
    const keep = blank && (preserve || !/[\r\n]/.test(blank)); // <sep> </sep>: the space is the value
    return pad + (keep ? `<${tag}>${blank}</${tag.split(' ')[0]}>` : `<${tag}/>`);
  }
  // Next to text every blank counts: leave the whole content as it is.
  if (preserve || content.some((c) => c.kind === 'text' || c.kind === 'cdata')) {
    const inner = src.slice(children[0].start, children[children.length - 1].end);
    return `${pad}<${tag}>${inner}</${tag.split(' ')[0]}>`;
  }
  const nl = indent > 0 ? '\n' : '';
  const body = content.map((c) => formatSpan(src, c, indent, depth + 1)).join(nl);
  return `${pad}<${tag}>${nl}${body}${nl}${pad}</${tag.split(' ')[0]}>`;
}

export function formatXml(text, indent = 2) {
  const n = Number.isFinite(indent) ? Math.max(0, Math.min(10, Math.floor(indent))) : 2;
  const src = String(text ?? '').trim();
  if (!src) return '';
  const parsed = parseXmlText(text);
  if (!parsed.ok) throw new Error(`XML parse error: ${parsed.message}`);
  const parts = buildSpans(src)
    .filter((c) => c.kind !== 'text')
    .map((c) => formatSpan(src, c, n, 0));
  return n > 0 ? parts.join('\n') + '\n' : parts.join('');
}

// -------- Interactive tree --------

const isTextNode = (n) => n.nodeType === Node.TEXT_NODE || n.nodeType === Node.CDATA_SECTION_NODE;

function setNodeCollapsed(node, collapsed) {
  node.classList.toggle('collapsed', collapsed);
  const t = node.querySelector(':scope > .line .toggle');
  const s = node.querySelector(':scope > .line .summary');
  if (t) t.textContent = collapsed ? '+' : '-';
  if (s) s.style.display = collapsed ? '' : 'none';
}

function createTextLine(value, path) {
  const line = document.createElement('div');
  line.className = 'line';
  line.dataset.path = path;
  const v = document.createElement('span');
  v.className = 'string';
  v.textContent = JSON.stringify(value);
  line.appendChild(v);
  return line;
}

function createElemNode(elem, path) {
  const node = document.createElement('div');
  node.className = 'node';

  const line = document.createElement('div');
  line.className = 'line';
  line.dataset.path = path;
  const toggle = document.createElement('span');
  toggle.className = 'toggle';
  toggle.textContent = '-';
  toggle.title = 'Collapse/Expand (Alt+click: whole subtree)';
  line.appendChild(toggle);

  const name = document.createElement('span');
  name.className = 'key';
  name.textContent = `<${elem.tagName}>`;
  line.appendChild(name);

  const summary = document.createElement('span');
  summary.className = 'summary';
  summary.style.display = 'none';
  const attrCount = elem.attributes ? elem.attributes.length : 0;
  const childCount = Array.from(elem.childNodes).filter(n => n.nodeType === Node.ELEMENT_NODE).length;
  summary.textContent = `(${attrCount} attr${attrCount === 1 ? '' : 's'}, ${childCount} child${childCount === 1 ? '' : 'ren'})`;
  line.appendChild(summary);

  node.appendChild(line);

  const children = document.createElement('div');
  children.className = 'children';

  // attributes
  if (elem.attributes && elem.attributes.length) {
    Array.from(elem.attributes).forEach(a => {
      const l = document.createElement('div');
      l.className = 'line';
      l.dataset.path = `${path}/@${a.name}`;
      const k = document.createElement('span');
      k.className = 'key';
      k.textContent = '@' + a.name;
      l.appendChild(k);
      const colon = document.createElement('span');
      colon.className = 'punct';
      colon.textContent = ': ';
      l.appendChild(colon);
      const v = document.createElement('span');
      v.className = 'string';
      v.textContent = JSON.stringify(a.value);
      l.appendChild(v);
      children.appendChild(l);
    });
  }

  // child nodes; repeated sibling tags get a 1-based [n] disambiguator
  const tagTotals = new Map();
  for (const ch of elem.childNodes) {
    if (ch.nodeType === Node.ELEMENT_NODE) tagTotals.set(ch.tagName, (tagTotals.get(ch.tagName) || 0) + 1);
  }
  const tagSeen = new Map();
  for (const ch of elem.childNodes) {
    if (isTextNode(ch)) {
      const t = (ch.nodeValue || '').trim();
      if (!t) continue;
      children.appendChild(createTextLine(t, path));
    } else if (ch.nodeType === Node.ELEMENT_NODE) {
      const tag = ch.tagName;
      const idx = (tagSeen.get(tag) || 0) + 1;
      tagSeen.set(tag, idx);
      const seg = (tagTotals.get(tag) || 0) > 1 ? `${tag}[${idx}]` : tag;
      children.appendChild(createElemNode(ch, `${path}/${seg}`));
    }
  }

  node.appendChild(children);

  toggle.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const collapsed = node.classList.contains('collapsed');
    if (e.altKey) {
      setNodeCollapsed(node, !collapsed);
      node.querySelectorAll('.node').forEach(n => setNodeCollapsed(n, !collapsed));
      return;
    }
    setNodeCollapsed(node, !collapsed);
  });

  return node;
}

export function renderXmlTree(container, rootElem) {
  if (!container) return;
  container.innerHTML = '';
  if (!rootElem) return;
  container.appendChild(createElemNode(rootElem, rootElem.tagName));
}

export function expandAll(container) {
  if (!container) return;
  container.querySelectorAll('.node.collapsed').forEach(n => setNodeCollapsed(n, false));
}

export function collapseAll(container) {
  if (!container) return;
  container.querySelectorAll('.node').forEach(n => setNodeCollapsed(n, true));
}

// -------- Table view --------

// Direct text of an element (CDATA included), without its descendants' text.
export function collectText(node) {
  return Array.from(node.childNodes || [])
    .filter(isTextNode)
    .map((n) => n.nodeValue || '')
    .join('')
    .trim();
}

function buildPathId(parts) {
  return parts.map((p) => String(p).trim().toLowerCase()).filter(Boolean).join('/');
}

function normalizePathParts(value) {
  const parts = Array.isArray(value)
    ? value.map((p) => String(p))
    : String(value || '').split(/[>/]+/);
  return parts
    .map((p) => p.trim().toLowerCase().replace(/\[\d+\]$/, '')) // tolerate tree paths like book[2]
    .filter((p) => p.length > 0 && !p.startsWith('@') && !p.startsWith('#'));
}

function ensureAncestorDetailsOpen(node) {
  let parent = node ? node.parentElement : null;
  while (parent) {
    if (parent.tagName === 'DETAILS') parent.open = true;
    parent = parent.parentElement;
  }
}

function getChildElements(node) {
  return Array.from(node.childNodes || []).filter((n) => n.nodeType === Node.ELEMENT_NODE);
}

function formatAttrList(elem) {
  const attrs = Array.from(elem.attributes || []);
  if (!attrs.length) return '';
  return attrs
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => `@${a.name}=${a.value}`)
    .join('\n');
}

function groupChildrenByTag(elem) {
  const groups = new Map();
  getChildElements(elem).forEach((child) => {
    const tag = child.tagName;
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag).push(child);
  });
  return Array.from(groups.entries());
}

function buildChildGroups(elem, path = []) {
  const grouped = groupChildrenByTag(elem);
  if (!grouped.length) return null;

  const wrap = document.createElement('div');
  wrap.className = 'table-children';

  grouped.forEach(([tag, nodes]) => {
    const section = document.createElement('details');
    section.className = 'table-group';
    section.open = false;
    const groupPath = [...path, tag];
    section.dataset.path = buildPathId(groupPath);

    const heading = document.createElement('summary');
    heading.className = 'table-group-title';
    heading.textContent = `<${tag}> (${nodes.length})`;
    section.appendChild(heading);

    const table = document.createElement('table');
    table.className = 'table-grid table-child-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    ['#', 'Attributes', 'Text', 'Children'].forEach((label) => {
      const th = document.createElement('th');
      th.textContent = label;
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    nodes.forEach((node, idx) => {
      const row = document.createElement('tr');

      const indexCell = document.createElement('td');
      indexCell.className = 'table-index';
      indexCell.textContent = String(idx + 1);
      row.appendChild(indexCell);

      const attrCell = document.createElement('td');
      attrCell.className = 'table-val';
      attrCell.textContent = formatAttrList(node) || '-';
      row.appendChild(attrCell);

      const textCell = document.createElement('td');
      textCell.className = 'table-val';
      textCell.textContent = collectText(node) || '-';
      row.appendChild(textCell);

      const nestedCell = document.createElement('td');
      nestedCell.className = 'table-nested';
      const nestedGroups = buildChildGroups(node, groupPath);
      if (nestedGroups) {
        nestedCell.appendChild(nestedGroups);
      } else {
        nestedCell.textContent = '-';
      }
      row.appendChild(nestedCell);

      tbody.appendChild(row);
    });

    table.appendChild(tbody);
    section.appendChild(table);
    wrap.appendChild(section);
  });

  return wrap;
}

function buildTableNode(elem, path = null) {
  const currentPath = path && path.length ? path : [elem.tagName];
  const details = document.createElement('details');
  details.className = 'table-node';
  details.open = false;
  details.dataset.path = buildPathId(currentPath);

  const summary = document.createElement('summary');
  summary.className = 'table-summary';

  const tag = document.createElement('span');
  tag.className = 'table-tag';
  tag.textContent = elem.tagName;
  summary.appendChild(tag);

  const attrs = Array.from(elem.attributes || []).sort((a, b) => a.name.localeCompare(b.name));
  attrs.forEach((a) => {
    const badge = document.createElement('span');
    badge.className = 'table-attr';
    badge.textContent = `@${a.name}=${a.value}`;
    summary.appendChild(badge);
  });

  details.appendChild(summary);

  const body = document.createElement('div');
  body.className = 'table-body';

  if (attrs.length) {
    const attrTable = document.createElement('table');
    attrTable.className = 'table-grid';
    attrs.forEach((a) => {
      const row = document.createElement('tr');
      const key = document.createElement('td');
      key.className = 'table-key';
      key.textContent = `@${a.name}`;
      const val = document.createElement('td');
      val.className = 'table-val';
      val.textContent = a.value;
      row.appendChild(key);
      row.appendChild(val);
      attrTable.appendChild(row);
    });
    body.appendChild(attrTable);
  }

  const text = collectText(elem);
  if (text) {
    const textRow = document.createElement('div');
    textRow.className = 'table-text';
    textRow.textContent = text;
    body.appendChild(textRow);
  }

  const childGroups = buildChildGroups(elem, currentPath);
  if (childGroups) body.appendChild(childGroups);

  details.appendChild(body);
  return details;
}

export function renderXmlTable(target, rootElem) {
  if (!target) return;
  target.innerHTML = '';
  if (!rootElem) {
    target.textContent = 'No XML to render.';
    return;
  }
  target.appendChild(buildTableNode(rootElem, [rootElem.tagName]));
}

export function setTableViewOpen(target, open) {
  if (!target) return;
  target.querySelectorAll('details.table-node, details.table-group').forEach((d) => { d.open = open; });
}

function findTablesByPath(target, pathInput) {
  if (!target) return [];
  const parts = normalizePathParts(pathInput);
  if (!parts.length) return [];
  const desired = buildPathId(parts);
  return Array.from(target.querySelectorAll('details.table-node, details.table-group'))
    .filter((node) => (node.dataset.path || '') === desired);
}

export function toggleTablePath(target, pathInput, open) {
  const nodes = findTablesByPath(target, pathInput);
  nodes.forEach((node) => {
    if (open) ensureAncestorDetailsOpen(node);
    node.open = open;
  });
  return nodes;
}

export default { parseXmlText, formatXml, renderXmlTree, expandAll, collapseAll, renderXmlTable, setTableViewOpen, toggleTablePath };
