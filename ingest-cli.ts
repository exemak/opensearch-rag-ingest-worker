import 'dotenv/config';

import { parseViaBdaAndIngestToOpenSearch } from './src/ingest';
import { logWithTimestamp } from './src/utils/logging';
import { parseS3Uri } from './src/utils/s3';

function readCliArgs(): { inputS3Uri: string } {
  const args = process.argv.slice(2);

  const inputS3Uri = args[0]?.trim();

  if (!inputS3Uri || !inputS3Uri.startsWith('s3://')) {
    throw new Error(
      'Usage: npx ts-node ingest-cli.ts s3://<input-bucket>/<input-key>'
    );
  }

  return { inputS3Uri };
}

async function main(): Promise<void> {
  const { inputS3Uri } = readCliArgs();
  logWithTimestamp('CLI', `Starting ingest. input=${inputS3Uri}`);

  const { bucketName: inputBucketName, keyPrefix: inputObjectKey } =
    parseS3Uri(inputS3Uri);

  if (!inputObjectKey || inputObjectKey.trim().length === 0) {
    throw new Error(`Input S3 URI must include object key: ${inputS3Uri}`);
  }

  const result = await parseViaBdaAndIngestToOpenSearch({
    inputs3bucket: inputBucketName,
    inputs3key: inputObjectKey,
  });

  logWithTimestamp('CLI', 'Ingest finished');
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  logWithTimestamp('CLI', `Error: ${error instanceof Error ? error.message : String(error)}`);
  console.error(error);
  process.exitCode = 1;
});
