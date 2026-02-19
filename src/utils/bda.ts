import type { BdaJobMetadata, BdaStandardOutput } from '../types';
import { normalizeBdaPageText } from './text';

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
  return normalizeBdaPageText(fallbackText);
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
