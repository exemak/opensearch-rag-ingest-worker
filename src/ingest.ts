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
import { createDocumentIdFromStableSource } from './utils/ids';
import { logWithTimestamp } from './utils/logging';

export async function parseViaBdaAndIngestToOpenSearch(params: {
  inputs3bucket: string;
  inputs3key: string;
  outputs3bucket: string;
  outputs3uri: string;
  bedrockDataAutomationRuntimeClient?: BedrockDataAutomationRuntimeClient;
  s3Client?: S3Client;
  bedrockRuntimeClient?: BedrockRuntimeClient;
  openSearchClient?: OpenSearchClient;
}): Promise<{
  invocationArn: string;
  outputJsonS3Uri: string;
  documentId: string;
  indexedChunks: number;
  embeddingDimension: number;
  segmentCount: number;
}> {
  const bedrockDataAutomationRuntimeClient =
    params.bedrockDataAutomationRuntimeClient ??
    createBedrockDataAutomationRuntimeClient();
  const s3Client = params.s3Client ?? createS3Client();
  const bedrockRuntimeClient =
    params.bedrockRuntimeClient ?? createBedrockRuntimeClient();
  const openSearchClient = params.openSearchClient ?? createOpenSearchClient();

  const parseResult = await parseWithBda({
    inputs3bucket: params.inputs3bucket,
    inputs3key: params.inputs3key,
    outputs3bucket: params.outputs3bucket,
    outputs3uri: params.outputs3uri,
    bedrockDataAutomationRuntimeClient,
    s3Client,
  });

  const documentId = createDocumentIdFromStableSource({
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
  });
  logWithTimestamp('INGEST', `documentId=${documentId}`);

  const ingestResult = await ingestTextToOpenSearch({
    inputText: parseResult.combinedText,
    openSearchClient,
    bedrockRuntimeClient,
    documentId,
    sourceBucket: params.inputs3bucket,
    sourceKey: params.inputs3key,
  });

  return {
    invocationArn: parseResult.invocationArn,
    outputJsonS3Uri: parseResult.outputJsonS3Uri,
    documentId,
    indexedChunks: ingestResult.indexedChunks,
    embeddingDimension: ingestResult.embeddingDimension,
    segmentCount: parseResult.segmentCount,
  };
}
