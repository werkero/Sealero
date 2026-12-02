import { createHash } from 'node:crypto';
import type { AdminErrorLevel } from './types.js';

/** Max lengths for stored error fields (SD §5.2, error logs). */
export const ERROR_MESSAGE_MAX_LENGTH = 1000;
export const ERROR_STACK_MAX_LENGTH = 4000;
export const ERROR_METADATA_VALUE_MAX_LENGTH = 500;

/** Error-report rate limit: 60 reports per hour per IP (SD §5.2). */
export const ERROR_REPORT_RATE_WINDOW_MS = 60 * 60_000;
export const ERROR_REPORT_IP_LIMIT = 60;

/** Key-name pattern for secrets: anything that looks like a credential. */
const SECRET_KEY_PATTERN = /password|passwd|pwd|token|secret|private[_-]?key|api[_-]?key|auth|credential|session|cookie|bearer/i;

/** Truncate a string to `max` characters (no ellipsis; the log is truncated, not quoted). */
export function truncateErrorText(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

/**
 * Scrub one line of a message or stack trace: if the line looks like it
 * carries a secret (a secret key name, or a `Bearer <value>` token), replace
 * the whole line with `[redacted]` so no credential ever lands in error_logs.
 */
export function scrubErrorLine(line: string): string {
  if (SECRET_KEY_PATTERN.test(line) || /Bearer\s+\S+/i.test(line)) return '[redacted]';
  return line;
}

/** Scrub a multi-line message or stack trace, line by line. */
export function scrubErrorText(value: string): string {
  return value.split('\n').map(scrubErrorLine).join('\n');
}

/**
 * Scrub a metadata object: drop any key whose name looks like a credential,
 * truncate over-long string values. Returns null when nothing survives.
 */
export function scrubErrorMetadata(
  metadata: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (metadata === null || metadata === undefined) return null;
  const scrubbed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SECRET_KEY_PATTERN.test(key)) continue;
    if (typeof value === 'string' && value.length > ERROR_METADATA_VALUE_MAX_LENGTH) {
      scrubbed[key] = value.slice(0, ERROR_METADATA_VALUE_MAX_LENGTH);
    } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
      scrubbed[key] = value;
    }
    // Nested objects/arrays are dropped: error metadata stays flat and small.
  }
  return Object.keys(scrubbed).length === 0 ? null : scrubbed;
}

/** First stack frame (the top line of a stack trace), used for fingerprinting. */
export function topStackFrame(stack: string | null): string {
  if (stack === null) return '';
  const firstLine = stack.split('\n').find((line) => line.trim() !== '');
  return firstLine === undefined ? '' : firstLine.trim();
}

/**
 * Fingerprint for dedup: SHA-256 hex of level + endpoint + message + top
 * stack frame. Two reports with the same fingerprint are the same error.
 */
export function computeErrorFingerprint(
  level: AdminErrorLevel,
  endpoint: string | null,
  message: string,
  stack: string | null,
): string {
  return createHash('sha256')
    .update([level, endpoint ?? '', message, topStackFrame(stack)].join('\n'), 'utf8')
    .digest('hex');
}
