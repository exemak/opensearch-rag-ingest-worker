import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

import { getS3Client } from '../clients';
import type { S3Location } from '../types';

export function parseS3Uri(s3Uri: string): S3Location {
  if (!s3Uri.startsWith('s3://')) {
    throw new Error(`Invalid S3 URI: ${s3Uri}`);
  }

  const withoutScheme = s3Uri.slice('s3://'.length);
  const firstSlashIndex = withoutScheme.indexOf('/');

  if (firstSlashIndex === -1) {
    return { bucketName: withoutScheme, keyPrefix: '' };
  }

  const bucketName = withoutScheme.slice(0, firstSlashIndex);
  const keyPrefix = withoutScheme.slice(firstSlashIndex + 1);

  return { bucketName, keyPrefix };
}

async function streamToString(
  readableStream: AsyncIterable<Uint8Array> | any,
): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of readableStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf-8');
}

async function streamToBuffer(
  readableStream: AsyncIterable<Uint8Array> | any,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of readableStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function readJsonFromS3<T>(params: {
  s3Client?: S3Client;
  bucketName: string;
  keyName: string;
}): Promise<T> {
  const s3Client = params.s3Client ?? getS3Client();
  const getResponse = await s3Client.send(
    new GetObjectCommand({
      Bucket: params.bucketName,
      Key: params.keyName,
    }),
  );

  if (!getResponse.Body) {
    throw new Error(
      `Empty body for s3://${params.bucketName}/${params.keyName}`,
    );
  }

  const textBody = await streamToString(getResponse.Body as any);
  return JSON.parse(textBody) as T;
}

export async function readTextFromS3(params: {
  s3Client?: S3Client;
  bucketName: string;
  keyName: string;
}): Promise<string> {
  const s3Client = params.s3Client ?? getS3Client();
  const getResponse = await s3Client.send(
    new GetObjectCommand({
      Bucket: params.bucketName,
      Key: params.keyName,
    }),
  );

  if (!getResponse.Body) {
    throw new Error(
      `Empty body for s3://${params.bucketName}/${params.keyName}`,
    );
  }

  return await streamToString(getResponse.Body as any);
}

export async function readBufferFromS3(params: {
  s3Client?: S3Client;
  bucketName: string;
  keyName: string;
}): Promise<Buffer> {
  const s3Client = params.s3Client ?? getS3Client();
  const getResponse = await s3Client.send(
    new GetObjectCommand({
      Bucket: params.bucketName,
      Key: params.keyName,
    }),
  );

  if (!getResponse.Body) {
    throw new Error(
      `Empty body for s3://${params.bucketName}/${params.keyName}`,
    );
  }

  return await streamToBuffer(getResponse.Body as any);
}

export async function writeTextToS3(params: {
  s3Client?: S3Client;
  bucketName: string;
  keyName: string;
  bodyText: string;
  contentType?: string;
}): Promise<void> {
  const s3Client = params.s3Client ?? getS3Client();
  await s3Client.send(
    new PutObjectCommand({
      Bucket: params.bucketName,
      Key: params.keyName,
      Body: params.bodyText,
      ContentType: params.contentType ?? 'text/markdown; charset=utf-8',
    }),
  );
}
