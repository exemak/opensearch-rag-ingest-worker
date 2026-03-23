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

const DEFAULT_IMAGE_DESCRIPTION_SYSTEM_PROMPT =
  'You are processing an extracted image from a document for search indexing. Return plain text only. Priorities, in order: 1. Transcribe any clearly visible text exactly when possible. 2. Describe the document element shown in the image, such as photo, signature, stamp, logo, chart, table, screenshot, diagram, scan, seal, form field, or illustration. 3. Mention important retrieval details such as names, numbers, dates, headings, labels, measurements, product names, addresses, and branding when they are visible. 4. If the image is mostly decorative or low-information, say that briefly. Keep the result concise but specific. Do not invent details that are not visible. If text is partially unreadable, say so.';

const DEFAULT_IMAGE_DESCRIPTION_USER_PROMPT =
  'Produce a concise search-oriented description of this image. If visible text exists, include it in the output. If the image is a document fragment, mention where it appears to fit in the document. Do not use markdown.';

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
  systemPrompt: string;
  userPrompt: string;
}): string {
  const mediaType = resolveAnthropicMediaType(params.fileName);

  return JSON.stringify({
    anthropic_version: 'bedrock-2023-05-31',
    max_tokens: 300,
    temperature: 0,
    system: params.systemPrompt,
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
            text: params.userPrompt,
          },
        ],
      },
    ],
  });
}

function buildNovaRequestBody(params: {
  fileName: string;
  imageBytes: Buffer;
  systemPrompt: string;
  userPrompt: string;
}): string {
  const imageFormat = resolveNovaImageFormat(params.fileName);

  return JSON.stringify({
    system: [
      {
        text: params.systemPrompt,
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
            text: params.userPrompt,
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
    ? buildNovaRequestBody({
        ...params,
        systemPrompt: DEFAULT_IMAGE_DESCRIPTION_SYSTEM_PROMPT,
        userPrompt: DEFAULT_IMAGE_DESCRIPTION_USER_PROMPT,
      })
    : buildAnthropicRequestBody({
        ...params,
        systemPrompt: DEFAULT_IMAGE_DESCRIPTION_SYSTEM_PROMPT,
        userPrompt: DEFAULT_IMAGE_DESCRIPTION_USER_PROMPT,
      });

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
