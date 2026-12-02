import { ApiError } from '../app.js';
import {
  computeErrorFingerprint,
  ERROR_MESSAGE_MAX_LENGTH,
  ERROR_STACK_MAX_LENGTH,
  scrubErrorMetadata,
  scrubErrorText,
  truncateErrorText,
} from './error-log.js';
import type {
  AdminErrorLevel,
  AdminErrorLogQuery,
  AdminErrorLogStore,
} from './types.js';

/** Error report payload from a client (before scrubbing). */
export interface AdminErrorReportRequest {
  readonly level: AdminErrorLevel;
  readonly message: string;
  readonly stack: string | null;
  readonly endpoint: string | null;
  readonly metadata: Record<string, unknown> | null;
}

/**
 * Error logs, self-built (System Design §5.2). Clients report errors via
 * POST /v1/errors/report; the service scrubs secrets, truncates long fields
 * and fingerprints for dedup before the store upserts by fingerprint.
 * Admins list, inspect, resolve and reopen groups from the admin console.
 */
export class AdminErrorService {
  constructor(
    private readonly store: AdminErrorLogStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Scrub + fingerprint a client report, then upsert it by fingerprint.
   * Rate-limited to 60 reports/hour/IP (SD §5.2); throws 429 when over.
   */
  async reportError(request: AdminErrorReportRequest, userId: string | null, ipAddress: string | null) {
    if (ipAddress !== null) {
      const { limited, retryAfterSeconds } = await this.store.checkErrorReportRateLimit(ipAddress, this.now());
      if (limited) {
        throw new ApiError(429, 'rate_limited', 'Too many error reports. Please try again later.', retryAfterSeconds);
      }
    }
    const message = truncateErrorText(scrubErrorText(request.message), ERROR_MESSAGE_MAX_LENGTH);
    const stack = request.stack === null
      ? null
      : truncateErrorText(scrubErrorText(request.stack), ERROR_STACK_MAX_LENGTH);
    const metadata = scrubErrorMetadata(request.metadata);
    const fingerprint = computeErrorFingerprint(request.level, request.endpoint, message, stack);
    return this.store.reportError({
      level: request.level,
      message,
      stack,
      endpoint: request.endpoint,
      metadata,
      user_id: userId,
      fingerprint,
    }, this.now());
  }

  listErrorLogs(query: AdminErrorLogQuery) {
    return this.store.listErrorLogs(query);
  }

  getErrorLog(id: string) {
    return this.store.getErrorLog(id);
  }

  resolveErrorLog(id: string, adminId: string) {
    return this.store.resolveErrorLog(id, adminId, this.now());
  }

  reopenErrorLog(id: string) {
    return this.store.reopenErrorLog(id);
  }
}
