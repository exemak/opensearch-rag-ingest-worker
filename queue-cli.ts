import 'dotenv/config';

import { randomUUID } from 'crypto';

import { Queue } from 'bullmq';

import {
  createRedisConnectionOptions,
  getIngestQueueName,
  getJobAttempts,
  getJobBackoffMs,
  type IngestQueueJob,
} from './queue-config';
import { logWithTimestamp } from './src/utils/logging';

function readCliArgs(): { inputS3Uri: string; knowledgeBaseId: string } {
  const args = process.argv.slice(2);

  const inputS3Uri = args[0]?.trim();
  const knowledgeBaseId =
    args[1]?.trim() || process.env.KNOWLEDGE_BASE_ID?.trim() || 'main';

  if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
    throw new Error(
      'Usage: node dist/queue-cli.js s3://<input-bucket>/<input-key> [knowledgeBaseId]',
    );
  }

  return { inputS3Uri, knowledgeBaseId };
}

async function main(): Promise<void> {
  const { inputS3Uri, knowledgeBaseId } = readCliArgs();
  const queueName = getIngestQueueName();
  const attempts = getJobAttempts();
  const backoffMs = getJobBackoffMs();
  const connection = createRedisConnectionOptions();
  const queue = new Queue<IngestQueueJob, unknown, string>(queueName, {
    connection,
  });

  const jobPayload: IngestQueueJob = {
    inputS3Uri,
    knowledgeBaseId,
  };

  const job = await queue.add('ingest', jobPayload, {
    jobId: randomUUID(),
    attempts,
    backoff: { type: 'exponential', delay: backoffMs },
    removeOnComplete: 100,
    removeOnFail: 1000,
  });

  logWithTimestamp(
    'QUEUE-CLI',
    `Enqueued jobId=${job.id} queue=${queueName} attempts=${attempts} input=${inputS3Uri} knowledgeBaseId=${knowledgeBaseId}`,
  );

  await queue.close();
}

main().catch((error) => {
  logWithTimestamp(
    'QUEUE-CLI',
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
