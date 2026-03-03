import { logWithTimestamp } from '../utils/logging';
import { readBufferFromS3 } from '../utils/s3';

const XLSX = require('xlsx');

function escapeMarkdownCell(value: string): string {
  return value
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, '<br/>')
    .trim();
}

function normalizeCellValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  return String(value).trim();
}

function trimEmptyRows(rows: string[][]): string[][] {
  return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

function padRows(rows: string[][]): string[][] {
  const maxColumns = rows.reduce(
    (acc, row) => Math.max(acc, row.length),
    0,
  );

  return rows.map((row) => {
    const padded = row.slice();
    while (padded.length < maxColumns) {
      padded.push('');
    }
    return padded;
  });
}

function rowsToMarkdownTable(rows: string[][]): string {
  if (rows.length === 0) {
    return '_Empty sheet_';
  }

  const normalizedRows = padRows(rows);
  const firstRow = normalizedRows[0];
  const hasHeaderValues = firstRow.some((cell) => cell.trim().length > 0);

  const header = hasHeaderValues
    ? firstRow
    : firstRow.map((_, index) => `column_${index + 1}`);
  const dataRows = hasHeaderValues ? normalizedRows.slice(1) : normalizedRows;

  const headerLine = `| ${header.map((cell) => escapeMarkdownCell(cell)).join(' | ')} |`;
  const separatorLine = `| ${header.map(() => '---').join(' | ')} |`;
  const dataLines = dataRows.map(
    (row) => `| ${row.map((cell) => escapeMarkdownCell(cell)).join(' | ')} |`,
  );

  return [headerLine, separatorLine, ...dataLines].join('\n');
}

export async function parseXlsxToMarkdown(params: {
  inputs3bucket: string;
  inputs3key: string;
}): Promise<{
  markdownText: string;
  sheetCount: number;
  rowCount: number;
}> {
  const inputS3Uri = `s3://${params.inputs3bucket}/${params.inputs3key}`;
  logWithTimestamp('XLSX', `Local XLSX parsing started. input=${inputS3Uri}`);

  const inputBuffer = await readBufferFromS3({
    bucketName: params.inputs3bucket,
    keyName: params.inputs3key,
  });

  const workbook = XLSX.read(inputBuffer, {
    type: 'buffer',
    cellDates: true,
    raw: false,
  });

  const sheetNames: string[] = Array.isArray(workbook.SheetNames)
    ? workbook.SheetNames
    : [];

  if (sheetNames.length === 0) {
    throw new Error(`XLSX workbook contains no sheets: ${inputS3Uri}`);
  }

  const parts: string[] = [];
  let totalRows = 0;

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets?.[sheetName];
    if (!sheet) {
      continue;
    }

    const matrix = XLSX.utils.sheet_to_json(sheet, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: false,
    }) as unknown[][];

    const normalizedRows = trimEmptyRows(
      matrix.map((row) => row.map((cell) => normalizeCellValue(cell))),
    );
    totalRows += normalizedRows.length;

    parts.push(`## Sheet: ${sheetName}`);
    parts.push(rowsToMarkdownTable(normalizedRows));
    parts.push('');
  }

  const markdownText = parts.join('\n').trim();
  if (!markdownText) {
    throw new Error(`XLSX parsing produced empty markdown: ${inputS3Uri}`);
  }

  logWithTimestamp(
    'XLSX',
    `Local XLSX parsing finished. sheets=${sheetNames.length} rows=${totalRows}`,
  );

  return {
    markdownText,
    sheetCount: sheetNames.length,
    rowCount: totalRows,
  };
}
