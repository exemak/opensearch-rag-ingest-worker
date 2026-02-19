import 'dotenv/config';

import { Worker } from 'bullmq';

import { parseViaBdaAndIngestToOpenSearch } from './src/ingest';
import {
  createRedisConnectionOptions,
  getIngestQueueName,
  getWorkerConcurrency,
  type IngestQueueJob,
} from './queue-config';
import { logWithTimestamp } from './src/utils/logging';
import { parseS3Uri } from './src/utils/s3';

async function main(): Promise<void> {
  const connection = createRedisConnectionOptions();
  const queueName = getIngestQueueName();
  const workerConcurrency = getWorkerConcurrency();

  const worker = new Worker<IngestQueueJob, unknown, string>(
    queueName,
    async (job) => {
      const inputS3Uri = job.data.inputS3Uri?.trim();
      const outputS3Uri = job.data.outputS3Uri?.trim();

      if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
        throw new Error(`Invalid inputS3Uri: ${inputS3Uri}`);
      }
      if (!outputS3Uri || !outputS3Uri.startsWith('s3://')) {
        throw new Error(`Invalid outputS3Uri: ${outputS3Uri}`);
      }

      const { bucketName: inputBucketName, keyPrefix: inputObjectKey } =
        parseS3Uri(inputS3Uri);
      const { bucketName: outputBucketName, keyPrefix: outputKeyPrefix } =
        parseS3Uri(outputS3Uri);

      if (!inputObjectKey || inputObjectKey.trim().length === 0) {
        throw new Error(`Input S3 URI must include object key: ${inputS3Uri}`);
      }

      logWithTimestamp(
        'QUEUE-SERVER',
        `Start jobId=${job.id} attempt=${job.attemptsStarted} input=${inputS3Uri}`,
      );

      const result = await parseViaBdaAndIngestToOpenSearch({
        inputs3bucket: inputBucketName,
        inputs3key: inputObjectKey,
        outputs3bucket: outputBucketName,
        outputs3uri: outputKeyPrefix,
      });

      logWithTimestamp(
        'QUEUE-SERVER',
        `Done jobId=${job.id} documentId=${result.documentId} indexedChunks=${result.indexedChunks}`,
      );

      return result;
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
