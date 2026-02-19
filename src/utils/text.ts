export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function removeUselessTableRows(text: string): string {
  const lines = text.split('\n');
  const keptLines: string[] = [];

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (trimmedLine.length === 0) {
      keptLines.push('');
      continue;
    }

    const looksLikeTableRow = trimmedLine.includes('|');
    if (!looksLikeTableRow) {
      keptLines.push(trimmedLine);
      continue;
    }

    const nonWhitespace = trimmedLine.replace(/\s+/g, '');
    const onlyPipesDashesColons = /^[|\-:]+$/.test(nonWhitespace);
    if (onlyPipesDashesColons) continue;

    const cellTexts = trimmedLine
      .split('|')
      .map((cell) => cell.trim())
      .filter((cell) => cell.length > 0);

    if (cellTexts.length <= 1) continue;

    keptLines.push(cellTexts.join(' | '));
  }

  return keptLines.join('\n');
}

export function prepareTextForChunking(rawText: string): string {
  const withoutUselessTableRows = removeUselessTableRows(rawText);
  return normalizeWhitespace(withoutUselessTableRows);
}

export function normalizeBdaPageText(rawText: string): string {
  const lines = rawText.split(/\r?\n/);

  const cleanedLines: string[] = [];
  let hasDisclaimerAlready = false;

  for (const line of lines) {
    const trimmedLine = line.trim();

    if (trimmedLine.length === 0) {
      if (
        cleanedLines.length > 0 &&
        cleanedLines[cleanedLines.length - 1] !== ''
      ) {
        cleanedLines.push('');
      }
      continue;
    }

    if (trimmedLine.startsWith('DISCLAIMER:')) {
      if (hasDisclaimerAlready) continue;
      hasDisclaimerAlready = true;
      cleanedLines.push(trimmedLine);
      continue;
    }

    const looksLikeSingleWordNoise =
      /^[A-Za-z]{1,20}[.:;,-]?$/.test(trimmedLine) &&
      trimmedLine.toLowerCase() !== 'policies' &&
      trimmedLine.toLowerCase() !== 'procedures';

    if (looksLikeSingleWordNoise) continue;

    cleanedLines.push(trimmedLine);
  }

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
