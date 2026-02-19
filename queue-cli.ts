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

function readCliArgs(): { inputS3Uri: string; outputS3Uri: string } {
  const args = process.argv.slice(2);

  const inputS3Uri = args[0]?.trim();
  const outputS3Uri =
    args[1]?.trim() || process.env.BDA_OUTPUT_S3_URI?.trim() || '';

  if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
    throw new Error(
      'Usage: node dist/queue-cli.js s3://<input-bucket>/<input-key> [s3://<output-bucket>/<output-prefix>]',
    );
  }

  if (!outputS3Uri || !outputS3Uri.startsWith('s3://')) {
    throw new Error(
      'Missing output S3 URI. Pass second arg or set BDA_OUTPUT_S3_URI=s3://<bucket>/<prefix>',
    );
  }

  return { inputS3Uri, outputS3Uri };
}

async function main(): Promise<void> {
  const { inputS3Uri, outputS3Uri } = readCliArgs();
  const queueName = getIngestQueueName();
  const attempts = getJobAttempts();
  const backoffMs = getJobBackoffMs();
  const connection = createRedisConnectionOptions();
  const queue = new Queue<IngestQueueJob, unknown, string>(queueName, {
    connection,
  });

  const jobPayload: IngestQueueJob = {
    inputS3Uri,
    outputS3Uri,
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
    `Enqueued jobId=${job.id} queue=${queueName} attempts=${attempts} input=${inputS3Uri}`,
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
