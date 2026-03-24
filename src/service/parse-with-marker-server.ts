import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { describeImageWithClaude } from './describe-images-with-claude';
import type {
  MarkerServerImageArtifact,
  MarkerServerJobStatus,
  MarkerServerJobView,
} from '../types';
import { optionalEnv, requireEnv } from '../utils/env';
import { logWithTimestamp } from '../utils/logging';
import { readBufferFromS3 } from '../utils/s3';

const FINAL_MARKER_STATUSES = new Set<MarkerServerJobStatus>([
  'completed',
  'failed',
  'expired',
]);

type MarkdownImageReference = {
  original: string;
  imageName: string;
};

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function resolvePositiveInteger(value: string | undefined, fallback: number): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getMarkerServerBaseUrl(): string {
  const baseUrl = requireEnv('MOTERRA_MARKER_SERVER_URL').trim();
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

function buildMarkerUrl(baseUrl: string, relativePath: string): string {
  return new URL(relativePath.replace(/^\/+/, ''), baseUrl).toString();
}

async function readResponseText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}

async function assertOk(response: Response, context: string): Promise<void> {
  if (response.ok) {
    return;
  }
  const responseText = await readResponseText(response);
  throw new Error(
    `${context} failed: status=${response.status} statusText=${response.statusText} body=${responseText.slice(0, 500)}`,
  );
}

async function fetchJson<T>(url: string, init: RequestInit | undefined, context: string): Promise<T> {
  const response = await fetch(url, init);
  await assertOk(response, context);
  return (await response.json()) as T;
}

async function ensureMarkerServerHealthy(baseUrl: string): Promise<void> {
  const healthUrl = buildMarkerUrl(baseUrl, 'healthz');
  const response = await fetch(healthUrl);
  await assertOk(response, 'Marker health check');
}

async function createMarkerJob(params: {
  baseUrl: string;
  sourceBuffer: Buffer;
  fileName: string;
}): Promise<MarkerServerJobView> {
  const formData = new FormData();
  const fileBytes = Uint8Array.from(params.sourceBuffer);
  formData.append('file', new Blob([fileBytes]), params.fileName);

  return await fetchJson<MarkerServerJobView>(
    buildMarkerUrl(params.baseUrl, 'jobs'),
    {
      method: 'POST',
      body: formData,
    },
    'Marker job creation',
  );
}

async function readMarkerJob(params: {
  baseUrl: string;
  jobId: string;
}): Promise<MarkerServerJobView> {
  return await fetchJson<MarkerServerJobView>(
    buildMarkerUrl(params.baseUrl, `jobs/${params.jobId}`),
    undefined,
    `Marker job status jobId=${params.jobId}`,
  );
}

async function waitForMarkerJob(params: {
  baseUrl: string;
  jobId: string;
}): Promise<MarkerServerJobView> {
  const pollIntervalMs = resolvePositiveInteger(
    optionalEnv('MOTERRA_MARKER_SERVER_POLL_INTERVAL_MS'),
    1000,
  );
  const timeoutMs = resolvePositiveInteger(
    optionalEnv('MOTERRA_MARKER_SERVER_TIMEOUT_MS'),
    30 * 60 * 1000,
  );
  const startedAt = Date.now();
  let lastStatus: MarkerServerJobStatus | null = null;

  while (Date.now() - startedAt < timeoutMs) {
    const job = await readMarkerJob({
      baseUrl: params.baseUrl,
      jobId: params.jobId,
    });

    if (job.status !== lastStatus) {
      logWithTimestamp(
        'MARKER',
        `Job status changed. jobId=${params.jobId} status=${job.status}`,
      );
      lastStatus = job.status;
    }

    if (FINAL_MARKER_STATUSES.has(job.status)) {
      return job;
    }

    await sleep(pollIntervalMs);
  }

  throw new Error(
    `Marker job polling timed out. jobId=${params.jobId} timeoutMs=${timeoutMs}`,
  );
}

async function downloadMarkerMarkdown(params: {
  baseUrl: string;
  jobId: string;
}): Promise<string> {
  const response = await fetch(buildMarkerUrl(params.baseUrl, `jobs/${params.jobId}/markdown`));
  await assertOk(response, `Marker markdown download jobId=${params.jobId}`);
  return await response.text();
}

function extractImageNameFromReference(rawReference: string): string {
  const trimmedReference = rawReference.trim().replace(/^<|>$/g, '');
  const pathPart = trimmedReference.split(/\s+/)[0] ?? trimmedReference;
  return path.posix.basename(pathPart);
}

function collectMarkdownImageReferences(markdownText: string): MarkdownImageReference[] {
  const references: MarkdownImageReference[] = [];
  const pattern = /!\[[^\]]*]\(([^)]+)\)/g;

  for (const match of markdownText.matchAll(pattern)) {
    const original = match[0];
    const rawReference = match[1];
    if (!original || !rawReference) {
      continue;
    }

    const imageName = extractImageNameFromReference(rawReference);
    if (!imageName) {
      continue;
    }

    references.push({ original, imageName });
  }

  return references;
}

