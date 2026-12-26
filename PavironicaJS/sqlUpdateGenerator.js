// SQL Update Generator utilities
// Parses CSV-like text and builds UPDATE statements row by row.

import { detectDelimiter, parseCsv, rowsToObjects, assertUniqueColumns, formatSqlValue } from './csvParser.js';

export { detectDelimiter, parseCsv, rowsToObjects };

export function generateUpdateStatements(records, config) {
  if (!Array.isArray(records) || !records.length) {
    throw new Error('No data rows available.');
  }
  const tableName = (config?.tableName || '').trim();
  if (!tableName) throw new Error('Table name is required.');
  const whereColumns = Array.isArray(config?.whereColumns)
    ? config.whereColumns.filter((c) => c && c.trim().length)
    : (config?.whereColumn ? [config.whereColumn] : []);
  if (!whereColumns.length) throw new Error('Select at least one column for the WHERE clause.');
  const whereSet = new Set(whereColumns);

  const trimValues = config?.trimValues !== false;
  const defaultQuote = config?.defaultQuote !== false;
  const columnQuoteMap = config?.columnQuoteMap || {};
  const columnUpdateMap = config?.columnUpdateMap || {};
  const stats = { convertedNumbers: 0 };

  const getQuoteForColumn = (col) => {
    if (Object.prototype.hasOwnProperty.call(columnQuoteMap, col)) {
      return columnQuoteMap[col];
    }
    return defaultQuote;
  };
  const format = (col, value) =>
    formatSqlValue(value, { trimValues, quote: getQuoteForColumn(col), delimiter: config?.delimiter, stats });
  const shouldUpdateColumn = (col) => {
    if (Object.prototype.hasOwnProperty.call(columnUpdateMap, col)) {
      return !!columnUpdateMap[col];
    }
    return !whereSet.has(col);
  };

  const statements = [];
  const skipped = [];

  for (const [index, row] of records.entries()) {
    const missingWhere = whereColumns.filter((col) => {
      const value = row[col];
      return value == null || String(value).trim() === '';
    });
    if (missingWhere.length) {
      skipped.push(index + 1);
      continue;
    }
    const assignments = [];
    for (const [key, value] of Object.entries(row)) {
      if (!shouldUpdateColumn(key)) continue;
      assignments.push(`${key} = ${format(key, value)}`);
    }
    if (!assignments.length) {
      skipped.push(index + 1);
      continue;
    }
    const whereClause = whereColumns
      .map((col) => `${col} = ${format(col, row[col])}`)
      .join(' AND ');
    statements.push(`UPDATE ${tableName} SET ${assignments.join(', ')} WHERE ${whereClause};`);
  }

  return { statements, skipped, ...stats };
}

export function buildUpdatesFromCsv(text, config, opts = {}) {
  const parsed = parseCsv(text, opts);
  if (!parsed.headers.length) {
    throw new Error('CSV appears empty or lacks headers.');
  }
  assertUniqueColumns(parsed.headers);
  const records = rowsToObjects(parsed.headers, parsed.rows);
  return generateUpdateStatements(records, { delimiter: parsed.delimiter, ...config });
}

export default {
  detectDelimiter,
  parseCsv,
  rowsToObjects,
  generateUpdateStatements,
  buildUpdatesFromCsv,
};
