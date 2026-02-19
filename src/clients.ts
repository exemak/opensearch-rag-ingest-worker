import { defaultProvider } from '@aws-sdk/credential-provider-node';
import {
  BedrockDataAutomationRuntimeClient,
} from '@aws-sdk/client-bedrock-data-automation-runtime';
import { S3Client } from '@aws-sdk/client-s3';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { Client as OpenSearchClient } from '@opensearch-project/opensearch';

import { requireEnv } from './utils/env';

const awsCredentialProvider = defaultProvider();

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
