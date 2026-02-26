import {
  GetDataAutomationStatusCommand,
  InvokeDataAutomationAsyncCommand,
} from '@aws-sdk/client-bedrock-data-automation-runtime';

import type { BdaJobMetadata, BdaStandardOutput, BedrockDataAutomationStatus } from '../types';
import { getBedrockDataAutomationRuntimeClient } from '../clients';
import { collectStandardOutputResultS3Uris, extractPageFirstTextFromBdaOutput } from '../utils/bda';
import { requireEnv } from '../utils/env';
import { logWithTimestamp } from '../utils/logging';
import { parseS3Uri, readJsonFromS3 } from '../utils/s3';

const FINAL_FAILURE_STATUSES = new Set<BedrockDataAutomationStatus>([
  'ServiceError',
  'ClientError',
]);

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function parseWithBda(params: {
  inputs3bucket: string;
  inputs3key: string;
}): Promise<{
  invocationArn: string;
  outputMetadataS3Uri: string;
  outputJsonS3Uri: string;
  combinedText: string;
  segmentCount: number;
}> {
  const dataAutomationProjectArn = requireEnv('BDA_PROJECT_ARN');
  const dataAutomationProfileArn = requireEnv('BDA_PROFILE_ARN');
  const bdaResultsTmpDir = requireEnv('BDA_RESULTS_TMP_DIR');
  const stage = 'LIVE';

  const bedrockDataAutomationRuntimeClient =
    getBedrockDataAutomationRuntimeClient();

  const inputS3Uri = `s3://${params.inputs3bucket}/${params.inputs3key}`;
  const { bucketName: tmpBucketName, keyPrefix: tmpKeyPrefix } =
    parseS3Uri(bdaResultsTmpDir);
  if (!tmpBucketName) {
    throw new Error(`Invalid BDA_RESULTS_TMP_DIR: ${bdaResultsTmpDir}`);
  }

  const normalizedTmpPrefix = tmpKeyPrefix.replace(/^\/+|\/+$/g, '');
  const sourceKeyScoped = params.inputs3key.replace(/^\/+/, '');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputKey = normalizedTmpPrefix
    ? `${normalizedTmpPrefix}/${sourceKeyScoped}/${timestamp}`
    : `${sourceKeyScoped}/${timestamp}`;
  const outputS3Uri = `s3://${tmpBucketName}/${outputKey}`;

  logWithTimestamp(
    'BDA',
    `BDA parsing started. input=${inputS3Uri}, output=${outputS3Uri}`,
  );

  const invokeResponse = await bedrockDataAutomationRuntimeClient.send(
    new InvokeDataAutomationAsyncCommand({
      inputConfiguration: { s3Uri: inputS3Uri },
      outputConfiguration: { s3Uri: outputS3Uri },
      dataAutomationConfiguration: {
        dataAutomationProjectArn,
        stage,
      },
      dataAutomationProfileArn,
    }),
  );

  const invocationArn = invokeResponse.invocationArn;
  if (!invocationArn) {
    throw new Error('InvokeDataAutomationAsync did not return invocationArn');
  }

  logWithTimestamp('BDA', `BDA invocationArn=${invocationArn}`);

  let outputMetadataS3Uri: string | null = null;
  let lastStatus: BedrockDataAutomationStatus | null = null;
  const pollingStartedAt = Date.now();
  let lastHeartbeatAt = pollingStartedAt;

  while (true) {
    const statusResponse = await bedrockDataAutomationRuntimeClient.send(
      new GetDataAutomationStatusCommand({ invocationArn }),
    );

    const status = statusResponse.status as BedrockDataAutomationStatus;
    if (status !== lastStatus) {
      logWithTimestamp(
        'BDA',
        `Parsing status: ${status}, invocationArn=${invocationArn}`,
      );
      lastStatus = status;
      lastHeartbeatAt = Date.now();
    } else if (Date.now() - lastHeartbeatAt >= 60_000) {
      const elapsedSeconds = Math.floor((Date.now() - pollingStartedAt) / 1000);
      logWithTimestamp(
        'BDA',
        `Parsing is still running. status=${status}, invocationArn=${invocationArn}, elapsedSec=${elapsedSeconds}`,
      );
      lastHeartbeatAt = Date.now();
    }

    if (status === 'Success') {
      outputMetadataS3Uri = statusResponse.outputConfiguration?.s3Uri ?? null;
      break;
    }

    if (FINAL_FAILURE_STATUSES.has(status)) {
      const errorMessage = statusResponse.errorMessage ?? 'Unknown error';
      const errorType = statusResponse.errorType ?? 'UnknownErrorType';
      throw new Error(
        `BDA failed: status=${status}, errorType=${errorType}, invocationArn=${invocationArn}, errorMessage=${errorMessage}`,
      );
    }

    await sleep(3000);
  }

  if (!outputMetadataS3Uri) {
    throw new Error(
      'Status is Success but outputConfiguration.s3Uri is missing',
    );
  }

  const { bucketName: metadataBucketName, keyPrefix: metadataKeyName } =
    parseS3Uri(outputMetadataS3Uri);

  const jobMetadata = await readJsonFromS3<BdaJobMetadata>({
    bucketName: metadataBucketName,
    keyName: metadataKeyName,
  });

  const segmentResultS3Uris = collectStandardOutputResultS3Uris(jobMetadata);

  if (segmentResultS3Uris.length === 0) {
    throw new Error(
      `job_metadata.json does not contain any standard_output_path: ${JSON.stringify(jobMetadata).slice(0, 400)}`,
    );
  }

  const segmentTexts: string[] = [];

  for (let segmentIndex = 0; segmentIndex < segmentResultS3Uris.length; segmentIndex += 1) {
    const segmentS3Uri = segmentResultS3Uris[segmentIndex];
    const { bucketName: resultBucketName, keyPrefix: resultKeyName } =
      parseS3Uri(segmentS3Uri);

    const bdaOutput = await readJsonFromS3<BdaStandardOutput>({
      bucketName: resultBucketName,
      keyName: resultKeyName,
    });

    const extractedText = extractPageFirstTextFromBdaOutput(bdaOutput);

    if (extractedText && extractedText.trim().length > 0) {
      segmentTexts.push(extractedText);
    }
  }

  const combinedText = segmentTexts.join('\n\n');

  if (!combinedText || combinedText.trim().length < 20) {
    throw new Error('BDA output does not contain usable text across segments');
  }

  logWithTimestamp('BDA', `BDA parsing finished. invocationArn=${invocationArn}`);
  // logWithTimestamp('BDA', `Parsing result (text):\n${combinedText}`);

  return {
    invocationArn,
    outputMetadataS3Uri,
    outputJsonS3Uri:
      segmentResultS3Uris.length === 1
        ? segmentResultS3Uris[0]
        : outputMetadataS3Uri,
    combinedText,
    segmentCount: segmentResultS3Uris.length,
  };
}
