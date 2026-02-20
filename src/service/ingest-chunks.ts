import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { Client as OpenSearchClient } from '@opensearch-project/opensearch';

import { embedManyInParallel } from '../embeddings';
import type { IngestedChunkDocument } from '../types';
import { createChunkId } from '../utils/ids';
import { splitTextToChunks, estimateStartOffsetsBySearch } from '../utils/chunking';
import { logWithTimestamp } from '../utils/logging';
import {
  bulkIndexChunks,
  deleteChunksByDocumentId,
  ensureIndexExists,
} from '../utils/opensearch';
import { optionalEnv, requireEnv } from '../utils/env';

export async function ingestTextToOpenSearch(params: {
  inputText: string;
  openSearchClient: OpenSearchClient;
  bedrockRuntimeClient: BedrockRuntimeClient;
  indexName?: string;
  documentId: string;
  sourceBucket: string;
  sourceKey: string;
  knowledgeBaseId: string;
  parsedKey?: string;
  inputTextAlreadyPrepared?: boolean;
}): Promise<{
  indexedChunks: number;
  embeddingDimension: number;
}> {
  const indexName = params.indexName ?? requireEnv('OPENSEARCH_INDEX');
  const embeddingModelId = optionalEnv('BEDROCK_EMBEDDING_MODEL_ID');
  const concurrency = Number(optionalEnv('EMBEDDING_CONCURRENCY') ?? '30');

  logWithTimestamp('INGEST', `Ingest started documentId=${params.documentId}`);
  logWithTimestamp('INGEST', `Source: s3://${params.sourceBucket}/${params.sourceKey}`);
  logWithTimestamp('INGEST', `Knowledge base: ${params.knowledgeBaseId}`);
  if (params.parsedKey) {
    logWithTimestamp('INGEST', `Parsed file key: ${params.parsedKey}`);
  }

  const { cleanedText, chunkTexts } = await splitTextToChunks({
    inputText: params.inputText,
    inputTextAlreadyPrepared: params.inputTextAlreadyPrepared,
  });

  if (chunkTexts.length === 0) {
    throw new Error('Nothing to ingest: produced zero chunks');
  }

  const offsets = estimateStartOffsetsBySearch(cleanedText, chunkTexts);
  logWithTimestamp('INGEST', `Text split into ${chunkTexts.length} chunks`);
  for (let chunkIndex = 0; chunkIndex < chunkTexts.length; chunkIndex += 1) {
    const [startChar, endChar] = offsets[chunkIndex];
    const chunkText = chunkTexts[chunkIndex];
    const chunkId = createChunkId(params.documentId, chunkIndex);
    logWithTimestamp(
      'INGEST',
      `Chunk #${chunkIndex}: chunkId=${chunkId}, [${startChar}, ${endChar}), length=${chunkText.length}\n${chunkText}`,
    );
  }

  const embeddings = await embedManyInParallel({
    bedrockRuntimeClient: params.bedrockRuntimeClient,
    texts: chunkTexts,
    concurrency: Number.isFinite(concurrency) && concurrency > 0 ? concurrency : 30,
    modelId: embeddingModelId,
  });

  const embeddingDimension = embeddings[0]?.length ?? 0;
  if (embeddingDimension === 0) {
    throw new Error('Embedding dimension could not be determined');
  }

  await ensureIndexExists({
    openSearchClient: params.openSearchClient,
    indexName,
    embeddingDimension,
  });

  const deletedChunks = await deleteChunksByDocumentId({
    openSearchClient: params.openSearchClient,
    indexName,
    documentId: params.documentId,
  });
  logWithTimestamp(
    'INGEST',
    `Deleted old chunks for documentId=${params.documentId}: ${deletedChunks}`,
  );

  const chunkDocuments: IngestedChunkDocument[] = chunkTexts.map(
    (chunkText, chunkIndex) => {
      const [startChar, endChar] = offsets[chunkIndex];
      return {
        chunkId: createChunkId(params.documentId, chunkIndex),
        documentId: params.documentId,
        chunkIndex,
        contentText: chunkText,
        startChar,
        endChar,
        embedding: embeddings[chunkIndex],
        sourceBucket: params.sourceBucket,
        sourceKey: params.sourceKey,
        knowledgeBaseId: params.knowledgeBaseId,
        parsedKey: params.parsedKey,
      };
    },
  );

  await bulkIndexChunks({
    openSearchClient: params.openSearchClient,
    indexName,
    chunkDocuments,
  });

  logWithTimestamp(
    'INGEST',
    `Indexed chunks: ${chunkDocuments.length}. embeddingDimension=${embeddingDimension}`,
  );

  return {
    indexedChunks: chunkDocuments.length,
    embeddingDimension,
  };
}
