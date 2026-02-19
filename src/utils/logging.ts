export function formatTimestampHms(date: Date = new Date()): string {
  return date.toLocaleTimeString('en-GB', { hour12: false });
}

export function logWithTimestamp(scope: string, message: string): void {
  console.log(`[${formatTimestampHms()}] [${scope}] ${message}`);
}
