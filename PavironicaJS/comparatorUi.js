// Shared page logic for the comparators (CSV / JSON / XML): file inputs with preview, two-file
// vs batch scope, background worker with progress / cancel, identical-file results, batch table,
// zip download. Each page provides the same element ids and a small config (see setupComparator).

import { runJob } from './compareJobs.js';
import { byName } from './compareCommon.js';

const PREVIEW_BYTES = 64 * 1024;
const PREVIEW_LINES = 50;

const $ = (id) => document.getElementById(id);

export function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

export function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 ** 3) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GB';
}

const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;

// ---- One input side: pasted text, or a file kept as a File (never loaded into the textarea) ----
function makeSide(k) {
  const side = {
    file: null,
    col: $('col-' + k), input: $('file-' + k), text: $('text-' + k),
    panel: $('panel-' + k), info: $('info-' + k), preview: $('preview-' + k), remove: $('remove-' + k),
    source: () => (side.file ? { file: side.file } : { text: side.text.value }),
  };

  async function setFile(file) {
    side.file = file;
    side.info.textContent = `📄 ${file.name} — ${formatSize(file.size)}`;
    side.text.classList.add('hidden');
    side.panel.classList.remove('hidden');
    side.preview.textContent = 'Loading preview…';
    try {
      // Only the beginning of the file is read for the preview.
      const head = await file.slice(0, PREVIEW_BYTES).text();
      let lines = head.split(/\r\n|\n|\r/);
      const truncated = file.size > PREVIEW_BYTES;
      if (truncated) lines.pop(); // last line may be cut mid-way
      const more = truncated || lines.length > PREVIEW_LINES;
      lines = lines.slice(0, PREVIEW_LINES);
      if (side.file !== file) return;
      side.preview.textContent = lines.join('\n') + (more ? `\n… (preview: first ${lines.length} lines)` : '');
    } catch (err) {
      if (side.file === file) side.preview.textContent = 'Preview not available: ' + (err?.message || err);
    }
  }

  side.clear = () => {
    side.file = null;
    side.input.value = '';
    side.panel.classList.add('hidden');
    side.text.classList.remove('hidden');
    side.preview.textContent = '';
  };

  side.input.addEventListener('change', () => { const f = side.input.files?.[0]; if (f) setFile(f); });
  side.remove.addEventListener('click', side.clear);
  side.col.addEventListener('dragover', (ev) => { ev.preventDefault(); side.col.classList.add('drag-over'); });
  side.col.addEventListener('dragleave', () => side.col.classList.remove('drag-over'));
  side.col.addEventListener('drop', (ev) => {
    ev.preventDefault();
    side.col.classList.remove('drag-over');
    const f = ev.dataTransfer?.files?.[0];
    if (f) setFile(f);
  });
  return side;
}

