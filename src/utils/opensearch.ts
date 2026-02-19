import { Client as OpenSearchClient } from '@opensearch-project/opensearch';

import type { IngestedChunkDocument } from '../types';

export async function ensureIndexExists(params: {
  openSearchClient: OpenSearchClient;
  indexName: string;
  embeddingDimension: number;
}): Promise<void> {
  const existsResponse = await params.openSearchClient.indices.exists({
    index: params.indexName,
  });

  const indexExists = Boolean(existsResponse.body);
  if (indexExists) return;

  await params.openSearchClient.indices.create({
    index: params.indexName,
    body: {
      settings: {
        index: {
          knn: true,
        },
      },
      mappings: {
        properties: {
          chunkId: { type: 'keyword' },
          documentId: { type: 'keyword' },
          chunkIndex: { type: 'integer' },
          contentText: { type: 'text' },
          startChar: { type: 'integer' },
          endChar: { type: 'integer' },
          sourceBucket: { type: 'keyword' },
          sourceKey: { type: 'keyword' },
          segmentIndex: { type: 'integer' },
          segmentS3Uri: { type: 'keyword' },
          embedding: {
            type: 'knn_vector',
            dimension: params.embeddingDimension,
          },
        },
      },
    },
  });
}

export async function bulkIndexChunks(params: {
  openSearchClient: OpenSearchClient;
  indexName: string;
  chunkDocuments: IngestedChunkDocument[];
}): Promise<void> {
  const operations: Array<Record<string, unknown>> = [];

  for (const chunkDocument of params.chunkDocuments) {
    operations.push({
      index: {
        _index: params.indexName,
        _id: chunkDocument.chunkId,
      },
    });
    operations.push(chunkDocument);
  }

  const response = await params.openSearchClient.bulk({
    refresh: true,
    body: operations,
  });

  if (response.body?.errors) {
    const items = response.body.items ?? [];
    const failed = items.filter((item: any) => {
      const operation = item.index ?? item.create ?? item.update ?? item.delete;
      return operation?.error;
    });
    throw new Error(
      `Bulk indexing failed: ${JSON.stringify(failed.slice(0, 3))}`,
    );
  }
}

export async function deleteChunksByDocumentId(params: {
  openSearchClient: OpenSearchClient;
  indexName: string;
  documentId: string;
}): Promise<number> {
  const response = await params.openSearchClient.deleteByQuery({
    index: params.indexName,
    refresh: true,
    conflicts: 'proceed',
    body: {
      query: {
        term: {
          documentId: params.documentId,
        },
      },
    },
  });

  const body = response.body as { deleted?: number } | { task?: string };
  if ('deleted' in body && typeof body.deleted === 'number') {
    return body.deleted;
  }

  return 0;
}
