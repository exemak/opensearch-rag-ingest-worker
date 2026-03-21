import { createHash } from 'crypto';

import type { BdaJobMetadata, BdaStandardOutput } from '../types';
import { normalizeBdaPageText } from './text';

const BDA_S3_URI_REGEX =
  /^s3:\/\/[a-z0-9][.\-a-z0-9]{1,61}[a-z0-9](\/[^\x00-\x1F\x7F\{^}%`\]">\[~<#|]*)?$/;

function normalizeTmpPrefix(prefix: string): string {
  return prefix.replace(/^\/+|\/+$/g, '');
}

function sanitizeBdaPathSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[_\. -]+|[_\. -]+$/g, '');
}

function splitFileName(fileName: string): { stem: string; extension: string } {
  const extensionIndex = fileName.lastIndexOf('.');
  if (extensionIndex <= 0 || extensionIndex === fileName.length - 1) {
    return { stem: fileName, extension: '' };
  }

  return {
    stem: fileName.slice(0, extensionIndex),
    extension: fileName.slice(extensionIndex + 1),
  };
}

export function isBdaCompatibleS3Uri(s3Uri: string): boolean {
  return BDA_S3_URI_REGEX.test(s3Uri);
}

export function buildBdaSafeStagingLocation(params: {
  tmpKeyPrefix: string;
  sourceBucketName: string;
  sourceKeyName: string;
}): {
  stagedInputKey: string;
  outputBaseKey: string;
  sourceHash: string;
} {
  const normalizedPrefix = normalizeTmpPrefix(params.tmpKeyPrefix);
  const sourceHash = createHash('sha256')
    .update(`s3://${params.sourceBucketName}/${params.sourceKeyName}`)
    .digest('hex')
    .slice(0, 24);
  const originalFileName =
    params.sourceKeyName.split('/').filter(Boolean).pop() ?? 'document';
  const { stem, extension } = splitFileName(originalFileName);
  const safeStem = sanitizeBdaPathSegment(stem).slice(0, 80) || 'document';
  const safeExtension = sanitizeBdaPathSegment(extension).slice(0, 20);
  const safeFileName = safeExtension
    ? `${safeStem}.${safeExtension}`
    : safeStem;
  const basePrefix = normalizedPrefix
    ? `${normalizedPrefix}/__bda_safe/${sourceHash}`
    : `__bda_safe/${sourceHash}`;

  return {
    stagedInputKey: `${basePrefix}/input/${safeFileName}`,
    outputBaseKey: `${basePrefix}/output`,
    sourceHash,
  };
}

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
