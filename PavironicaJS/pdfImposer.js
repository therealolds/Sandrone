// Impose an existing PDF into a saddle-stitch A5 booklet on A4-landscape sheets.
//
// Complements mdBooklet.js: instead of laying out markdown, this takes a PDF the
// user already has (A4, A5, or any size — including one with images) and arranges
// its pages two-up on A4-landscape sheets so that, printed double-sided (flip on
// the short edge), folded in half and stapled, they read in the correct order.
//
// Parsing/embedding a real-world PDF (compressed streams, images, fonts, xref
// streams) is not something the hand-rolled pdfLite.js can do, so this module
// relies on pdf-lib, vendored locally at assets/vendor/pdf-lib.min.js and loaded
// as a global (window.PDFLib) by the HTML page. Everything still runs in the
// browser: the file is never uploaded.
//
// The imposition order is identical to impose() in mdBooklet.js / the original
// canzoniere_libretto.py. Each source page is scaled to fit an A5 half of the
// sheet, preserving aspect ratio and centered, so both A4 and A5 (and odd sizes)
// inputs work; A4 pages simply come out at 71% (A5 is half of A4).

const MM = 72 / 25.4;
const A5_W = 148.5 * MM;
const A5_H = 210 * MM;
const A4L_W = 297 * MM;
const A4L_H = 210 * MM;

function getPDFLib() {
  const lib = (typeof window !== 'undefined') ? window.PDFLib : undefined;
  if (!lib || !lib.PDFDocument) {
    throw new Error('The PDF library did not load. Reload the page and try again.');
  }
  return lib;
}

// How to embed a page the way a PDF viewer shows it: only the visible area (the CropBox, which
// may not start at 0,0), turned by the page's /Rotate value. pdf-lib ignores both on its own.
// Returns the area, the matrix that moves it to the origin already rotated, and its final size.
function visibleArea(page) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  let left = Math.max(media.x, crop.x);
  let bottom = Math.max(media.y, crop.y);
  let right = Math.min(media.x + media.width, crop.x + crop.width);
  let top = Math.min(media.y + media.height, crop.y + crop.height);
  if (right <= left || top <= bottom) { // CropBox outside the page: viewers ignore it
    left = media.x; bottom = media.y;
    right = media.x + media.width; top = media.y + media.height;
  }
  const w = right - left, h = top - bottom;
  const rot = (((page.getRotation().angle || 0) % 360) + 360) % 360;
  const matrix = {
    90: [0, -1, 1, 0, -bottom, right],
    180: [-1, 0, 0, -1, right, top],
    270: [0, 1, -1, 0, top, -left],
  }[rot] || [1, 0, 0, 1, -left, -bottom];
  const sideways = rot === 90 || rot === 270;
  return { box: { left, bottom, right, top }, matrix, w: sideways ? h : w, h: sideways ? w : h };
}

// pdf-lib refuses to embed blank pages, even though they are perfectly valid:
//  - a zero-length content stream still flagged /FlateDecode (ONLYOFFICE writes
//    these) fails with "Invalid header in flate stream: -1, -1";
//  - a page with no /Contents at all fails with "Can't embed page with missing
//    Contents".
// Swap both for an empty, uncompressed stream so the page simply comes out blank.
function normalizeBlankContents(doc) {
  const { PDFName, PDFArray, PDFRawStream } = getPDFLib();
  const { context } = doc;
  const isEmpty = (s) => s instanceof PDFRawStream && s.contents.length === 0;
  const emptyStream = () => context.register(context.stream(''));

  for (const { node } of doc.getPages()) {
    const contents = node.Contents();
    if (!contents || isEmpty(contents)) {
      node.set(PDFName.of('Contents'), emptyStream());
    } else if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        if (isEmpty(contents.lookup(i))) contents.set(i, emptyStream());
      }
    }
  }
}

/**
 * @param {ArrayBuffer|Uint8Array} srcBytes  the source PDF
 * @param {object} options  { signature?: number|null }
 * @returns {Promise<{bytes: Uint8Array, sourcePageCount, imposedPageCount, sheetCount}>}
 */
export async function imposePdf(srcBytes, options = {}) {
  const { PDFDocument } = getPDFLib();

  const signature = options.signature ? Number(options.signature) : null;
  if (signature != null && (signature % 4 !== 0 || signature < 4)) {
    throw new Error('The signature size must be a multiple of 4 (e.g. 16, 32...).');
  }

  let src;
  try {
    src = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  } catch (e) {
    throw new Error('Could not read the PDF: the file is damaged or protected.');
  }
  // pdf-lib can't decrypt: the pages would come out as garbage or fail with a cryptic error.
  if (src.isEncrypted) {
    throw new Error('This PDF is protected (password, or print/edit restrictions). Save an unprotected copy, for example with "Print to PDF", and try again.');
  }
  const sourcePageCount = src.getPageCount();
  if (!sourcePageCount) throw new Error('The PDF has no pages.');

  normalizeBlankContents(src);

  const out = await PDFDocument.create();
  const pages = src.getPages();
  const areas = pages.map(visibleArea);
  const embedded = await out.embedPages(pages, areas.map((a) => a.box), areas.map((a) => a.matrix));

  // Pad to a multiple of 4 with blank half-sheets.
  const order = embedded.map((emb, i) => ({ emb, w: areas[i].w, h: areas[i].h }));
  while (order.length % 4 !== 0) order.push(null);
  const total = order.length;
  const sig = signature || total;

  function place(sheet, item, leftHalf) {
    if (!item) return; // blank half
    const { w, h } = item;
    const k = Math.min(A5_W / w, A5_H / h);
    const tx = (leftHalf ? 0 : A5_W) + (A5_W - w * k) / 2;
    const ty = (A4L_H - h * k) / 2;
    sheet.drawPage(item.emb, { x: tx, y: ty, xScale: k, yScale: k });
  }

  for (let base = 0; base < total; base += sig) {
    const chunk = order.slice(base, base + sig);
    const m = chunk.length;
    for (let k = 0; k < Math.floor(m / 4); k++) {
      const front = out.addPage([A4L_W, A4L_H]);
      place(front, chunk[m - 1 - 2 * k], true);
      place(front, chunk[2 * k], false);
      const back = out.addPage([A4L_W, A4L_H]);
      place(back, chunk[2 * k + 1], true);
      place(back, chunk[m - 2 - 2 * k], false);
    }
  }

  const bytes = await out.save();
  return {
    bytes,
    sourcePageCount,
    imposedPageCount: total,   // A5 page slots, including blank padding
    sheetCount: total / 4,     // physical A4 sheets (each holds 4 A5 pages, printed double-sided)
  };
}

export function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.readAsArrayBuffer(file);
  });
}
