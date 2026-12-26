// Poster Maker: take one image (e.g. a screenshot of a print you're thinking of buying),
// set its real-world size in cm, and slice it into printable sheets you can print at 1:1
// scale and tape together into a full-size poster / wall preview.
//
// All processing happens client-side using Canvas. Nothing is uploaded.

const CM_PER_INCH = 2.54;
const MAX_SHEETS = 1000; // more than this is a typo in the size, and would freeze the page

// Given a total length in cm and the printable length of a single A4 sheet (already
// reduced by the margins), return the tiles needed to cover it. Adjacent tiles share
// `overlapCm` of image so they are easy to line up on the wall.
export function computeTiles(totalCm, printableCm, overlapCm) {
  const tiles = [];
  const step = printableCm - overlapCm;
  if (step <= 0) throw new Error('Overlap is too large for the sheet size.');
  if (totalCm / step > MAX_SHEETS) throw new Error(`That would take more than ${MAX_SHEETS} sheets: check the size in cm.`);
  let start = 0;
  while (start < totalCm - 1e-6) {
    const size = Math.min(printableCm, totalCm - start);
    tiles.push({ start, size });
    if (start + size >= totalCm - 1e-6) break;
    start += step;
  }
  return tiles;
}

// Where the image goes on the full poster (all in px) for the chosen fit mode:
// the source area to use and the area of the poster it covers.
function placeImage(img, fullW, fullH, fitMode) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const targetRatio = fullW / fullH;
  const imgRatio = iw / ih;
  const place = { sx: 0, sy: 0, sw: iw, sh: ih, x: 0, y: 0, w: fullW, h: fullH }; // stretch

  if (fitMode === 'contain') {
    if (imgRatio > targetRatio) place.h = fullW / imgRatio; else place.w = fullH * imgRatio;
    place.x = (fullW - place.w) / 2;
    place.y = (fullH - place.h) / 2;
  } else if (fitMode !== 'stretch') { // cover: fill the whole area, cropping the overflow
    if (imgRatio > targetRatio) place.sw = ih * targetRatio; else place.sh = iw / targetRatio;
    place.sx = (iw - place.sw) / 2;
    place.sy = (ih - place.sh) / 2;
  }
  return place;
}

// One sheet as a JPEG data URL: the w × h px area of the poster that starts at x, y.
function drawSheet(img, place, x, y, w, h) {
  let dataUrl = '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    // White paper: JPEG has no transparency, transparent areas would turn black.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    // Draw the whole poster shifted, so that only this sheet falls on the canvas: a canvas for
    // the full poster could be bigger than the browser allows.
    ctx.drawImage(img, place.sx, place.sy, place.sw, place.sh, place.x - x, place.y - y, place.w, place.h);
    dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  } catch (e) { console.error(e); }
  if (!dataUrl.startsWith('data:image')) { // too big a canvas either throws or gives "data:,"
    throw new Error('One sheet is too large for this browser: use a lower quality (DPI) or a smaller paper.');
  }
  return dataUrl;
}

// Slice an image into A4-sized tiles.
//
// Options:
//   widthCm, heightCm   : real-world size of the print
//   paperWCm, paperHCm  : size of a single output sheet (defaults to A4 portrait)
//   marginCm            : unprintable safety margin on each side of the sheet
//   overlapCm           : strip of image printed on both adjacent tiles, used as a gluing
//                         tab; 0 means every part of the image is printed exactly once
//   fitMode             : 'cover' | 'contain' | 'stretch'
//   dpi                 : output resolution
//
// Returns { cols, rows, sheets, widthCm, heightCm, paperWCm, paperHCm, marginCm, tiles },
// where each tile is { row, col, label, widthCm, heightCm, dataUrl }.
export function buildTiles(img, {
  widthCm, heightCm, paperWCm = 21, paperHCm = 29.7,
  marginCm = 1, overlapCm = 0, fitMode = 'cover', dpi = 150,
} = {}) {
  if (!img) throw new Error('No image provided.');
  if (!(widthCm > 0) || !(heightCm > 0)) throw new Error('Enter a valid width and height in cm.');
  if (!(paperWCm > 0) || !(paperHCm > 0)) throw new Error('Enter a valid paper size in cm.');

  if (!(marginCm >= 0) || !(overlapCm >= 0)) throw new Error('Enter a valid margin and overlap in cm (0 or more).');

  const printableW = paperWCm - 2 * marginCm;
  const printableH = paperHCm - 2 * marginCm;
  if (printableW <= overlapCm || printableH <= overlapCm) {
    throw new Error('Margin and overlap are too large for the chosen paper size.');
  }

  const pxPerCm = dpi / CM_PER_INCH;
  const fullWpx = Math.max(1, Math.round(widthCm * pxPerCm));
  const fullHpx = Math.max(1, Math.round(heightCm * pxPerCm));

  const place = placeImage(img, fullWpx, fullHpx, fitMode);

  const colTiles = computeTiles(widthCm, printableW, overlapCm);
  const rowTiles = computeTiles(heightCm, printableH, overlapCm);
  const sheets = colTiles.length * rowTiles.length;
  if (sheets > MAX_SHEETS) throw new Error(`That would take ${sheets.toLocaleString()} sheets (the limit is ${MAX_SHEETS}): check the size in cm.`);

  const tiles = [];
  rowTiles.forEach((rt, r) => {
    colTiles.forEach((ct, c) => {
      const sxPx = Math.round(ct.start * pxPerCm);
      const syPx = Math.round(rt.start * pxPerCm);
      const swPx = Math.max(1, Math.round(ct.size * pxPerCm));
      const shPx = Math.max(1, Math.round(rt.size * pxPerCm));

      const dataUrl = drawSheet(img, place, sxPx, syPx, swPx, shPx);

      tiles.push({
        row: r,
        col: c,
        label: `R${r + 1}C${c + 1}`,
        widthCm: ct.size,
        heightCm: rt.size,
        dataUrl,
      });
    });
  });

  return {
    cols: colTiles.length,
    rows: rowTiles.length,
    sheets,
    widthCm,
    heightCm,
    paperWCm,
    paperHCm,
    marginCm,
    tiles,
  };
}

// Load an image from a File/Blob (file picker, drag & drop, or clipboard paste).
// Resolves to an HTMLImageElement plus a data URL for previewing.
export function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    if (!blob) { reject(new Error('No image received.')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the file.'));
    reader.onload = () => {
      const dataUrl = reader.result;
      const img = new Image();
      img.onerror = () => reject(new Error("That file doesn't look like a valid image."));
      img.onload = () => resolve({ img, dataUrl });
      img.src = dataUrl;
    };
    reader.readAsDataURL(blob);
  });
}
