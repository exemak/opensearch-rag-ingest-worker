import { ingestTextToOpenSearch } from './service/ingest-chunks';
import { parseImageToMarkdown } from './service/parse-image-to-md';
import { parseWithBda } from './service/parse-with-bda';
import { parseWithMarkerServer } from './service/parse-with-marker-server';
import { parseXlsxToMarkdown } from './service/parse-xlsx-to-md';
import { optionalEnv } from './utils/env';
import { normalizeAccessControl } from './utils/access-control';
import { chooseParseRouteByKey } from './utils/file-routing';
import { createDocumentIdFromStableSource } from './utils/ids';
import { logWithTimestamp } from './utils/logging';
import { headS3Object, readTextFromS3, writeTextToS3 } from './utils/s3';
import { prepareTextForChunking } from './utils/text';
import type { AccessControl, DocumentParseStrategy } from './types';

type ParseResult =
  | {
    parser: 'existing-markdown';
    markdownText: string;
    reusedExistingResult: true;
  }
  | {
    parser: 'bda';
    markdownText: string;
    invocationArn?: string;
    outputJsonS3Uri: string;
    segmentCount: number;
    reusedExistingResult: boolean;
  }
  | {
    parser: 'marker-server';
    markdownText: string;
    jobId: string;
    imageCount: number;
  }
  | {
    parser: 'image-model';
    markdownText: string;
  }
  | {
    parser: 'direct-text';
    markdownText: string;
  }
  | {
    parser: 'xlsx-local';
    markdownText: string;
    sheetCount: number;
    rowCount: number;
  };

function resolveDocumentParseStrategy(): DocumentParseStrategy {
  const configuredStrategy = optionalEnv('DOCUMENT_PARSE_STRATEGY') ?? 'bda';
  if (
    configuredStrategy !== 'bda' &&
    configuredStrategy !== 'moterra-marker-server'
  ) {
    throw new Error(
      `Unsupported DOCUMENT_PARSE_STRATEGY: ${configuredStrategy}. Expected "bda" or "moterra-marker-server".`,
    );
  }
  return configuredStrategy;
}

