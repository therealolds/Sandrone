// JSON helpers that don't lose digits (DOM-free: also used by compare.worker.js).
//
// JSON.parse reads every number as a double, so numbers with too many digits come back rounded:
// 1234567890123456789 (a database / snowflake id) → 1234567890123456800. Here such numbers become
// ExactNumber objects, which keep the source text, and formatting works on the source text too,
// so numbers are never rewritten at all.

const STRING = '"[^"\\\\]*(?:\\\\[\\s\\S][^"\\\\]*)*"';
const NUMBERS = new RegExp(`${STRING}|-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?`, 'g');
const TOKENS = new RegExp(`${STRING}|[{}\\[\\],:]|[^\\s{}\\[\\],:"]+`, 'g');

// Stand-in for an ExactNumber inside JSON text (a string no real document contains).
const MARK = '\u0000number:';
const MARK_JSON = '\\u0000number:';

/** A number that a double can't hold as written. Not a container, although typeof says "object". */
export class ExactNumber {
  constructor(text) { this.text = text; Object.freeze(this); }
  toString() { return this.text; }
  valueOf() { return Number(this.text); } // rounded: use compareNumbers for exact comparisons
}

export const isContainer = (v) => v !== null && typeof v === 'object' && !(v instanceof ExactNumber);

// The value of a decimal number as sign × 0.DIGITS × 10^exp, without leading / trailing zeros.
function decimalParts(text) {
  const [, sign, int, frac = '', exp = '0'] = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  const all = int + frac;
  const lead = all.search(/[1-9]/);
  if (lead < 0) return { negative: false, digits: '', exp: 0 };
  let end = all.length;
  while (all[end - 1] === '0') end--;
  return { negative: sign === '-', digits: all.slice(lead, end), exp: int.length - lead + Number(exp) };
}

/** Exact comparison of two numbers (plain or ExactNumber): negative, 0 or positive. */
export function compareNumbers(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  const p = decimalParts(String(a)), q = decimalParts(String(b));
  if (p.negative !== q.negative) return p.negative ? -1 : 1;
  const size = !p.digits || !q.digits ? p.digits.length - q.digits.length
    : p.exp - q.exp || (p.digits < q.digits ? -1 : p.digits > q.digits ? 1 : 0);
  return p.negative ? -size : size;
}

// Up to 15 digits always survive in a double, unless the exponent is out of range.
const MAYBE_LOSSY = /[\d.]{16}|\d[eE][+-]?\d{3}/;

/** The number written in text (valid JSON number, or with a leading +). */
export function toNumber(text) {
  const n = Number(text);
  if (!MAYBE_LOSSY.test(text)) return n;
  if (!Number.isFinite(n)) return new ExactNumber(text);
  const shown = String(n);
  // Long integers stay as written even if only the notation would change (…000 → 1e+21).
  const rewritten = shown.includes('e') && !/[eE]/.test(text);
  return rewritten || compareNumbers(new ExactNumber(text), n) !== 0 ? new ExactNumber(text) : n;
}

/** Text that is the same for equal numbers, however they are written (1.50 = 1.5 = 15e-1). */
export function canonicalNumber(value) {
  if (typeof value === 'number') return String(value === 0 ? 0 : value);
  const n = Number(value.text);
  if (Number.isFinite(n) && compareNumbers(value, n) === 0) return String(n === 0 ? 0 : n);
  const { negative, digits, exp } = decimalParts(value.text);
  return `${negative ? '-' : ''}0.${digits}e${exp}`;
}

/** JSON.parse, except that numbers a double can't hold exactly are returned as ExactNumber. */
export function parseJson(text) {
  const value = JSON.parse(text); // also reports syntax errors on the original text
  if (!MAYBE_LOSSY.test(text)) return value;
  let found = false;
  const marked = text.replace(NUMBERS, (token) => {
    if (token[0] === '"' || typeof toNumber(token) === 'number') return token;
    found = true;
    return `"${MARK_JSON}${token}"`;
  });
  if (!found) return value;
  return JSON.parse(marked, (_, v) => (typeof v === 'string' && v.startsWith(MARK) ? new ExactNumber(v.slice(MARK.length)) : v));
}

/** Compact JSON.stringify that also accepts the ExactNumber values returned by parseJson. */
export function stringifyJson(value) {
  if (!isContainer(value)) return value instanceof ExactNumber ? value.text : JSON.stringify(value);
  let found = false;
  const text = JSON.stringify(value, (_, v) => {
    if (!(v instanceof ExactNumber)) return v;
    found = true;
    return MARK + v.text;
  });
  return found ? text.replace(/"\\u0000number:([^"]+)"/g, '$1') : text;
}

/**
 * Pretty-prints JSON text like JSON.stringify(JSON.parse(text), null, indent), but numbers,
 * repeated keys and key order stay as they are in the source. Throws if text isn't valid JSON.
 */
export function formatJsonText(text, indent = 2) {
  JSON.parse(text);
  const newline = (depth) => (indent > 0 ? '\n' + ' '.repeat(indent * depth) : '');
  const colon = indent > 0 ? ': ' : ':';
  const out = [];
  let depth = 0;
  let opened = false; // the previous token opened an object / array
  for (const [token] of text.matchAll(TOKENS)) {
    if (token === '}' || token === ']') {
      depth--;
      if (!opened) out.push(newline(depth));
      out.push(token);
      opened = false;
      continue;
    }
    if (opened) out.push(newline(depth));
    opened = false;
    if (token === '{' || token === '[') { out.push(token); depth++; opened = true; }
    else if (token === ',') out.push(',', newline(depth));
    else if (token === ':') out.push(colon);
    else out.push(token[0] === '"' ? JSON.stringify(JSON.parse(token)) : token);
  }
  return out.join('');
}
