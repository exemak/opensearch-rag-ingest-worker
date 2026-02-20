import { createHash } from 'crypto';

export function createDocumentIdFromStableSource(params: {
  sourceBucket: string;
  sourceKey: string;
  knowledgeBaseId?: string;
}): string {
  const knowledgeBaseId = params.knowledgeBaseId?.trim() || 'main';
  const stableText = `kb:${knowledgeBaseId}|s3://${params.sourceBucket}/${params.sourceKey}`;
  const hash = createHash('sha256').update(stableText).digest('hex').slice(0, 24);
  return `doc_${hash}`;
}

export function createChunkId(documentId: string, chunkIndex: number): string {
  return `${documentId}:${chunkIndex}`;
}
