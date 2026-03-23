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

const IMAGE_DESCRIPTION_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
]);

const DOCUMENT_PARSER_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'tif',
  'tiff',
  'bmp',
]);

const XLSX_LOCAL_EXTENSIONS = new Set([
  'xlsx',
  'xls',
]);

export type ParseRoute =
  | 'direct-text'
  | 'image-description'
  | 'document-parser'
  | 'xlsx-local';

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
  if (IMAGE_DESCRIPTION_EXTENSIONS.has(ext)) {
    return 'image-description';
  }
  if (XLSX_LOCAL_EXTENSIONS.has(ext)) {
    return 'xlsx-local';
  }
  if (DOCUMENT_PARSER_EXTENSIONS.has(ext)) {
    return 'document-parser';
  }

  throw new Error(
    `Unsupported input format for key "${key}" (extension: "${ext || 'none'}").`,
  );
}
