// SQL Insert Generator utilities
// Parses CSV text and turns each row into an INSERT statement.

import { detectDelimiter, parseCsv, rowsToObjects, assertUniqueColumns, formatSqlValue } from './csvParser.js';

export { detectDelimiter, parseCsv, rowsToObjects };

export function generateInsertStatements(records, config = {}) {
  if (!Array.isArray(records) || !records.length) {
    throw new Error('No data rows available.');
  }
  const tableName = (config.tableName || '').trim();
  if (!tableName) throw new Error('Table name is required.');

  const defaultCols = Object.keys(records[0]);
  const requestedColumns = Array.isArray(config.columns) && config.columns.length
    ? config.columns
    : defaultCols;

  if (!requestedColumns.length) {
    throw new Error('No columns detected.');
  }
  assertUniqueColumns(requestedColumns);

  const trimValues = config.trimValues !== false;
  const defaultQuote = config.defaultQuote !== false;
  const columnQuoteMap = config.columnQuoteMap || {};
  const stats = { convertedNumbers: 0 };

  const shouldQuote = (col) => {
    if (Object.prototype.hasOwnProperty.call(columnQuoteMap, col)) {
      return columnQuoteMap[col];
    }
    return defaultQuote;
  };

  const statements = records.map((row) => {
    const values = requestedColumns.map((col) =>
      formatSqlValue(row[col], { trimValues, quote: shouldQuote(col), delimiter: config.delimiter, stats }),
    );
    return `INSERT INTO ${tableName} (${requestedColumns.join(', ')}) VALUES (${values.join(', ')});`;
  });

  return { statements, skipped: [], ...stats };
}

export function buildInsertsFromCsv(text, config, opts = {}) {
  const parsed = parseCsv(text, opts);
  if (!parsed.headers.length) {
    throw new Error('CSV appears empty or lacks headers.');
  }
  assertUniqueColumns(parsed.headers);
  const records = rowsToObjects(parsed.headers, parsed.rows);
  return generateInsertStatements(records, {
    delimiter: parsed.delimiter,
    ...config,
    columns: config?.columns && config.columns.length ? config.columns : parsed.headers,
  });
}

export default {
  detectDelimiter,
  parseCsv,
  rowsToObjects,
  generateInsertStatements,
  buildInsertsFromCsv,
};