function replaceMarkdownImageReferences(params: {
  markdownText: string;
  descriptionsByImageName: Map<string, string>;
}): string {
  return params.markdownText.replace(
    /!\[[^\]]*]\(([^)]+)\)/g,
    (original: string, rawReference: string) => {
      const imageName = extractImageNameFromReference(rawReference);
      const description = params.descriptionsByImageName.get(imageName);
      return description ? `[Image description: ${description}]` : original;
    },
  );
}

async function downloadMarkerImageToFile(params: {
  baseUrl: string;
  jobId: string;
  image: MarkerServerImageArtifact;
  directoryPath: string;
}): Promise<string> {
  const response = await fetch(
    buildMarkerUrl(
      params.baseUrl,
      `jobs/${params.jobId}/images/${encodeURIComponent(params.image.name)}`,
    ),
  );
  await assertOk(
    response,
    `Marker image download jobId=${params.jobId} image=${params.image.name}`,
  );

  const imageBytes = Buffer.from(await response.arrayBuffer());
  const filePath = path.join(params.directoryPath, params.image.name);
  await fs.writeFile(filePath, imageBytes);
  return filePath;
}

async function inlineMarkerImageDescriptions(params: {
  baseUrl: string;
  jobId: string;
  markdownText: string;
  images: MarkerServerImageArtifact[];
}): Promise<string> {
  const references = collectMarkdownImageReferences(params.markdownText);
  if (references.length === 0 || params.images.length === 0) {
    return params.markdownText;
  }

  const imagesByName = new Map(params.images.map((image) => [image.name, image]));
  const referencedImageNames = new Set(references.map((reference) => reference.imageName));
  const imageNamesToDescribe = params.images.map((image) => image.name);

  if (
    Array.from(referencedImageNames).every(
      (imageName) => !imagesByName.has(imageName),
    )
  ) {
    return params.markdownText;
  }

  const tempDirectoryPath = await fs.mkdtemp(
    path.join(os.tmpdir(), 'moterra-marker-images-'),
  );

  try {
    const descriptionsByImageName = new Map<string, string>();

    for (const imageName of imageNamesToDescribe) {
      const image = imagesByName.get(imageName);
      if (!image) {
        continue;
      }

      try {
        const localFilePath = await downloadMarkerImageToFile({
          baseUrl: params.baseUrl,
          jobId: params.jobId,
          image,
          directoryPath: tempDirectoryPath,
        });
        const localImageBytes = await fs.readFile(localFilePath);
        const description = await describeImageWithClaude({
          imageBytes: localImageBytes,
          fileName: image.name,
        });
        descriptionsByImageName.set(image.name, description);
      } catch (error) {
        logWithTimestamp(
          'MARKER',
          `Skipping image description after error. jobId=${params.jobId} image=${image.name} reason=${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return replaceMarkdownImageReferences({
      markdownText: params.markdownText,
      descriptionsByImageName,
    });
  } finally {
    await fs.rm(tempDirectoryPath, { recursive: true, force: true });
  }
}

export async function parseWithMarkerServer(params: {
  inputs3bucket: string;
  inputs3key: string;
}): Promise<{
  markdownText: string;
  jobId: string;
  imageCount: number;
}> {
  const baseUrl = getMarkerServerBaseUrl();
  const inputS3Uri = `s3://${params.inputs3bucket}/${params.inputs3key}`;
  const sourceBuffer = await readBufferFromS3({
    bucketName: params.inputs3bucket,
    keyName: params.inputs3key,
  });
  const fileName = path.basename(params.inputs3key);

  logWithTimestamp('MARKER', `Marker parsing started. input=${inputS3Uri}`);
  await ensureMarkerServerHealthy(baseUrl);

  const createdJob = await createMarkerJob({
    baseUrl,
    sourceBuffer,
    fileName,
  });

  logWithTimestamp(
    'MARKER',
    `Marker job created. jobId=${createdJob.job_id} status=${createdJob.status}`,
  );

  const finalJob = await waitForMarkerJob({
    baseUrl,
    jobId: createdJob.job_id,
  });

  if (finalJob.status === 'failed') {
    throw new Error(
      `Marker job failed. jobId=${finalJob.job_id} error=${finalJob.error ?? 'Unknown error'}`,
    );
  }

  if (finalJob.status === 'expired') {
    throw new Error(`Marker job expired before result download. jobId=${finalJob.job_id}`);
  }

  if (finalJob.status !== 'completed') {
    throw new Error(
      `Marker job ended in unexpected status. jobId=${finalJob.job_id} status=${finalJob.status}`,
    );
  }

  const markdownText = await downloadMarkerMarkdown({
    baseUrl,
    jobId: finalJob.job_id,
  });
  const images = finalJob.manifest?.images ?? [];
  const markdownWithDescriptions = await inlineMarkerImageDescriptions({
    baseUrl,
    jobId: finalJob.job_id,
    markdownText,
    images,
  });

  logWithTimestamp(
    'MARKER',
    `Marker parsing finished. jobId=${finalJob.job_id} images=${images.length}`,
  );

  return {
    markdownText: markdownWithDescriptions,
    jobId: finalJob.job_id,
    imageCount: images.length,
  };
}
