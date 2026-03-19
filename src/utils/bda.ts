import type { BdaJobMetadata, BdaStandardOutput } from '../types';
import { normalizeBdaPageText } from './text';

function collectImageTextParts(bdaOutput: BdaStandardOutput): string[] {
  const parts: string[] = [];

  const imageSummary = normalizeBdaPageText(
    bdaOutput.image?.summary?.trim() ?? '',
  );
  if (imageSummary.length > 0) {
    parts.push(imageSummary);
  }

  for (const textLine of bdaOutput.image?.text_lines ?? []) {
    const normalizedLine = normalizeBdaPageText(textLine.text?.trim() ?? '');
    if (normalizedLine.length === 0) {
      continue;
    }
    if (parts.includes(normalizedLine)) {
      continue;
    }
    parts.push(normalizedLine);
  }

  return parts;
}

export function extractPageFirstTextFromBdaOutput(
  bdaOutput: BdaStandardOutput,
): string {
  const pages = bdaOutput.pages ?? [];

  const pageTexts = pages
    .map((page) => page.representation?.markdown?.trim() ?? '')
    .filter((value) => value.length > 0)
    .map((pageMarkdown) => normalizeBdaPageText(pageMarkdown));

  if (pageTexts.length > 0) {
    return pageTexts.join('\n\n---\n\n');
  }

  const fallbackMarkdown =
    bdaOutput.document?.representation?.markdown?.trim() ?? '';
  if (fallbackMarkdown.length > 0)
    return normalizeBdaPageText(fallbackMarkdown);

  const fallbackText = bdaOutput.document?.representation?.text?.trim() ?? '';
  if (fallbackText.length > 0) {
    return normalizeBdaPageText(fallbackText);
  }

  const imageTextParts = collectImageTextParts(bdaOutput);
  if (imageTextParts.length > 0) {
    return imageTextParts.join('\n\n');
  }

  return '';
}

export function collectStandardOutputResultS3Uris(
  jobMetadata: BdaJobMetadata,
): string[] {
  const uniqueUris = new Set<string>();

  for (const asset of jobMetadata.output_metadata ?? []) {
    for (const segment of asset.segment_metadata ?? []) {
      const standardOutputPath = segment.standard_output_path;
      if (standardOutputPath && standardOutputPath.trim().length > 0) {
        uniqueUris.add(standardOutputPath);
      }
    }
  }

  return Array.from(uniqueUris);
}
