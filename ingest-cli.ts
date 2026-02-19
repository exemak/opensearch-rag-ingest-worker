import 'dotenv/config';

import { parseViaBdaAndIngestToOpenSearch } from './src/ingest';
import { logWithTimestamp } from './src/utils/logging';
import { parseS3Uri } from './src/utils/s3';

function readCliArgs(): { inputS3Uri: string; outputS3Uri: string } {
  const args = process.argv.slice(2);

  const inputS3Uri = args[0]?.trim();
  const outputS3Uri =
    args[1]?.trim() || process.env.BDA_OUTPUT_S3_URI?.trim() || '';

  if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
    throw new Error(
      'Usage: npx ts-node opensearch/ingest-cli.ts s3://<input-bucket>/<input-key> [s3://<output-bucket>/<output-prefix>]'
    );
  }

  if (!outputS3Uri || !outputS3Uri.startsWith('s3://')) {
    throw new Error(
      'Missing output S3 URI. Pass second arg or set BDA_OUTPUT_S3_URI=s3://<bucket>/<prefix>'
    );
  }

  return { inputS3Uri, outputS3Uri };
}

async function main(): Promise<void> {
  const { inputS3Uri, outputS3Uri } = readCliArgs();
  logWithTimestamp('CLI', `Starting ingest. input=${inputS3Uri}, output=${outputS3Uri}`);

  const { bucketName: inputBucketName, keyPrefix: inputObjectKey } =
    parseS3Uri(inputS3Uri);
  const { bucketName: outputBucketName, keyPrefix: outputKeyPrefix } =
    parseS3Uri(outputS3Uri);

  if (!inputObjectKey || inputObjectKey.trim().length === 0) {
    throw new Error(`Input S3 URI must include object key: ${inputS3Uri}`);
  }

  const result = await parseViaBdaAndIngestToOpenSearch({
    inputs3bucket: inputBucketName,
    inputs3key: inputObjectKey,
    outputs3bucket: outputBucketName,
    outputs3uri: outputKeyPrefix,
  });

  logWithTimestamp('CLI', 'Ingest finished');
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  logWithTimestamp('CLI', `Error: ${error instanceof Error ? error.message : String(error)}`);
  console.error(error);
  process.exitCode = 1;
});
