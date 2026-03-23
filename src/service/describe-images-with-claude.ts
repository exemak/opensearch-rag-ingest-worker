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

type NovaMessageResponse = {
  output?: {
    message?: {
      content?: Array<{
        text?: string;
      }>;
    };
  };
};

function isAmazonNovaModel(modelId: string): boolean {
  return /^(?:[a-z0-9-]+\.)?amazon\.nova/.test(modelId);
}

function resolveAnthropicMediaType(fileName: string): string {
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

function resolveNovaImageFormat(fileName: string): 'jpeg' | 'png' | 'gif' | 'webp' {
  const extension = path.extname(fileName).toLowerCase();
  switch (extension) {
    case '.jpg':
    case '.jpeg':
      return 'jpeg';
    case '.png':
      return 'png';
    case '.webp':
      return 'webp';
    case '.gif':
      return 'gif';
    default:
      throw new Error(`Unsupported image format for Amazon Nova description: ${fileName}`);
  }
}

function extractTextFromAnthropicResponse(responseText: string): string {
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

function extractTextFromNovaResponse(responseText: string): string {
  const parsed = JSON.parse(responseText) as NovaMessageResponse;
  const text = (parsed.output?.message?.content ?? [])
    .map((block) => block.text?.trim() ?? '')
    .filter((blockText) => blockText.length > 0)
    .join('\n\n');

  if (!text) {
    throw new Error(`Amazon Nova image description response did not contain text: ${responseText}`);
  }

  return normalizeWhitespace(text);
}

function buildAnthropicRequestBody(params: {
  fileName: string;
  imageBytes: Buffer;
}): string {
  const mediaType = resolveAnthropicMediaType(params.fileName);

  return JSON.stringify({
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
}

function buildNovaRequestBody(params: {
  fileName: string;
  imageBytes: Buffer;
}): string {
  const imageFormat = resolveNovaImageFormat(params.fileName);

  return JSON.stringify({
    system: [
      {
        text:
          'You describe extracted document images for search indexing. Return plain text only. Focus on visible text, layout, charts, tables, stamps, signatures, logos, and any document-specific visual details.',
      },
    ],
    messages: [
      {
        role: 'user',
        content: [
          {
            image: {
              format: imageFormat,
              source: {
                bytes: params.imageBytes.toString('base64'),
              },
            },
          },
          {
            text:
              'Describe this document image in 1-3 sentences. Include visible text and important visual details. Do not use markdown.',
          },
        ],
      },
    ],
    inferenceConfig: {
      maxTokens: 300,
      temperature: 0,
    },
  });
}

export async function describeImageWithClaude(params: {
  imageBytes: Buffer;
  fileName: string;
}): Promise<string> {
  const modelId = requireEnv('BEDROCK_IMAGE_DESCRIPTION_MODEL_ID');
  const bedrockRuntimeClient = getBedrockRuntimeClient();
  const requestBody = isAmazonNovaModel(modelId)
    ? buildNovaRequestBody(params)
    : buildAnthropicRequestBody(params);

  logWithTimestamp(
    'MARKER',
    `Describing image with model=${modelId} file=${params.fileName} bytes=${params.imageBytes.length}`,
  );

  const response = await bedrockRuntimeClient.send(
    new InvokeModelCommand({
      modelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: new TextEncoder().encode(requestBody),
    }),
  );

  const responseText = new TextDecoder().decode(response.body);
  return isAmazonNovaModel(modelId)
    ? extractTextFromNovaResponse(responseText)
    : extractTextFromAnthropicResponse(responseText);
}