// ---- Batch file list ----
function makeBatchInput() {
  let files = [];
  const fileId = (f) => `${f.name}|${f.size}|${f.lastModified}`;

  function render() {
    const n = files.length;
    const total = files.reduce((s, f) => s + f.size, 0);
    $('batch-info').textContent = n ? `${plural(n, 'file')} — ${formatSize(total)}` : 'No files selected.';
    $('batch-clear').classList.toggle('hidden', !n);
    $('batch-list').classList.toggle('hidden', !n);
    $('batch-list').textContent = files.slice().sort(byName).map((f) => `${f.name}  (${formatSize(f.size)})`).join('\n');
  }

  function add(list) {
    const seen = new Set(files.map(fileId));
    for (const f of list) if (!seen.has(fileId(f))) { files.push(f); seen.add(fileId(f)); }
    render();
  }

  $('batch-files').addEventListener('change', (ev) => { add(ev.target.files); ev.target.value = ''; });
  $('batch-clear').addEventListener('click', () => { files = []; render(); });
  const drop = $('batch-drop');
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('drag-over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag-over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('drag-over'); add(ev.dataTransfer?.files || []); });
  return { files: () => files.slice() };
}

// ---- Runner: compare.worker.js when possible, else the page itself ----
function makeRunner(canUseWorker) {
  let worker = null;
  let workerBroken = false;
  const runner = { cancel: null, cancellable: false };

  function getWorker() {
    if (workerBroken) return null;
    if (!worker) {
      try { worker = new Worker(new URL('./compare.worker.js', import.meta.url), { type: 'module' }); }
      catch (_) { workerBroken = true; return null; }
    }
    return worker;
  }

  async function runOnPage(job, onProgress) {
    const signal = { cancelled: false };
    // Batch / zip jobs pause between files, so Cancel can be handled; a two-file job can't be interrupted.
    runner.cancellable = job.type !== 'pair';
    runner.cancel = () => { signal.cancelled = true; };
    await new Promise((r) => setTimeout(r, 30)); // let the status repaint before the page blocks
    return runJob(job, onProgress, signal);
  }

  runner.run = (job, onProgress) => {
    const w = canUseWorker(job) ? getWorker() : null;
    if (!w) return runOnPage(job, onProgress);
    runner.cancellable = true;
    return new Promise((resolve, reject) => {
      let heard = false;
      const stop = () => { w.terminate(); worker = null; };
      runner.cancel = () => { stop(); reject(new Error('Cancelled')); };
      w.onmessage = (ev) => {
        heard = true;
        const m = ev.data;
        if (m.type === 'progress') onProgress(m.label, m.fraction);
        else if (m.type === 'done') resolve(m.result);
        else reject(new Error(m.message));
      };
      w.onerror = (ev) => {
        ev.preventDefault();
        stop();
        if (heard) { reject(new Error(ev.message || 'Comparison failed')); return; }
        workerBroken = true; // the worker never started: do it on the page instead
        runOnPage(job, onProgress).then(resolve, reject);
      };
      w.postMessage(job);
    });
  };
  return runner;
}

// ---- Zip (uncompressed "stored"; File objects are Blob parts, so they're not copied in memory) ----
function dosDateTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// Files from different folders can share a name: number the repeated ones (data (2).csv), or
// extracting the zip would overwrite them. Case is ignored, as Windows and macOS do.
function uniqueNames(files) {
  const used = new Set(files.map((f) => f.name.toLowerCase()));
  const seen = new Set();
  return files.map(({ name }) => {
    if (!seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); return name; }
    const dot = name.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let n = 2;
    while (used.has(`${base} (${n})${ext}`.toLowerCase())) n++;
    const unique = `${base} (${n})${ext}`;
    used.add(unique.toLowerCase());
    return unique;
  });
}

export function buildZip(files, crcs) {
  const names = uniqueNames(files);
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  files.forEach((f, i) => {
    const name = enc.encode(names[i]);
    const { time, date } = dosDateTime(new Date(f.lastModified || Date.now()));
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);       // version needed
    local.setUint16(6, 0x0800, true);   // UTF-8 names
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crcs[i], true);
    local.setUint32(18, f.size, true);
    local.setUint32(22, f.size, true);
    local.setUint16(26, name.length, true);
    parts.push(local.buffer, name, f);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(12, time, true);
    cd.setUint16(14, date, true);
    cd.setUint32(16, crcs[i], true);
    cd.setUint32(20, f.size, true);
    cd.setUint32(24, f.size, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    central.push(cd.buffer, name);
    offset += 30 + name.length + f.size;
  });
  const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
  if (offset + cdSize > 0xffffffff || files.length > 0xffff) throw new Error('Too much data for a zip file (over 4 GB).');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

/**
 * Wire up a comparator page.
 * config:
 *   tool          'csv' | 'json' | 'xml'
 *   options()     tool options for the job, including `mode`
 *   canUseWorker(job) → bool   (default: always; XML structure jobs need the page's DOMParser)
 *   renderPair(res, ui)        results of a two-file job whose res.mode isn't 'identical'
 *   describeBatch(res) → string  one-line explanation of what "same" meant
 *   batchRecords  true to show the Rows column in the batch table
 *   lineLimit     max diff lines kept for display
 */
