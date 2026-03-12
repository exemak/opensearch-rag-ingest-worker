const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'csv',
  'tsv',
  'html',
  'htm',
  'json',
  'jsonl',
  'xml',
  'yml',
  'yaml',
  'log',
]);

const BDA_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'jpg',
  'jpeg',
  'png',
  'tif',
  'tiff',
  'bmp',
]);

const XLSX_LOCAL_EXTENSIONS = new Set([
  'xlsx',
  'xls',
]);

export type ParseRoute = 'direct-text' | 'bda' | 'xlsx-local';

export function extractFileExtension(key: string): string {
  const lastDotIndex = key.lastIndexOf('.');
  if (lastDotIndex < 0 || lastDotIndex === key.length - 1) {
    return '';
  }
  return key.slice(lastDotIndex + 1).toLowerCase();
}

export function chooseParseRouteByKey(key: string): ParseRoute {
  const ext = extractFileExtension(key);
  if (TEXT_EXTENSIONS.has(ext)) {
    return 'direct-text';
  }
  if (XLSX_LOCAL_EXTENSIONS.has(ext)) {
    return 'xlsx-local';
  }
  if (BDA_EXTENSIONS.has(ext)) {
    return 'bda';
  }

  throw new Error(
    `Unsupported input format for key "${key}" (extension: "${ext || 'none'}").`,
  );
}
