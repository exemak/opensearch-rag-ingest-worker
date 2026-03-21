import {
  GetDataAutomationStatusCommand,
  InvokeDataAutomationAsyncCommand,
} from '@aws-sdk/client-bedrock-data-automation-runtime';

import type { BdaJobMetadata, BdaStandardOutput, BedrockDataAutomationStatus } from '../types';
import { getBedrockDataAutomationRuntimeClient } from '../clients';
import {
  buildBdaSafeStagingLocation,
  collectStandardOutputResultS3Uris,
  extractPageFirstTextFromBdaOutput,
  isBdaCompatibleS3Uri,
} from '../utils/bda';
import { requireEnv } from '../utils/env';
import { logWithTimestamp } from '../utils/logging';
import {
  copyS3Object,
  headS3Object,
  listS3ObjectsByPrefix,
  parseS3Uri,
  readJsonFromS3,
} from '../utils/s3';

const FINAL_FAILURE_STATUSES = new Set<BedrockDataAutomationStatus>([
  'ServiceError',
  'ClientError',
]);

type ResolvedBdaOutput = {
  outputMetadataS3Uri: string;
  outputJsonS3Uri: string;
  combinedText: string;
  segmentCount: number;
};

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function buildBdaOutputBaseKey(params: {
  tmpKeyPrefix: string;
  sourceKey: string;
}): string {
  const normalizedTmpPrefix = params.tmpKeyPrefix.replace(/^\/+|\/+$/g, '');
  const sourceKeyScoped = params.sourceKey.replace(/^\/+/, '');

  return normalizedTmpPrefix
    ? `${normalizedTmpPrefix}/${sourceKeyScoped}`
    : sourceKeyScoped;
}

function isJobMetadataKey(keyName: string): boolean {
  return /(^|\/)job_metadata\.json$/.test(keyName);
}

function sortByLastModifiedDesc<T extends { lastModified?: Date; keyName: string }>(
  items: T[],
): T[] {
  return items.slice().sort((left, right) => {
    const leftTime = left.lastModified?.getTime() ?? 0;
    const rightTime = right.lastModified?.getTime() ?? 0;
    if (rightTime !== leftTime) {
      return rightTime - leftTime;
    }
    return right.keyName.localeCompare(left.keyName);
  });
}

