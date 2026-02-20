import type { AccessControl } from './src/types';
import { optionalEnv } from './src/utils/env';
import 'dotenv/config';

export type QueueJobCommon = {
  correlationId: string;
  requestedAt: string;
};

export type IngestQueueIngestJob = QueueJobCommon & {
  kind: 'ingest';
  inputS3Uri: string;
  knowledgeBaseId?: string;
  accessControl?: AccessControl;
};

export type IngestQueueDeleteJob = QueueJobCommon & {
  kind: 'delete';
  inputS3Uri: string;
  knowledgeBaseId?: string;
};

export type IngestQueueUpdateAclJob = QueueJobCommon & {
  kind: 'updateAcl';
  inputS3Uri: string;
  knowledgeBaseId?: string;
  accessControl: AccessControl;
};

export type IngestQueueMoveKnowledgeBaseJob = QueueJobCommon & {
  kind: 'moveKnowledgeBase';
  inputS3Uri: string;
  fromKnowledgeBaseId?: string;
  toKnowledgeBaseId: string;
};

export type IngestQueueJob =
  | IngestQueueIngestJob
  | IngestQueueDeleteJob
  | IngestQueueUpdateAclJob
  | IngestQueueMoveKnowledgeBaseJob;

export type QueueJobResult = {
  kind: IngestQueueJob['kind'];
  status: 'completed';
  jobId: string;
  correlationId: string;
  knowledgeBaseId?: string;
  inputS3Uri: string;
  finishedAt: string;
  result: Record<string, unknown>;
};

export function getRedisUrl(): string {
  return optionalEnv('REDIS_URL') ?? 'redis://127.0.0.1:6379';
}

export function getIngestQueueName(): string {
  return optionalEnv('INGEST_QUEUE_NAME') ?? 'ingest-jobs';
}

export function getWorkerConcurrency(): number {
  const value = Number(optionalEnv('INGEST_WORKER_CONCURRENCY') ?? '2');
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 2;
}

export function getJobAttempts(): number {
  const value = Number(optionalEnv('INGEST_JOB_ATTEMPTS') ?? '3');
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 3;
}

export function getJobBackoffMs(): number {
  const value = Number(optionalEnv('INGEST_JOB_BACKOFF_MS') ?? '5000');
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 5000;
}

export function createRedisConnectionOptions(): {
  host: string;
  port: number;
  db: number;
  username?: string;
  password?: string;
  maxRetriesPerRequest: null;
} {
  const parsed = new URL(getRedisUrl());
  if (parsed.protocol !== 'redis:') {
    throw new Error(`Unsupported REDIS_URL protocol: ${parsed.protocol}`);
  }

  const dbPath = parsed.pathname.replace('/', '');
  const db = dbPath ? Number(dbPath) : 0;

  if (!Number.isFinite(db) || db < 0) {
    throw new Error(`Invalid REDIS_URL db index: ${getRedisUrl()}`);
  }

  return {
    host: parsed.hostname || '127.0.0.1',
    port: parsed.port ? Number(parsed.port) : 6379,
    db,
    username: parsed.username || undefined,
    password: parsed.password || undefined,
    maxRetriesPerRequest: null,
  };
}