function isEnvTrue(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  return ['true', '1', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function buildParsedMarkdownTarget(params: {
  sourceBucket: string;
  sourceKey: string;
}): { bucketName: string; keyName: string; s3Uri: string } {
  const parsedBucket = optionalEnv('PARSED_MD_S3_BUCKET') ?? params.sourceBucket;
  const parsedPrefix = optionalEnv('PARSED_MD_S3_PREFIX') ?? '';
  const normalizedPrefix = parsedPrefix.replace(/^\/+|\/+$/g, '');
  const mdKey = normalizedPrefix
    ? `${normalizedPrefix}/${params.sourceKey}.md`
    : `${params.sourceKey}.md`;

  return {
    bucketName: parsedBucket,
    keyName: mdKey,
    s3Uri: `s3://${parsedBucket}/${mdKey}`,
  };
}

function isS3ObjectMissingError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const errorWithMetadata = error as Error & {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };

  return (
    errorWithMetadata.name === 'NotFound' ||
    errorWithMetadata.name === 'NoSuchKey' ||
    errorWithMetadata.Code === 'NotFound' ||
    errorWithMetadata.Code === 'NoSuchKey' ||
    errorWithMetadata.$metadata?.httpStatusCode === 404
  );
}

async function tryReadExistingParsedMarkdown(params: {
  sourceBucket: string;
  sourceKey: string;
}): Promise<string | null> {
  const parsedMarkdownTarget = buildParsedMarkdownTarget({
    sourceBucket: params.sourceBucket,
    sourceKey: params.sourceKey,
  });
  const forceExistingMarkdownReuse = isEnvTrue(
    optionalEnv('DEV_FORCE_INGEST_EXISTING_MD'),
  );

  try {
    const [sourceObject, parsedObject] = await Promise.all([
      headS3Object({
        bucketName: params.sourceBucket,
        keyName: params.sourceKey,
      }),
      headS3Object({
        bucketName: parsedMarkdownTarget.bucketName,
        keyName: parsedMarkdownTarget.keyName,
      }),
    ]);

    const sourceLastModified = sourceObject.lastModified?.getTime() ?? 0;
    const parsedLastModified = parsedObject.lastModified?.getTime() ?? 0;

    if (parsedLastModified < sourceLastModified && !forceExistingMarkdownReuse) {
      logWithTimestamp(
        'INGEST',
        `Existing parsed markdown is older than source. source=s3://${params.sourceBucket}/${params.sourceKey} parsed=${parsedMarkdownTarget.s3Uri}`,
      );
      return null;
    }

    if (parsedLastModified < sourceLastModified && forceExistingMarkdownReuse) {
      logWithTimestamp(
        'INGEST',
        `DEV_FORCE_INGEST_EXISTING_MD is enabled. Reusing older parsed markdown. source=s3://${params.sourceBucket}/${params.sourceKey} parsed=${parsedMarkdownTarget.s3Uri}`,
      );
    }

    const existingMarkdown = await readTextFromS3({
      bucketName: parsedMarkdownTarget.bucketName,
      keyName: parsedMarkdownTarget.keyName,
    });

    if (!existingMarkdown.trim()) {
      logWithTimestamp(
        'INGEST',
        `Existing parsed markdown is empty. parsed=${parsedMarkdownTarget.s3Uri}`,
      );
      return null;
    }

    logWithTimestamp(
      'INGEST',
      `Reusing existing parsed markdown: ${parsedMarkdownTarget.s3Uri}`,
    );
    return existingMarkdown;
  } catch (error) {
    if (isS3ObjectMissingError(error)) {
      return null;
    }
    throw error;
  }
}

async function parseInputToMarkdown(params: {
  inputs3bucket: string;
  inputs3key: string;
}): Promise<ParseResult> {
  const parseRoute = chooseParseRouteByKey(params.inputs3key);
  logWithTimestamp('INGEST', `Selected parse route: ${parseRoute}`);

  if (parseRoute === 'direct-text') {
    const text = await readTextFromS3({
      bucketName: params.inputs3bucket,
      keyName: params.inputs3key,
    });
    return {
      parser: 'direct-text',
      markdownText: text,
    };
  }

  const existingParsedMarkdown = await tryReadExistingParsedMarkdown({
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
  });

  if (existingParsedMarkdown) {
    return {
      parser: 'existing-markdown',
      markdownText: existingParsedMarkdown,
      reusedExistingResult: true,
    };
  }

  if (parseRoute === 'xlsx-local') {
    const xlsxResult = await parseXlsxToMarkdown({
      inputs3bucket: params.inputs3bucket,
      inputs3key: params.inputs3key,
    });

    logWithTimestamp(
      'INGEST',
      `XLSX parsed locally. sheets=${xlsxResult.sheetCount} rows=${xlsxResult.rowCount}`,
    );

    return {
      parser: 'xlsx-local',
      markdownText: xlsxResult.markdownText,
      sheetCount: xlsxResult.sheetCount,
      rowCount: xlsxResult.rowCount,
    };
  }

  if (parseRoute === 'image-description') {
    const imageResult = await parseImageToMarkdown({
      inputs3bucket: params.inputs3bucket,
      inputs3key: params.inputs3key,
    });

    return {
      parser: 'image-model',
      markdownText: imageResult.markdownText,
    };
  }

  const documentParseStrategy = resolveDocumentParseStrategy();
  logWithTimestamp(
    'INGEST',
    `Selected document parse strategy: ${documentParseStrategy}`,
  );

  if (documentParseStrategy === 'moterra-marker-server') {
    const markerResult = await parseWithMarkerServer({
      inputs3bucket: params.inputs3bucket,
      inputs3key: params.inputs3key,
    });

    logWithTimestamp(
      'INGEST',
      `Marker parsed document. jobId=${markerResult.jobId} images=${markerResult.imageCount}`,
    );

    return {
      parser: 'marker-server',
      markdownText: markerResult.markdownText,
      jobId: markerResult.jobId,
      imageCount: markerResult.imageCount,
    };
  }

  const bdaResult = await parseWithBda({
    inputs3bucket: params.inputs3bucket,
    inputs3key: params.inputs3key,
  });

  return {
    parser: 'bda',
    markdownText: bdaResult.combinedText,
    invocationArn: bdaResult.invocationArn,
    outputJsonS3Uri: bdaResult.outputJsonS3Uri,
    segmentCount: bdaResult.segmentCount,
    reusedExistingResult: bdaResult.reusedExistingResult,
  };
}

export async function parseAndIngestToOpenSearch(params: {
  inputs3bucket: string;
  inputs3key: string;
  knowledgeBaseId?: string;
  accessControl?: Partial<AccessControl>;
}): Promise<{
  knowledgeBaseId: string;
  parser:
    | 'existing-markdown'
    | 'bda'
    | 'marker-server'
    | 'image-model'
    | 'direct-text'
    | 'xlsx-local';
  reusedExistingParse: boolean;
  parsedMarkdownS3Uri: string;
  invocationArn?: string;
  outputJsonS3Uri?: string;
  markerJobId?: string;
  imageCount?: number;
  documentId: string;
  indexedChunks: number;
  embeddingDimension: number;
  segmentCount?: number;
}> {
  const knowledgeBaseId = params.knowledgeBaseId?.trim() || 'main';
  const accessControl = normalizeAccessControl(params.accessControl);

  const parseResult = await parseInputToMarkdown({
    inputs3bucket: params.inputs3bucket,
    inputs3key: params.inputs3key,
  });
  const canonicalMarkdownText = prepareTextForChunking(parseResult.markdownText);

  const parsedMarkdownTarget = buildParsedMarkdownTarget({
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
  });
  await writeTextToS3({
    bucketName: parsedMarkdownTarget.bucketName,
    keyName: parsedMarkdownTarget.keyName,
    bodyText: canonicalMarkdownText,
  });
  logWithTimestamp(
    'INGEST',
    `Saved parsed markdown: ${parsedMarkdownTarget.s3Uri}`,
  );

  const documentId = createDocumentIdFromStableSource({
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
    knowledgeBaseId,
  });
  logWithTimestamp('INGEST', `documentId=${documentId}`);

  const ingestResult = await ingestTextToOpenSearch({
    inputText: canonicalMarkdownText,
    inputTextAlreadyPrepared: true,
    documentId,
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
    knowledgeBaseId,
    parsedKey: parsedMarkdownTarget.keyName,
    accessControl,
  });

  return {
    knowledgeBaseId,
    parser: parseResult.parser,
    reusedExistingParse:
      parseResult.parser === 'bda' || parseResult.parser === 'existing-markdown'
        ? parseResult.reusedExistingResult
        : false,
    parsedMarkdownS3Uri: parsedMarkdownTarget.s3Uri,
    invocationArn:
      parseResult.parser === 'bda' ? parseResult.invocationArn : undefined,
    outputJsonS3Uri:
      parseResult.parser === 'bda' ? parseResult.outputJsonS3Uri : undefined,
    markerJobId:
      parseResult.parser === 'marker-server' ? parseResult.jobId : undefined,
    imageCount:
      parseResult.parser === 'marker-server' ? parseResult.imageCount : undefined,
    documentId,
    indexedChunks: ingestResult.indexedChunks,
    embeddingDimension: ingestResult.embeddingDimension,
    segmentCount:
      parseResult.parser === 'bda' ? parseResult.segmentCount : undefined,
  };
}

export const parseViaBdaAndIngestToOpenSearch = parseAndIngestToOpenSearch;