async function loadCombinedTextFromSegmentResultUris(
  segmentResultS3Uris: string[],
): Promise<{
  combinedText: string;
  outputJsonS3Uri: string;
  segmentCount: number;
}> {
  if (segmentResultS3Uris.length === 0) {
    throw new Error('BDA metadata does not contain any segment result URIs');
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

  return {
    combinedText,
    outputJsonS3Uri:
      segmentResultS3Uris.length === 1
        ? segmentResultS3Uris[0]
        : 'multiple-segment-results',
    segmentCount: segmentResultS3Uris.length,
  };
}

async function loadBdaOutputFromMetadataS3Uri(
  outputMetadataS3Uri: string,
): Promise<ResolvedBdaOutput> {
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

  const loadedOutput = await loadCombinedTextFromSegmentResultUris(
    segmentResultS3Uris,
  );

  return {
    outputMetadataS3Uri,
    outputJsonS3Uri:
      segmentResultS3Uris.length === 1
        ? loadedOutput.outputJsonS3Uri
        : outputMetadataS3Uri,
    combinedText: loadedOutput.combinedText,
    segmentCount: loadedOutput.segmentCount,
  };
}

async function findReusableBdaOutput(params: {
  sourceBucketName: string;
  sourceKeyName: string;
  tmpBucketName: string;
  outputSearchPrefix: string;
}): Promise<ResolvedBdaOutput | null> {
  const sourceObject = await headS3Object({
    bucketName: params.sourceBucketName,
    keyName: params.sourceKeyName,
  });

  if (!sourceObject.lastModified) {
    logWithTimestamp(
      'BDA',
      `Source object has no LastModified. Skipping BDA result reuse for s3://${params.sourceBucketName}/${params.sourceKeyName}`,
    );
    return null;
  }

  const candidateObjects = await listS3ObjectsByPrefix({
    bucketName: params.tmpBucketName,
    keyPrefix: params.outputSearchPrefix,
  });

  const metadataCandidates = sortByLastModifiedDesc(
    candidateObjects.filter(
      (object) =>
        isJobMetadataKey(object.keyName) &&
        !!object.lastModified &&
        object.lastModified.getTime() >= sourceObject.lastModified!.getTime(),
    ),
  );

  for (const candidate of metadataCandidates) {
    const outputMetadataS3Uri = `s3://${params.tmpBucketName}/${candidate.keyName}`;

    try {
      const resolvedOutput = await loadBdaOutputFromMetadataS3Uri(
        outputMetadataS3Uri,
      );
      logWithTimestamp(
        'BDA',
        `Reusing existing BDA output. source=s3://${params.sourceBucketName}/${params.sourceKeyName}, metadata=${outputMetadataS3Uri}, metadataLastModified=${candidate.lastModified?.toISOString() ?? 'unknown'}, sourceLastModified=${sourceObject.lastModified.toISOString()}`,
      );
      return resolvedOutput;
    } catch (error) {
      logWithTimestamp(
        'BDA',
        `Skipping stale or unreadable cached BDA output: ${outputMetadataS3Uri}. reason=${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return null;
}

export async function parseWithBda(params: {
  inputs3bucket: string;
  inputs3key: string;
}): Promise<{
  reusedExistingResult: boolean;
  invocationArn?: string;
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

  const sourceInputS3Uri = `s3://${params.inputs3bucket}/${params.inputs3key}`;
  const { bucketName: tmpBucketName, keyPrefix: tmpKeyPrefix } =
    parseS3Uri(bdaResultsTmpDir);
  if (!tmpBucketName) {
    throw new Error(`Invalid BDA_RESULTS_TMP_DIR: ${bdaResultsTmpDir}`);
  }

  const requiresSafeStaging = !isBdaCompatibleS3Uri(sourceInputS3Uri);
  const safeStagingLocation = requiresSafeStaging
    ? buildBdaSafeStagingLocation({
        tmpKeyPrefix,
        sourceBucketName: params.inputs3bucket,
        sourceKeyName: params.inputs3key,
      })
    : null;
  const outputBaseKey = safeStagingLocation
    ? safeStagingLocation.outputBaseKey
    : buildBdaOutputBaseKey({
        tmpKeyPrefix,
        sourceKey: params.inputs3key,
      });

  const reusableOutput = await findReusableBdaOutput({
    sourceBucketName: params.inputs3bucket,
    sourceKeyName: params.inputs3key,
    tmpBucketName,
    outputSearchPrefix: `${outputBaseKey}/`,
  });

  if (reusableOutput) {
    return {
      reusedExistingResult: true,
      outputMetadataS3Uri: reusableOutput.outputMetadataS3Uri,
      outputJsonS3Uri: reusableOutput.outputJsonS3Uri,
      combinedText: reusableOutput.combinedText,
      segmentCount: reusableOutput.segmentCount,
    };
  }

  let inputS3Uri = sourceInputS3Uri;
  if (safeStagingLocation) {
    const stagedInputS3Uri = `s3://${tmpBucketName}/${safeStagingLocation.stagedInputKey}`;
    logWithTimestamp(
      'BDA',
      `Source URI is incompatible with BDA validation. Staging input copy. source=${sourceInputS3Uri}, staged=${stagedInputS3Uri}, sourceHash=${safeStagingLocation.sourceHash}`,
    );
    await copyS3Object({
      sourceBucketName: params.inputs3bucket,
      sourceKeyName: params.inputs3key,
      destinationBucketName: tmpBucketName,
      destinationKeyName: safeStagingLocation.stagedInputKey,
    });
    inputS3Uri = stagedInputS3Uri;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outputKey = `${outputBaseKey}/${timestamp}`;
  const outputS3Uri = `s3://${tmpBucketName}/${outputKey}`;

  logWithTimestamp(
    'BDA',
    `BDA parsing started. source=${sourceInputS3Uri}, input=${inputS3Uri}, output=${outputS3Uri}`,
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

  const resolvedOutput = await loadBdaOutputFromMetadataS3Uri(
    outputMetadataS3Uri,
  );

  logWithTimestamp('BDA', `BDA parsing finished. invocationArn=${invocationArn}`);
  // logWithTimestamp('BDA', `Parsing result (text):\n${combinedText}`);

  return {
    reusedExistingResult: false,
    invocationArn,
    outputMetadataS3Uri: resolvedOutput.outputMetadataS3Uri,
    outputJsonS3Uri: resolvedOutput.outputJsonS3Uri,
    combinedText: resolvedOutput.combinedText,
    segmentCount: resolvedOutput.segmentCount,
  };
}
