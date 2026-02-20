import { defaultProvider } from '@aws-sdk/credential-provider-node';
import {
  BedrockDataAutomationRuntimeClient,
} from '@aws-sdk/client-bedrock-data-automation-runtime';
import { S3Client } from '@aws-sdk/client-s3';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { Client as OpenSearchClient } from '@opensearch-project/opensearch';

import { requireEnv } from './utils/env';

const awsCredentialProvider = defaultProvider();
let bedrockDataAutomationRuntimeClientSingleton:
  | BedrockDataAutomationRuntimeClient
  | null = null;
let s3ClientSingleton: S3Client | null = null;
let bedrockRuntimeClientSingleton: BedrockRuntimeClient | null = null;
let openSearchClientSingleton: OpenSearchClient | null = null;

export function createBedrockDataAutomationRuntimeClient(): BedrockDataAutomationRuntimeClient {
  const region = requireEnv('AWS_REGION');
  return new BedrockDataAutomationRuntimeClient({
    region,
    credentials: awsCredentialProvider,
  });
}

export function createS3Client(): S3Client {
  const region = requireEnv('AWS_REGION');
  return new S3Client({
    region,
    credentials: awsCredentialProvider,
  });
}

export function createBedrockRuntimeClient(): BedrockRuntimeClient {
  const region = requireEnv('AWS_REGION');
  return new BedrockRuntimeClient({
    region,
    credentials: awsCredentialProvider,
  });
}

export function createOpenSearchClient(): OpenSearchClient {
  const nodeUrl = requireEnv('OPENSEARCH_URL');
  return new OpenSearchClient({ node: nodeUrl });
}

export function getBedrockDataAutomationRuntimeClient(): BedrockDataAutomationRuntimeClient {
  if (!bedrockDataAutomationRuntimeClientSingleton) {
    bedrockDataAutomationRuntimeClientSingleton =
      createBedrockDataAutomationRuntimeClient();
  }
  return bedrockDataAutomationRuntimeClientSingleton;
}

export function getS3Client(): S3Client {
  if (!s3ClientSingleton) {
    s3ClientSingleton = createS3Client();
  }
  return s3ClientSingleton;
}

export function getBedrockRuntimeClient(): BedrockRuntimeClient {
  if (!bedrockRuntimeClientSingleton) {
    bedrockRuntimeClientSingleton = createBedrockRuntimeClient();
  }
  return bedrockRuntimeClientSingleton;
}

export function getOpenSearchClient(): OpenSearchClient {
  if (!openSearchClientSingleton) {
    openSearchClientSingleton = createOpenSearchClient();
  }
  return openSearchClientSingleton;
}
