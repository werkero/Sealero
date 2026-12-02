import { Hono } from 'hono';
import type { Context } from 'hono';
import { ApiError } from '../app.js';
import type { AuthenticatedEnvironment } from '../middleware/authentication.js';
import { queryCursor, queryLimit } from './console.js';
import type { AdminHealthService } from './health-service.js';
import { requirePermission } from './require-permission.js';
import type { AdminHealthReadStore, AdminRoleStore } from './types.js';

/** Known scheduled jobs (the registry lives in the store's listJobs). */
const KNOWN_JOBS = new Set(['tombstone_cleanup']);

export interface AdminHealthRouteOptions {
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

export function createAdminHealthRoutes(
  service: AdminHealthService,
  store: AdminHealthReadStore & AdminRoleStore,
  options: AdminHealthRouteOptions = {},
): Hono<AuthenticatedEnvironment> {
  const routes = new Hono<AuthenticatedEnvironment>();
  const allowInsecureHttp = options.allowInsecureHttp ?? false;

  routes.get('/health', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'settings:manage');
    return context.json(await service.getHealth());
  });

  routes.get('/jobs', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'settings:manage');
    return context.json({ jobs: await service.listJobs() });
  });

  routes.get('/jobs/:name/runs', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'settings:manage');
    const name = context.req.param('name');
    if (!KNOWN_JOBS.has(name)) {
      throw new ApiError(404, 'not_found', 'The job does not exist.');
    }
    const page = await service.listJobRuns(name, {
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify a job run.');
    return context.json(page);
  });

  return routes;
}
