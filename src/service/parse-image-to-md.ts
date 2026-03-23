import path from 'path';

import { describeImageWithClaude } from './describe-images-with-claude';
import { logWithTimestamp } from '../utils/logging';
import { readBufferFromS3 } from '../utils/s3';

export async function parseImageToMarkdown(params: {
  inputs3bucket: string;
  inputs3key: string;
}): Promise<{
  markdownText: string;
}> {
  const inputS3Uri = `s3://${params.inputs3bucket}/${params.inputs3key}`;
  const fileName = path.basename(params.inputs3key);

  logWithTimestamp('IMAGE', `Direct image description started. input=${inputS3Uri}`);

  const imageBytes = await readBufferFromS3({
    bucketName: params.inputs3bucket,
    keyName: params.inputs3key,
  });
  const description = await describeImageWithClaude({
    imageBytes,
    fileName,
  });

  const markdownText = [
    '# Image Description',
    '',
    `Source image: ${fileName}`,
    '',
    description,
  ].join('\n');

  logWithTimestamp('IMAGE', `Direct image description finished. input=${inputS3Uri}`);

  return { markdownText };
}
