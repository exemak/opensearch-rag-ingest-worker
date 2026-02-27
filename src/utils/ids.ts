import { createHash } from 'crypto';

export function createDocumentIdFromStableSource(params: {
  sourceBucket: string;
  sourceKey: string;
  knowledgeBaseId?: string;
}): string {
  const knowledgeBaseId = params.knowledgeBaseId?.trim() || 'main';
  const sourceStableText = `path_s3://${params.sourceBucket}/${params.sourceKey}_kbId_${knowledgeBaseId}`;
  const sourceHash = createHash('sha256')
    .update(sourceStableText)
    .digest('hex')
    .slice(0, 16);

  return `doc_${sourceHash}`;
}

export function createChunkId(documentId: string, chunkIndex: number): string {
  return `${documentId}:${chunkIndex}`;
}
