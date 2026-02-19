import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';

type TitanEmbeddingResponse = { embedding?: number[] };

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isRetryableBedrockError(error: unknown): boolean {
  const errorAsAny = error as any;
  const errorName = String(errorAsAny?.name ?? '');
  const httpStatusCode = Number(errorAsAny?.$metadata?.httpStatusCode ?? 0);

  return (
    httpStatusCode === 429 ||
    httpStatusCode === 503 ||
    errorName.includes('Throttling') ||
    errorName.includes('TooManyRequests') ||
    errorName.includes('ServiceUnavailable')
  );
}

async function embedWithTitan(params: {
  bedrockRuntimeClient: BedrockRuntimeClient;
  text: string;
  modelId?: string;
}): Promise<number[]> {
  const modelId = params.modelId ?? 'amazon.titan-embed-text-v2:0';
  const requestBody = JSON.stringify({ inputText: params.text });

  const command = new InvokeModelCommand({
    modelId,
    contentType: 'application/json',
    accept: 'application/json',
    body: new TextEncoder().encode(requestBody),
  });

  const response = await params.bedrockRuntimeClient.send(command);

  const responseText = new TextDecoder().decode(response.body);
  const parsed = JSON.parse(responseText) as TitanEmbeddingResponse;

  if (!parsed.embedding || !Array.isArray(parsed.embedding)) {
    throw new Error(`Unexpected Titan response: ${responseText}`);
  }

  return parsed.embedding;
}

async function embedWithRetry(params: {
  bedrockRuntimeClient: BedrockRuntimeClient;
  text: string;
  modelId?: string;
  maximumAttempts?: number;
  baseDelayMilliseconds?: number;
}): Promise<number[]> {
  const maximumAttempts = params.maximumAttempts ?? 6;
  const baseDelayMilliseconds = params.baseDelayMilliseconds ?? 250;

  let attemptIndex = 0;
  while (true) {
    try {
      return await embedWithTitan({
        bedrockRuntimeClient: params.bedrockRuntimeClient,
        text: params.text,
        modelId: params.modelId,
      });
    } catch (error) {
      attemptIndex += 1;

      if (attemptIndex >= maximumAttempts || !isRetryableBedrockError(error)) {
        throw error;
      }

      const exponentialBackoffMilliseconds =
        baseDelayMilliseconds * Math.pow(2, attemptIndex - 1);
      const jitterMilliseconds = Math.floor(
        Math.random() * baseDelayMilliseconds,
      );
      await sleep(exponentialBackoffMilliseconds + jitterMilliseconds);
    }
  }
}

/**
 * Run asynchronous tasks with a fixed concurrency limit.
 * The output order matches the input order.
 */
export async function embedManyInParallel(params: {
  bedrockRuntimeClient: BedrockRuntimeClient;
  texts: string[];
  concurrency: number;
  modelId?: string;
}): Promise<number[][]> {
  const totalCount = params.texts.length;
  if (totalCount === 0) return [];

  const concurrency = Math.max(1, Math.floor(params.concurrency));
  const results: number[][] = new Array(totalCount);
  let nextIndexToStart = 0;

  async function worker(): Promise<void> {
    while (true) {
      const currentIndex = nextIndexToStart;
      nextIndexToStart += 1;

      if (currentIndex >= totalCount) return;

      const text = params.texts[currentIndex];

      const embedding = await embedWithRetry({
        bedrockRuntimeClient: params.bedrockRuntimeClient,
        text,
        modelId: params.modelId,
      });

      results[currentIndex] = embedding;
    }
  }

  const workerCount = Math.min(concurrency, totalCount);
  const workers = Array.from({ length: workerCount }, () => worker());

  await Promise.all(workers);
  return results;
}
