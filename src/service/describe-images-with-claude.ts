import { InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import path from 'path';

import { getBedrockRuntimeClient } from '../clients';
import { requireEnv } from '../utils/env';
import { logWithTimestamp } from '../utils/logging';
import { normalizeWhitespace } from '../utils/text';

type ClaudeMessageResponse = {
  content?: Array<{
    type?: string;
    text?: string;
  }>;
};

function resolveMediaType(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase();
  switch (extension) {
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    default:
      throw new Error(`Unsupported image format for Claude description: ${fileName}`);
  }
}

function extractTextFromClaudeResponse(responseText: string): string {
  const parsed = JSON.parse(responseText) as ClaudeMessageResponse;
  const text = (parsed.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text?.trim() ?? '')
    .filter((blockText) => blockText.length > 0)
    .join('\n\n');

  if (!text) {
    throw new Error(`Claude image description response did not contain text: ${responseText}`);
  }

  return normalizeWhitespace(text);
}

export async function describeImageWithClaude(params: {
  imageBytes: Buffer;
  fileName: string;
}): Promise<string> {
  const modelId = requireEnv('BEDROCK_IMAGE_DESCRIPTION_MODEL_ID');
  const bedrockRuntimeClient = getBedrockRuntimeClient();
  const mediaType = resolveMediaType(params.fileName);

  logWithTimestamp(
    'MARKER',
    `Describing image with Claude. file=${params.fileName} bytes=${params.imageBytes.length}`,
  );

  const requestBody = JSON.stringify({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: 300,
    temperature: 0,
    system:
      'You describe extracted document images for search indexing. Return plain text only. Focus on visible text, layout, charts, tables, stamps, signatures, logos, and any document-specific visual details.',
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mediaType,
              data: params.imageBytes.toString('base64'),
            },
          },
          {
            type: 'text',
            text:
              'Describe this document image in 1-3 sentences. Include visible text and important visual details. Do not use markdown.',
          },
        ],
      },
    ],
  });

  const response = await bedrockRuntimeClient.send(
    new InvokeModelCommand({
      modelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: new TextEncoder().encode(requestBody),
    }),
  );

  const responseText = new TextDecoder().decode(response.body);
  return extractTextFromClaudeResponse(responseText);
}
