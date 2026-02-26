import { AsyncLocalStorage } from 'async_hooks';

type LogContext = {
  jobId?: string;
  correlationId?: string;
  inputS3Uri?: string;
};

const logContextStorage = new AsyncLocalStorage<LogContext>();

export function formatTimestampHms(date: Date = new Date()): string {
  return date.toLocaleTimeString('en-GB', { hour12: false });
}

export function runWithLogContext<T>(
  context: LogContext,
  run: () => Promise<T> | T,
): Promise<T> | T {
  return logContextStorage.run(context, run);
}

export function logWithTimestamp(scope: string, message: string): void {
  const context = logContextStorage.getStore();
  const contextParts: string[] = [];
  if (context?.jobId) contextParts.push(`jobId=${context.jobId}`);
  // if (context?.correlationId) contextParts.push(`correlationId=${context.correlationId}`);
  if (context?.inputS3Uri) contextParts.push(`s3Uri=${context.inputS3Uri}`);
  const contextPrefix = contextParts.length > 0 ? ` [${contextParts.join(' ')}]` : '';

  console.log(`[${formatTimestampHms()}] [${scope}]${contextPrefix} ${message}`);
}
