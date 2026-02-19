import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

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

export function resolveOutputS3Uri(params: {
  outputs3bucket: string;
  outputs3uri: string;
}): string {
  const { outputs3bucket, outputs3uri } = params;
  if (outputs3uri.startsWith('s3://')) {
    return outputs3uri;
  }

  if (!outputs3bucket || outputs3bucket.trim().length === 0) {
    throw new Error(
      'outputs3bucket is required when outputs3uri is not a full s3:// URI',
    );
  }

  const normalizedKey = outputs3uri.replace(/^\//, '');
  return `s3://${outputs3bucket}/${normalizedKey}`;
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

export async function readJsonFromS3<T>(params: {
  s3Client: S3Client;
  bucketName: string;
  keyName: string;
}): Promise<T> {
  const getResponse = await params.s3Client.send(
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
