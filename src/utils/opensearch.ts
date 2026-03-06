import { Client as OpenSearchClient } from '@opensearch-project/opensearch';

import { getOpenSearchClient } from '../clients';
import type { AccessControl, IngestedChunkDocument } from '../types';
import { requireEnv } from './env';

const MAX_BULK_CHUNKS = 800;

export async function ensureIndexExists(params: {
  openSearchClient?: OpenSearchClient;
  indexName?: string;
  embeddingDimension: number;
}): Promise<void> {
  const openSearchClient = params.openSearchClient ?? getOpenSearchClient();
  const indexName = params.indexName ?? requireEnv('OPENSEARCH_INDEX');
  const existsResponse = await openSearchClient.indices.exists({
    index: indexName,
  });

  const indexExists = Boolean(existsResponse.body);
  if (indexExists) return;

  await openSearchClient.indices.create({
    index: indexName,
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
          knowledgeBaseId: { type: 'keyword' },
          parsedKey: { type: 'keyword' },
          accessControl: {
            properties: {
              isPublic: { type: 'boolean' },
              allowedGroups: { type: 'keyword' },
              allowedUsers: { type: 'keyword' },
            },
          },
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
  openSearchClient?: OpenSearchClient;
  indexName?: string;
  chunkDocuments: IngestedChunkDocument[];
}): Promise<void> {
  const openSearchClient = params.openSearchClient ?? getOpenSearchClient();
  const indexName = params.indexName ?? requireEnv('OPENSEARCH_INDEX');

  for (
    let startIndex = 0;
    startIndex < params.chunkDocuments.length;
    startIndex += MAX_BULK_CHUNKS
  ) {
    const operations: Array<Record<string, unknown>> = [];
    const chunkBatch = params.chunkDocuments.slice(
      startIndex,
      startIndex + MAX_BULK_CHUNKS,
    );

    for (const chunkDocument of chunkBatch) {
      operations.push({
        index: {
          _index: indexName,
          _id: chunkDocument.chunkId,
        },
      });
      operations.push(chunkDocument);
    }

    const response = await openSearchClient.bulk({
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
}

export async function deleteChunksByDocumentId(params: {
  openSearchClient?: OpenSearchClient;
  indexName?: string;
  documentId: string;
}): Promise<number> {
  const openSearchClient = params.openSearchClient ?? getOpenSearchClient();
  const indexName = params.indexName ?? requireEnv('OPENSEARCH_INDEX');
  const response = await openSearchClient.deleteByQuery({
    index: indexName,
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

export async function updateAccessControlByDocumentId(params: {
  openSearchClient?: OpenSearchClient;
  indexName?: string;
  documentId: string;
  accessControl: AccessControl;
}): Promise<number> {
  const openSearchClient = params.openSearchClient ?? getOpenSearchClient();
  const indexName = params.indexName ?? requireEnv('OPENSEARCH_INDEX');
  const response = await openSearchClient.updateByQuery({
    index: indexName,
    refresh: true,
    conflicts: 'proceed',
    body: {
      query: {
        term: {
          documentId: params.documentId,
        },
      },
      script: {
        lang: 'painless',
        params: {
          accessControl: params.accessControl,
        },
        source: 'ctx._source.accessControl = params.accessControl;',
      },
    },
  });

  const body = response.body as { updated?: number } | { task?: string };
  if ('updated' in body && typeof body.updated === 'number') {
    return body.updated;
  }

  return 0;
}

export async function moveDocumentToKnowledgeBase(params: {
  openSearchClient?: OpenSearchClient;
  indexName?: string;
  fromDocumentId: string;
  toDocumentId: string;
  toKnowledgeBaseId: string;
}): Promise<number> {
  const openSearchClient = params.openSearchClient ?? getOpenSearchClient();
  const indexName = params.indexName ?? requireEnv('OPENSEARCH_INDEX');
  await deleteChunksByDocumentId({
    openSearchClient,
    indexName,
    documentId: params.toDocumentId,
  });

  const response = await openSearchClient.updateByQuery({
    index: indexName,
    refresh: true,
    conflicts: 'proceed',
    body: {
      query: {
        term: {
          documentId: params.fromDocumentId,
        },
      },
      script: {
        lang: 'painless',
        params: {
          toDocumentId: params.toDocumentId,
          toKnowledgeBaseId: params.toKnowledgeBaseId,
        },
        source:
          "ctx._source.documentId = params.toDocumentId; ctx._source.knowledgeBaseId = params.toKnowledgeBaseId; ctx._source.chunkId = params.toDocumentId + ':' + ctx._source.chunkIndex;",
      },
    },
  });

  const body = response.body as { updated?: number } | { task?: string };
  if ('updated' in body && typeof body.updated === 'number') {
    return body.updated;
  }

  return 0;
}
