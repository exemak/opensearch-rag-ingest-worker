import { BedrockDataAutomationRuntimeClient } from '@aws-sdk/client-bedrock-data-automation-runtime';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { S3Client } from '@aws-sdk/client-s3';
import { Client as OpenSearchClient } from '@opensearch-project/opensearch';

import {
  createBedrockDataAutomationRuntimeClient,
  createBedrockRuntimeClient,
  createOpenSearchClient,
  createS3Client,
} from './clients';
import { ingestTextToOpenSearch } from './service/ingest-chunks';
import { parseWithBda } from './service/parse-with-bda';
import { optionalEnv } from './utils/env';
import { chooseParseRouteByKey } from './utils/file-routing';
import { createDocumentIdFromStableSource } from './utils/ids';
import { logWithTimestamp } from './utils/logging';
import { readTextFromS3, writeTextToS3 } from './utils/s3';
import { prepareTextForChunking } from './utils/text';

type ParseResult =
  | {
    parser: 'bda';
    markdownText: string;
    invocationArn: string;
    outputJsonS3Uri: string;
    segmentCount: number;
  }
  | {
    parser: 'direct-text';
    markdownText: string;
  };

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

async function parseInputToMarkdown(params: {
  inputs3bucket: string;
  inputs3key: string;
  bedrockDataAutomationRuntimeClient: BedrockDataAutomationRuntimeClient;
  s3Client: S3Client;
}): Promise<ParseResult> {
  const parseRoute = chooseParseRouteByKey(params.inputs3key);
  logWithTimestamp('INGEST', `Selected parse route: ${parseRoute}`);

  if (parseRoute === 'direct-text') {
    const text = await readTextFromS3({
      s3Client: params.s3Client,
      bucketName: params.inputs3bucket,
      keyName: params.inputs3key,
    });
    return {
      parser: 'direct-text',
      markdownText: text,
    };
  }

  const bdaResult = await parseWithBda({
    inputs3bucket: params.inputs3bucket,
    inputs3key: params.inputs3key,
    bedrockDataAutomationRuntimeClient: params.bedrockDataAutomationRuntimeClient,
    s3Client: params.s3Client,
  });

  return {
    parser: 'bda',
    markdownText: bdaResult.combinedText,
    invocationArn: bdaResult.invocationArn,
    outputJsonS3Uri: bdaResult.outputJsonS3Uri,
    segmentCount: bdaResult.segmentCount,
  };
}

export async function parseViaBdaAndIngestToOpenSearch(params: {
  inputs3bucket: string;
  inputs3key: string;
  knowledgeBaseId?: string;
  bedrockDataAutomationRuntimeClient?: BedrockDataAutomationRuntimeClient;
  s3Client?: S3Client;
  bedrockRuntimeClient?: BedrockRuntimeClient;
  openSearchClient?: OpenSearchClient;
}): Promise<{
  knowledgeBaseId: string;
  parser: 'bda' | 'direct-text';
  parsedMarkdownS3Uri: string;
  invocationArn?: string;
  outputJsonS3Uri?: string;
  documentId: string;
  indexedChunks: number;
  embeddingDimension: number;
  segmentCount?: number;
}> {
  const bedrockDataAutomationRuntimeClient =
    params.bedrockDataAutomationRuntimeClient ??
    createBedrockDataAutomationRuntimeClient();
  const s3Client = params.s3Client ?? createS3Client();
  const bedrockRuntimeClient =
    params.bedrockRuntimeClient ?? createBedrockRuntimeClient();
  const openSearchClient = params.openSearchClient ?? createOpenSearchClient();
  const knowledgeBaseId = params.knowledgeBaseId?.trim() || 'main';

  const parseResult = await parseInputToMarkdown({
    inputs3bucket: params.inputs3bucket,
    inputs3key: params.inputs3key,
    bedrockDataAutomationRuntimeClient,
    s3Client,
  });
  const canonicalMarkdownText = prepareTextForChunking(parseResult.markdownText);

  const parsedMarkdownTarget = buildParsedMarkdownTarget({
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
  });
  await writeTextToS3({
    s3Client,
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
    openSearchClient,
    bedrockRuntimeClient,
    documentId,
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
    knowledgeBaseId,
    parsedKey: parsedMarkdownTarget.keyName,
  });

  return {
    knowledgeBaseId,
    parser: parseResult.parser,
    parsedMarkdownS3Uri: parsedMarkdownTarget.s3Uri,
    invocationArn:
      parseResult.parser === 'bda' ? parseResult.invocationArn : undefined,
    outputJsonS3Uri:
      parseResult.parser === 'bda' ? parseResult.outputJsonS3Uri : undefined,
    documentId,
    indexedChunks: ingestResult.indexedChunks,
    embeddingDimension: ingestResult.embeddingDimension,
    segmentCount:
      parseResult.parser === 'bda' ? parseResult.segmentCount : undefined,
  };
}
