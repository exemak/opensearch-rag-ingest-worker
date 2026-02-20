import 'dotenv/config';

import { Worker } from 'bullmq';

import { parseViaBdaAndIngestToOpenSearch } from './src/ingest';
import {
  deleteDocumentBySource,
  moveDocumentBetweenKnowledgeBases,
  updateDocumentAclBySource,
} from './src/service/document-ops';
import {
  createRedisConnectionOptions,
  getIngestQueueName,
  getWorkerConcurrency,
  type IngestQueueJob,
  type QueueJobResult,
} from './queue-config';
import { logWithTimestamp } from './src/utils/logging';
import { parseS3Uri } from './src/utils/s3';

async function main(): Promise<void> {
  const connection = createRedisConnectionOptions();
  const queueName = getIngestQueueName();
  const workerConcurrency = getWorkerConcurrency();

  const worker = new Worker<IngestQueueJob, QueueJobResult, string>(
    queueName,
    async (job) => {
      const inputS3Uri = job.data.inputS3Uri?.trim();
      const correlationId = job.data.correlationId?.trim() || `job-${job.id}`;

      if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
        throw new Error(`Invalid inputS3Uri: ${inputS3Uri}`);
      }

      const { bucketName: inputBucketName, keyPrefix: inputObjectKey } =
        parseS3Uri(inputS3Uri);

      if (!inputObjectKey || inputObjectKey.trim().length === 0) {
        throw new Error(`Input S3 URI must include object key: ${inputS3Uri}`);
      }

      await job.updateProgress({
        stage: 'received',
        correlationId,
        kind: job.data.kind,
      });

      logWithTimestamp(
        'QUEUE-SERVER',
        `Start jobId=${job.id} attempt=${job.attemptsStarted} input=${inputS3Uri} kind=${job.data.kind} correlationId=${correlationId}`,
      );
      await job.updateProgress({
        stage: 'processing',
        correlationId,
        kind: job.data.kind,
      });

      if (job.data.kind === 'ingest') {
        const knowledgeBaseId = job.data.knowledgeBaseId?.trim() || 'main';
        const operationResult = await parseViaBdaAndIngestToOpenSearch({
          inputs3bucket: inputBucketName,
          inputs3key: inputObjectKey,
          knowledgeBaseId,
          accessControl: job.data.accessControl,
        });
        logWithTimestamp(
          'QUEUE-SERVER',
          `Done jobId=${job.id} operation=ingest documentId=${operationResult.documentId} indexedChunks=${operationResult.indexedChunks} correlationId=${correlationId}`,
        );
        const result: QueueJobResult = {
          kind: job.data.kind,
          status: 'completed',
          jobId: String(job.id),
          correlationId,
          knowledgeBaseId,
          inputS3Uri,
          finishedAt: new Date().toISOString(),
          result: operationResult as unknown as Record<string, unknown>,
        };
        await job.updateProgress({ stage: 'completed', correlationId, kind: job.data.kind });
        return result;
      }

      if (job.data.kind === 'delete') {
        const operationResult = await deleteDocumentBySource({
          sourceBucket: inputBucketName,
          sourceKey: inputObjectKey,
          knowledgeBaseId: job.data.knowledgeBaseId,
        });
        logWithTimestamp(
          'QUEUE-SERVER',
          `Done jobId=${job.id} operation=delete documentId=${operationResult.documentId} deletedChunks=${operationResult.deletedChunks} correlationId=${correlationId}`,
        );
        const result: QueueJobResult = {
          kind: job.data.kind,
          status: 'completed',
          jobId: String(job.id),
          correlationId,
          knowledgeBaseId: job.data.knowledgeBaseId?.trim() || 'main',
          inputS3Uri,
          finishedAt: new Date().toISOString(),
          result: operationResult as unknown as Record<string, unknown>,
        };
        await job.updateProgress({ stage: 'completed', correlationId, kind: job.data.kind });
        return result;
      }

      if (job.data.kind === 'updateAcl') {
        const operationResult = await updateDocumentAclBySource({
          sourceBucket: inputBucketName,
          sourceKey: inputObjectKey,
          knowledgeBaseId: job.data.knowledgeBaseId,
          accessControl: job.data.accessControl,
        });
        logWithTimestamp(
          'QUEUE-SERVER',
          `Done jobId=${job.id} operation=updateAcl documentId=${operationResult.documentId} updatedChunks=${operationResult.updatedChunks} correlationId=${correlationId}`,
        );
        const result: QueueJobResult = {
          kind: job.data.kind,
          status: 'completed',
          jobId: String(job.id),
          correlationId,
          knowledgeBaseId: job.data.knowledgeBaseId?.trim() || 'main',
          inputS3Uri,
          finishedAt: new Date().toISOString(),
          result: operationResult as unknown as Record<string, unknown>,
        };
        await job.updateProgress({ stage: 'completed', correlationId, kind: job.data.kind });
        return result;
      }

      if (job.data.kind === 'moveKnowledgeBase') {
        const operationResult = await moveDocumentBetweenKnowledgeBases({
          sourceBucket: inputBucketName,
          sourceKey: inputObjectKey,
          fromKnowledgeBaseId: job.data.fromKnowledgeBaseId,
          toKnowledgeBaseId: job.data.toKnowledgeBaseId,
        });
        logWithTimestamp(
          'QUEUE-SERVER',
          `Done jobId=${job.id} operation=moveKnowledgeBase fromDocumentId=${operationResult.fromDocumentId} toDocumentId=${operationResult.toDocumentId} movedChunks=${operationResult.movedChunks} correlationId=${correlationId}`,
        );
        const result: QueueJobResult = {
          kind: job.data.kind,
          status: 'completed',
          jobId: String(job.id),
          correlationId,
          knowledgeBaseId: job.data.toKnowledgeBaseId,
          inputS3Uri,
          finishedAt: new Date().toISOString(),
          result: operationResult as unknown as Record<string, unknown>,
        };
        await job.updateProgress({ stage: 'completed', correlationId, kind: job.data.kind });
        return result;
      }

      throw new Error(`Unsupported job kind: ${(job.data as any).kind}`);
    },
    {
      connection,
      concurrency: workerConcurrency,
    },
  );

  worker.on('completed', (job) => {
    logWithTimestamp(
      'QUEUE-SERVER',
      `Completed jobId=${job.id} attemptsMade=${job.attemptsMade}`,
    );
  });

  worker.on('failed', (job, error) => {
    logWithTimestamp(
      'QUEUE-SERVER',
      `Failed jobId=${job?.id ?? 'unknown'} attemptsMade=${job?.attemptsMade ?? 0}: ${error.message}`,
    );
  });

  worker.on('error', (error) => {
    logWithTimestamp('QUEUE-SERVER', `Worker error: ${error.message}`);
  });

  logWithTimestamp(
    'QUEUE-SERVER',
    `Listening BullMQ queue=${queueName} concurrency=${workerConcurrency}`,
  );

  const shutdown = async (): Promise<void> => {
    logWithTimestamp('QUEUE-SERVER', 'Shutdown signal received');
    await worker.close();
    logWithTimestamp('QUEUE-SERVER', 'Stopped');
  };

  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });
}

main().catch((error) => {
  logWithTimestamp(
    'QUEUE-SERVER',
    `Fatal error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