export function setupComparator(config) {
  const btn = $('btn-compare');
  const btnCancel = $('btn-cancel');
  const status = $('status');
  const verdict = $('verdict');
  const summary = $('summary');
  const pairResult = $('pair-result');
  const identicalResult = $('identical-result');
  const batchResult = $('batch-result');
  const batchBody = $('batch-body');
  const btnZip = $('btn-zip');

  const sides = { a: makeSide('a'), b: makeSide('b') };
  const batchInput = makeBatchInput();
  const runner = makeRunner(config.canUseWorker || (() => true));
  let lastBatch = null; // { groups, files } of the last batch run

  const scope = () => document.querySelector('input[name="scope"]:checked')?.value || 'pair';

  function showSection(...names) {
    pairResult.classList.toggle('hidden', !names.includes('pair'));
    identicalResult.classList.toggle('hidden', !names.includes('identical'));
    batchResult.classList.toggle('hidden', !names.includes('batch'));
  }

  function clearResults() {
    verdict.textContent = '';
    verdict.className = 'verdict';
    summary.textContent = '';
    identicalResult.replaceChildren();
    batchBody.replaceChildren();
    lastBatch = null;
    config.clearPair?.();
    showSection(scope() === 'batch' ? 'none' : 'pair');
  }

  function setVerdict(ok, text) {
    verdict.textContent = (ok ? '✓ ' : '✗ ') + text;
    verdict.className = 'verdict ' + (ok ? 'ok' : 'warn');
  }

  function renderIdentical(res) {
    setVerdict(res.identical, res.identical ? 'Files are identical' : 'Files are different');
    summary.textContent = `Size A: ${formatSize(res.sizeA)} (${res.sizeA.toLocaleString()} bytes) · Size B: ${formatSize(res.sizeB)} (${res.sizeB.toLocaleString()} bytes)`;
    const out = [];
    const d = res.firstDiff;
    if (d) {
      out.push(el('div', d.endOf
        ? `${d.endOf} ends at byte ${d.offset.toLocaleString()}, the other file continues (line ${d.line}).`
        : `First difference at line ${d.line.toLocaleString()}, column ${d.column} (byte ${d.offset.toLocaleString()}).`));
      for (const [name, line] of [['A', d.lineA], ['B', d.lineB]]) {
        const row = el('div', null, 'diff-line');
        row.append(el('strong', name), el('pre', line ?? '(no line — end of file)', 'mono'));
        out.push(row);
      }
      for (const h of res.hints || []) out.push(el('div', '⚠ ' + h, 'warn'));
    }
    if (res.hashA) {
      out.push(el('div', 'SHA-256', 'muted'));
      if (res.identical) out.push(el('div', res.hashA, 'mono hash'));
      else out.push(el('div', 'A: ' + res.hashA, 'mono hash'), el('div', 'B: ' + res.hashB, 'mono hash'));
    }
    out.forEach((e, i) => { if (i) e.style.marginTop = '6px'; });
    identicalResult.replaceChildren(...out);
  }

  // Diff lines (capped) into a <pre>; lines starting with + / - are colored when colorize is set.
  function renderDiffLines(pre, diff, { colorize = false } = {}) {
    const frag = document.createDocumentFragment();
    diff.lines.forEach((line, i) => {
      if (i) frag.append('\n');
      if (colorize && (line.startsWith('+') || line.startsWith('-'))) frag.append(el('span', line, line.startsWith('+') ? 'add' : 'rem'));
      else frag.append(line);
    });
    if (diff.count > diff.lines.length) frag.append(`\n…(${(diff.count - diff.lines.length).toLocaleString()} more)`);
    pre.replaceChildren(frag);
  }

  function showBatch(res, files) {
    showSection('batch');
    lastBatch = { groups: res.groups, files };
    setVerdict(true, `${res.total} files → ${res.groups.length} distinct`);
    summary.textContent = `${config.describeBatch(res)} From each group the alphabetically first file is kept.`;
    batchBody.replaceChildren(...res.groups.map((g, i) => {
      const tr = document.createElement('tr');
      const dups = g.duplicates.map((d) => d.name).join(', ');
      const kept = el('td', g.keep.name, 'mono');
      if (g.note) kept.append(el('div', g.note, 'warn'));
      tr.append(el('td', String(i + 1)), kept, el('td', dups ? `${dups} (${g.duplicates.length})` : '—', 'dups mono'));
      if (config.batchRecords) tr.append(el('td', g.records == null ? '—' : g.records.toLocaleString()));
      tr.append(el('td', formatSize(g.keep.size)));
      return tr;
    }));
  }

  const ui = { sides, el, setVerdict, renderIdentical, renderDiffLines, showSection, plural, summary };

  function syncScope() {
    const batch = scope() === 'batch';
    $('pair-inputs').classList.toggle('hidden', batch);
    $('batch-inputs').classList.toggle('hidden', !batch);
    clearResults();
    status.textContent = '';
    config.onScope?.(batch);
  }
  document.querySelectorAll('input[name="scope"]').forEach((r) => r.addEventListener('change', syncScope));

  async function execute(job, onDone) {
    btn.disabled = btnZip.disabled = true;
    status.textContent = 'Working…';
    const started = performance.now();
    const shown = setInterval(() => btnCancel.classList.toggle('hidden', !runner.cancellable), 50);
    try {
      const res = await runner.run(job, (label, fraction) => {
        status.textContent = fraction == null ? `${label}…` : `${label}… ${Math.round(fraction * 100)}%`;
      });
      onDone(res, ((performance.now() - started) / 1000).toFixed(2));
    } catch (err) {
      if (err?.message === 'Cancelled') { status.textContent = 'Cancelled'; return; }
      console.error(err);
      const msg = (err && err.message) ? err.message : String(err);
      if (job.type === 'crc32') { status.textContent = 'Zip failed: ' + msg; return; } // keep the batch results
      status.textContent = 'Error';
      setVerdict(false, msg);
    } finally {
      clearInterval(shown);
      btn.disabled = btnZip.disabled = false;
      btnCancel.classList.add('hidden');
      runner.cancel = null;
      runner.cancellable = false;
    }
  }

  btnCancel.addEventListener('click', () => runner.cancel?.());

  btn.addEventListener('click', () => {
    const batch = scope() === 'batch';
    const files = batchInput.files();
    if (batch && files.length < 2) { status.textContent = 'Choose at least 2 files.'; return; }
    const base = { tool: config.tool, lineLimit: config.lineLimit ?? 2000, ...config.options() };
    const job = batch
      ? { ...base, type: 'batch', files }
      : { ...base, type: 'pair', a: sides.a.source(), b: sides.b.source() };
    clearResults();
    execute(job, (res, secs) => {
      if (res.mode === 'batch') showBatch(res, files);
      else if (res.mode === 'identical') { showSection('identical'); renderIdentical(res); }
      else config.renderPair(res, ui);
      status.textContent = `Done in ${secs} s`;
    });
  });

  $('btn-copy-names').addEventListener('click', async () => {
    if (!lastBatch) return;
    try {
      await navigator.clipboard.writeText(lastBatch.groups.map((g) => g.keep.name).join('\n'));
      status.textContent = 'Names copied';
    } catch (_) { status.textContent = 'Copy failed'; }
  });

  btnZip.addEventListener('click', () => {
    if (!lastBatch) return;
    const files = lastBatch.groups.map((g) => lastBatch.files[g.keep.index]);
    execute({ type: 'crc32', files }, (crcs) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(buildZip(files, crcs));
      a.download = 'distinct_files.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      status.textContent = `Zip ready: ${plural(files.length, 'file')}`;
    });
  });

  return ui;
}
