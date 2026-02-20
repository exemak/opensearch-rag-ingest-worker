import type { AccessControl } from '../types';
import { requireEnv } from '../utils/env';
import { createDocumentIdFromStableSource } from '../utils/ids';
import {
  deleteChunksByDocumentId,
  moveDocumentToKnowledgeBase,
  updateAccessControlByDocumentId,
} from '../utils/opensearch';

function resolveOpenSearch(params: {
  indexName?: string;
}): { indexName: string } {
  return {
    indexName: params.indexName ?? requireEnv('OPENSEARCH_INDEX'),
  };
}

export async function deleteDocumentBySource(params: {
  sourceBucket: string;
  sourceKey: string;
  knowledgeBaseId?: string;
  indexName?: string;
}): Promise<{ documentId: string; deletedChunks: number }> {
  const { indexName } = resolveOpenSearch(params);
  const knowledgeBaseId = params.knowledgeBaseId?.trim() || 'main';
  const documentId = createDocumentIdFromStableSource({
    sourceBucket: params.sourceBucket,
    sourceKey: params.sourceKey,
    knowledgeBaseId,
  });

  const deletedChunks = await deleteChunksByDocumentId({
    indexName,
    documentId,
  });

  return { documentId, deletedChunks };
}

export async function updateDocumentAclBySource(params: {
  sourceBucket: string;
  sourceKey: string;
  knowledgeBaseId?: string;
  accessControl: AccessControl;
  indexName?: string;
}): Promise<{ documentId: string; updatedChunks: number }> {
  const { indexName } = resolveOpenSearch(params);
  const knowledgeBaseId = params.knowledgeBaseId?.trim() || 'main';
  const documentId = createDocumentIdFromStableSource({
    sourceBucket: params.sourceBucket,
    sourceKey: params.sourceKey,
    knowledgeBaseId,
  });

  const updatedChunks = await updateAccessControlByDocumentId({
    indexName,
    documentId,
    accessControl: params.accessControl,
  });

  return { documentId, updatedChunks };
}

export async function moveDocumentBetweenKnowledgeBases(params: {
  sourceBucket: string;
  sourceKey: string;
  fromKnowledgeBaseId?: string;
  toKnowledgeBaseId: string;
  indexName?: string;
}): Promise<{
  fromDocumentId: string;
  toDocumentId: string;
  movedChunks: number;
}> {
  const { indexName } = resolveOpenSearch(params);
  const fromKnowledgeBaseId = params.fromKnowledgeBaseId?.trim() || 'main';
  const toKnowledgeBaseId = params.toKnowledgeBaseId.trim() || 'main';

  const fromDocumentId = createDocumentIdFromStableSource({
    sourceBucket: params.sourceBucket,
    sourceKey: params.sourceKey,
    knowledgeBaseId: fromKnowledgeBaseId,
  });
  const toDocumentId = createDocumentIdFromStableSource({
    sourceBucket: params.sourceBucket,
    sourceKey: params.sourceKey,
    knowledgeBaseId: toKnowledgeBaseId,
  });

  const movedChunks = await moveDocumentToKnowledgeBase({
    indexName,
    fromDocumentId,
    toDocumentId,
    toKnowledgeBaseId,
  });

  return {
    fromDocumentId,
    toDocumentId,
    movedChunks,
  };
}
