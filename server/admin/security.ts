import { Hono } from 'hono';
import type { Context } from 'hono';
import { ApiError } from '../app.js';
import type { AuthenticatedEnvironment } from '../middleware/authentication.js';
import { queryCursor, queryDate, queryDays, queryLimit } from './console.js';
import { requirePermission } from './require-permission.js';
import type { AdminSecurityService } from './security-service.js';
import type { AdminRoleStore, AdminSecurityReadStore } from './types.js';

function queryResult(context: Context<AuthenticatedEnvironment>): 'all' | 'success' | 'failed' {
  const value = context.req.query('result');
  if (value === undefined || value === 'all') return 'all';
  if (value === 'success' || value === 'failed') return value;
  throw new ApiError(400, 'invalid_request', 'The result must be all, success, or failed.');
}

function querySearch(context: Context<AuthenticatedEnvironment>): string | null {
  const value = context.req.query('search');
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if ([...trimmed].length > 200) {
    throw new ApiError(400, 'invalid_request', 'The search must be at most 200 characters.');
  }
  return trimmed;
}

export function createAdminSecurityRoutes(
  service: AdminSecurityService,
  store: AdminSecurityReadStore & AdminRoleStore,
): Hono<AuthenticatedEnvironment> {
  const routes = new Hono<AuthenticatedEnvironment>();

  routes.get('/security/overview', async (context) => {
    await requirePermission(store, context, 'security:read');
    return context.json(await service.getOverview());
  });

  routes.get('/security/trend', async (context) => {
    await requirePermission(store, context, 'security:read');
    return context.json(await service.getTrend(queryDays(context)));
  });

  routes.get('/security/alerts', async (context) => {
    await requirePermission(store, context, 'security:read');
    const page = await service.listAlerts({
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify a reuse alert.');
    return context.json(page);
  });

  routes.get('/security/logins', async (context) => {
    await requirePermission(store, context, 'security:read');
    const page = await service.listLogins({
      search: querySearch(context),
      result: queryResult(context),
      from: queryDate(context, 'from'),
      to: queryDate(context, 'to'),
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify a login entry.');
    return context.json(page);
  });

  routes.get('/security/devices', async (context) => {
    await requirePermission(store, context, 'security:read');
    const page = await service.listDevices({
      search: querySearch(context),
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify a device.');
    return context.json(page);
  });

  return routes;
}
