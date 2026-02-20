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
import { normalizeAccessControl } from './src/utils/access-control';
import { logWithTimestamp } from './src/utils/logging';

function parseCsvArg(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function readCliArgs(): IngestQueueJob {
  const args = process.argv.slice(2);
  const kind = args[0]?.trim();

  if (!kind) {
    throw new Error(
      'Usage: node dist/queue-cli.js <ingest|delete|updateAcl|moveKnowledgeBase> ...',
    );
  }

  if (kind === 'ingest') {
    const inputS3Uri = args[1]?.trim();
    const knowledgeBaseId =
      args[2]?.trim() || process.env.KNOWLEDGE_BASE_ID?.trim() || 'main';
    const isPublicArg = args[3]?.trim();
    const allowedUsersCsv = args[4]?.trim();
    const allowedGroupsCsv = args[5]?.trim();
    const correlationId = args[6]?.trim() || randomUUID();

    if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
      throw new Error(
        'Usage: node dist/queue-cli.js ingest s3://<input-bucket>/<input-key> [knowledgeBaseId] [isPublic] [allowedUsersCsv] [allowedGroupsCsv]',
      );
    }

    const isPublic =
      isPublicArg === undefined
        ? true
        : ['true', '1', 'yes'].includes(isPublicArg.toLowerCase());
    const accessControl = normalizeAccessControl({
      isPublic,
      allowedUsers: parseCsvArg(allowedUsersCsv),
      allowedGroups: parseCsvArg(allowedGroupsCsv),
    });

    return {
      correlationId,
      requestedAt: new Date().toISOString(),
      kind: 'ingest',
      inputS3Uri,
      knowledgeBaseId,
      accessControl,
    };
  }

  if (kind === 'delete') {
    const inputS3Uri = args[1]?.trim();
    const knowledgeBaseId =
      args[2]?.trim() || process.env.KNOWLEDGE_BASE_ID?.trim() || 'main';
    const correlationId = args[3]?.trim() || randomUUID();

    if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
      throw new Error(
        'Usage: node dist/queue-cli.js delete s3://<input-bucket>/<input-key> [knowledgeBaseId]',
      );
    }

    return {
      correlationId,
      requestedAt: new Date().toISOString(),
      kind: 'delete',
      inputS3Uri,
      knowledgeBaseId,
    };
  }

  if (kind === 'updateAcl') {
    const inputS3Uri = args[1]?.trim();
    const knowledgeBaseId =
      args[2]?.trim() || process.env.KNOWLEDGE_BASE_ID?.trim() || 'main';
    const isPublicArg = args[3]?.trim();
    const allowedUsersCsv = args[4]?.trim();
    const allowedGroupsCsv = args[5]?.trim();
    const correlationId = args[6]?.trim() || randomUUID();

    if (!inputS3Uri || !inputS3Uri.startsWith('s3://') || isPublicArg === undefined) {
      throw new Error(
        'Usage: node dist/queue-cli.js updateAcl s3://<input-bucket>/<input-key> [knowledgeBaseId] <isPublic> [allowedUsersCsv] [allowedGroupsCsv]',
      );
    }

    const accessControl = normalizeAccessControl({
      isPublic: ['true', '1', 'yes'].includes(isPublicArg.toLowerCase()),
      allowedUsers: parseCsvArg(allowedUsersCsv),
      allowedGroups: parseCsvArg(allowedGroupsCsv),
    });

    return {
      correlationId,
      requestedAt: new Date().toISOString(),
      kind: 'updateAcl',
      inputS3Uri,
      knowledgeBaseId,
      accessControl,
    };
  }

  if (kind === 'moveKnowledgeBase') {
    const inputS3Uri = args[1]?.trim();
    const fromKnowledgeBaseId =
      args[2]?.trim() || process.env.KNOWLEDGE_BASE_ID?.trim() || 'main';
    const toKnowledgeBaseId = args[3]?.trim();
    const correlationId = args[4]?.trim() || randomUUID();

    if (
      !inputS3Uri ||
      !inputS3Uri.startsWith('s3://') ||
      !toKnowledgeBaseId ||
      toKnowledgeBaseId.length === 0
    ) {
      throw new Error(
        'Usage: node dist/queue-cli.js moveKnowledgeBase s3://<input-bucket>/<input-key> [fromKnowledgeBaseId] <toKnowledgeBaseId>',
      );
    }

    return {
      correlationId,
      requestedAt: new Date().toISOString(),
      kind: 'moveKnowledgeBase',
      inputS3Uri,
      fromKnowledgeBaseId,
      toKnowledgeBaseId,
    };
  }

  throw new Error(
    `Unknown command: ${kind}. Expected one of: ingest, delete, updateAcl, moveKnowledgeBase`,
  );
}

async function main(): Promise<void> {
  const jobPayload = readCliArgs();
  const queueName = getIngestQueueName();
  const attempts = getJobAttempts();
  const backoffMs = getJobBackoffMs();
  const connection = createRedisConnectionOptions();
  const queue = new Queue<IngestQueueJob, unknown, string>(queueName, {
    connection,
  });

  const job = await queue.add(jobPayload.kind, jobPayload, {
    jobId: randomUUID(),
    attempts,
    backoff: { type: 'exponential', delay: backoffMs },
    removeOnComplete: 100,
    removeOnFail: 1000,
  });

  logWithTimestamp(
    'QUEUE-CLI',
    `Enqueued jobId=${job.id} queue=${queueName} attempts=${attempts} kind=${jobPayload.kind} correlationId=${jobPayload.correlationId}`,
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
