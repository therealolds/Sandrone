// CSV parsing and SQL value formatting shared by the SQL Insert / Update generators
// and by the Race Calendar.

const DEFAULT_DELIMS = [';', ',', '\t', '|'];

function getFirstContentLine(text) {
  const lines = (text || '').split(/\r?\n/);
  for (const line of lines) {
    if (line.trim().length) return line;
  }
  return '';
}

export function detectDelimiter(sample) {
  const firstLine = getFirstContentLine(sample);
  if (!firstLine) return ';';
  let best = ';';
  let bestCount = -1;
  for (const delim of DEFAULT_DELIMS) {
    const count = firstLine.split(delim).length - 1;
    if (count > bestCount) {
      best = delim;
      bestCount = count;
    }
  }
  return best;
}

/**
 * Parses CSV text into { headers, rows, delimiter, warnings }.
 * A double quote is special only at the start of a field: anywhere else it is plain text
 * (24" monitor), so it can't swallow the delimiters and lines that follow.
 * warnings: human-readable problems that mean the output may not match the source.
 */
export function parseCsv(text, opts = {}) {
  const input = String(text ?? '');
  const delimiter = (opts.delimiter && opts.delimiter.length)
    ? opts.delimiter[0]
    : detectDelimiter(input);
  const hasHeader = opts.hasHeader !== false;
  const skipEmptyRows = opts.skipEmptyRows !== false;

  const rows = [];
  const rowLines = []; // source line each row starts at, for the warnings
  const warnings = [];
  let field = '';
  let row = [];
  let inQuotes = false;
  let quoted = false; // the current field has been opened by a quote
  let line = 1;
  let rowLine = 1;
  let quoteLine = 0;

  const pushField = () => {
    row.push(field);
    field = '';
    quoted = false;
  };

  const pushRow = () => {
    if (row.length && !(skipEmptyRows && row.every((cell) => !cell.trim()))) {
      rows.push(row);
      rowLines.push(rowLine);
    }
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        if (char === '\n') line++;
        field += char;
      }
      continue;
    }
    if (char === '"' && !quoted && !field.trim()) {
      inQuotes = quoted = true;
      quoteLine = line;
      continue;
    }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      pushField();
      pushRow();
      line++;
      rowLine = line;
      continue;
    }
    if (char === delimiter) {
      pushField();
      continue;
    }
    field += char;
  }
  if (inQuotes) warnings.push(`the quote opened at line ${quoteLine} is never closed`);
  pushField();
  pushRow();

  if (!rows.length) {
    return { headers: [], rows: [], delimiter, warnings };
  }

  const headers = hasHeader
    ? rows[0].map((h, idx) => h.trim() || `COL_${idx + 1}`)
    : rows[0].map((_, idx) => `COL_${idx + 1}`);
  const first = hasHeader ? 1 : 0;

  const extraLines = [];
  const normalizedRows = rows.slice(first).map((r, i) => {
    if (r.slice(headers.length).some((cell) => cell.trim())) extraLines.push(rowLines[i + first]);
    return Array.from(headers, (_, idx) => r[idx] ?? '');
  });
  if (extraLines.length) {
    warnings.push(`${extraLines.length} row${extraLines.length === 1 ? ' has' : 's have'} more fields than the header, extra values dropped (first at line ${extraLines[0]})`);
  }

  return { headers, rows: normalizedRows, delimiter, warnings };
}

export function rowsToObjects(headers, rows) {
  return rows.map((row) => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = row[idx] ?? ''; });
    return obj;
  });
}

// Records are keyed by column name, so two columns with the same name would silently
// share the last one's value. SQL column names are case-insensitive.
export function assertUniqueColumns(headers) {
  const seen = new Set();
  for (const h of headers) {
    const key = h.toUpperCase();
    if (seen.has(key)) throw new Error(`Column "${h}" appears twice in the header: rename or remove one.`);
    seen.add(key);
  }
}

// ---- SQL values ----

// "12,50" would be read as two values when written unquoted. Returns the number with a decimal
// point, or null if `text` is not a number with a comma. In a comma-separated file "1,234" is
// an English thousands separator; with any other delimiter the comma is a decimal one.
function commaNumberToSql(text, delimiter) {
  if (delimiter === ',' && /^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return text.replace(/,/g, '');
  if (/^[+-]?(\d+|\d{1,3}(\.\d{3})+),\d+$/.test(text)) return text.replace(/\./g, '').replace(',', '.');
  return null;
}

/**
 * Formats one CSV value for SQL: empty → NULL, quoted text with '' escaping, or as-is.
 * opts: { trimValues, quote, delimiter, stats } — stats.convertedNumbers counts the unquoted
 * numbers rewritten with a decimal point.
 */
export function formatSqlValue(value, { trimValues = true, quote = true, delimiter, stats } = {}) {
  const text = trimValues ? String(value ?? '').trim() : String(value ?? '');
  if (!text.length) return 'NULL';
  if (quote) return `'${text.replace(/'/g, "''")}'`;
  const number = commaNumberToSql(text, delimiter);
  if (number === null) return text;
  if (stats) stats.convertedNumbers = (stats.convertedNumbers || 0) + 1;
  return number;
}
