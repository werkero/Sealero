import { Hono } from 'hono';
import type { Context } from 'hono';
import { ApiError } from '../app.js';
import type { JwtKeySet } from '../auth/jwt.js';
import { verifyAccessToken } from '../auth/jwt.js';
import type { AuthStore } from '../auth/types.js';
import type { AuthenticatedEnvironment } from '../middleware/authentication.js';
import { queryCursor, queryLimit } from './console.js';
import type { AdminErrorService } from './error-service.js';
import { requirePermission } from './require-permission.js';
import type { AdminErrorLevel, AdminErrorLogStore, AdminRoleStore } from './types.js';

export interface AdminErrorRouteOptions {
  readonly allowInsecureHttp?: boolean;
}

function requireHttps(context: Context<AuthenticatedEnvironment>, allowInsecureHttp: boolean): void {
  let protocol: string;
  try {
    protocol = new URL(context.req.url).protocol;
  } catch {
    protocol = '';
  }
  if (protocol !== 'https:' && !(allowInsecureHttp && protocol === 'http:')) {
    throw new ApiError(400, 'https_required', 'Administrator requests must use HTTPS.');
  }
}

/** Client IP from the forwarding headers (same source as the auth routes). */
function requestIp(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded !== null) {
    const first = forwarded.split(',', 1)[0]?.trim();
    if (first) return first.slice(0, 128);
  }
  const connecting = headers.get('cf-connecting-ip');
  return connecting === null ? null : connecting.slice(0, 128);
}

/**
 * Optional authentication for the public report endpoint: a valid Bearer
 * token attributes the report to its user; a missing or invalid token just
 * means the report is anonymous, never a 401.
 */
async function optionalUserId(
  context: Context,
  keys: JwtKeySet,
  store: AuthStore,
  now: Date,
): Promise<string | null> {
  const authorization = context.req.header('authorization');
  if (authorization === undefined || !authorization.startsWith('Bearer ')) return null;
  try {
    const claims = verifyAccessToken(keys, authorization.slice('Bearer '.length), now);
    const owner = await store.getAccessOwnerStatus(claims.sub, claims.device_id);
    if (owner === null || owner.deviceRevokedAt !== null || owner.accountDisabledAt !== null) return null;
    return claims.sub;
  } catch {
    return null;
  }
}

function parseReportBody(body: unknown): {
  level: AdminErrorLevel;
  message: string;
  stack: string | null;
  endpoint: string | null;
  metadata: Record<string, unknown> | null;
} {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'invalid_request', 'The error report must be an object.');
  }
  const record = body as Record<string, unknown>;
  const level = record['level'];
  if (level !== 'error' && level !== 'warning') {
    throw new ApiError(400, 'invalid_request', 'level must be error or warning.');
  }
  const message = record['message'];
  if (typeof message !== 'string' || message.trim() === '') {
    throw new ApiError(400, 'invalid_request', 'message must be a non-empty string.');
  }
  const stack = record['stack'];
  if (stack !== undefined && stack !== null && typeof stack !== 'string') {
    throw new ApiError(400, 'invalid_request', 'stack must be a string or null.');
  }
  const endpoint = record['endpoint'];
  if (endpoint !== undefined && endpoint !== null && typeof endpoint !== 'string') {
    throw new ApiError(400, 'invalid_request', 'endpoint must be a string or null.');
  }
  const metadata = record['metadata'];
  if (metadata !== undefined && metadata !== null
    && (typeof metadata !== 'object' || Array.isArray(metadata))) {
    throw new ApiError(400, 'invalid_request', 'metadata must be an object or null.');
  }
  return {
    level,
    message,
    stack: stack === undefined ? null : (stack as string | null),
    endpoint: endpoint === undefined ? null : (endpoint as string | null),
    metadata: metadata === undefined ? null : (metadata as Record<string, unknown> | null),
  };
}

function parseErrorStatus(value: string | undefined): 'all' | 'open' | 'resolved' {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'open' || value === 'resolved') return value;
  throw new ApiError(400, 'invalid_filter', 'status must be all, open or resolved.');
}

function parseErrorLevel(value: string | undefined): 'all' | AdminErrorLevel {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'error' || value === 'warning') return value;
  throw new ApiError(400, 'invalid_filter', 'level must be all, error or warning.');
}

/**
 * Public error-report endpoint (SD §5.2). Mounted on the unauthenticated
 * app at `/errors`; no login required, an optional Bearer token attributes
 * the report to its user.
 */
export function createErrorReportRoutes(
  service: AdminErrorService,
  store: AuthStore,
  jwtKeys: JwtKeySet,
  now: () => Date = () => new Date(),
): Hono {
  const routes = new Hono();

  routes.post('/report', async (context) => {
    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      throw new ApiError(400, 'invalid_request', 'The request body must be valid JSON.');
    }
    const report = parseReportBody(body);
    const userId = await optionalUserId(context, jwtKeys, store, now());
    const result = await service.reportError(report, userId, requestIp(context.req.raw.headers));
    return context.json(result, 202);
  });

  return routes;
}

/** Admin error-log routes (SD §5.2). Mounted on the authenticated app at `/admin`. */
export function createAdminErrorRoutes(
  service: AdminErrorService,
  store: AdminErrorLogStore & AdminRoleStore,
  options: AdminErrorRouteOptions = {},
): Hono<AuthenticatedEnvironment> {
  const routes = new Hono<AuthenticatedEnvironment>();
  const allowInsecureHttp = options.allowInsecureHttp ?? false;

  routes.get('/errors', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'errors:read');
    const search = context.req.query('search');
    const page = await service.listErrorLogs({
      status: parseErrorStatus(context.req.query('status')),
      level: parseErrorLevel(context.req.query('level')),
      search: search === undefined || search.trim() === '' ? null : search.trim(),
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify an error log.');
    return context.json(page);
  });

  routes.get('/errors/:id', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'errors:read');
    const error = await service.getErrorLog(context.req.param('id'));
    if (error === null) throw new ApiError(404, 'error_log_not_found', 'The error log does not exist.');
    return context.json({ error });
  });

  routes.post('/errors/:id/resolve', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'errors:resolve');
    const error = await service.resolveErrorLog(context.req.param('id'), context.get('auth').sub);
    if (error === null) throw new ApiError(404, 'error_log_not_found', 'The error log does not exist.');
    return context.json({ error });
  });

  routes.post('/errors/:id/reopen', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'errors:resolve');
    const error = await service.reopenErrorLog(context.req.param('id'));
    if (error === null) throw new ApiError(404, 'error_log_not_found', 'The error log does not exist.');
    return context.json({ error });
  });

  return routes;
}
