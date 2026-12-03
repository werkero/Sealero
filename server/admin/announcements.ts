import { Hono } from 'hono';
import type { Context } from 'hono';
import { ApiError } from '../app.js';
import type { AuthenticatedEnvironment } from '../middleware/authentication.js';
import { queryCursor, queryLimit } from './console.js';
import type { AdminAnnouncementService } from './announcement-service.js';
import { requirePermission } from './require-permission.js';
import type { AdminAnnouncementStatus, AdminAnnouncementStore, AdminRoleStore } from './types.js';

export interface AdminAnnouncementRouteOptions {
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

function parseAnnouncementStatus(value: string | undefined): 'all' | AdminAnnouncementStatus {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'draft' || value === 'published' || value === 'archived') return value;
  throw new ApiError(400, 'invalid_filter', 'status must be all, draft, published or archived.');
}

async function readJsonBody(context: Context<AuthenticatedEnvironment>): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await context.req.json();
  } catch {
    throw new ApiError(400, 'invalid_request', 'The request body must be valid JSON.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'invalid_request', 'The request body must be an object.');
  }
  return body as Record<string, unknown>;
}

function transitionResponse(
  result: { outcome: 'success'; announcement: unknown } | { outcome: 'not_found' } | { outcome: 'archived' },
  context: Context<AuthenticatedEnvironment>,
) {
  if (result.outcome === 'not_found') {
    throw new ApiError(404, 'announcement_not_found', 'The announcement does not exist.');
  }
  if (result.outcome === 'archived') {
    throw new ApiError(400, 'announcement_archived', 'The announcement is archived and cannot be changed.');
  }
  return context.json({ announcement: result.announcement });
}

/** Admin announcement routes (SD §5.2). Mounted on the authenticated app at `/admin`. */
export function createAdminAnnouncementRoutes(
  service: AdminAnnouncementService,
  store: AdminAnnouncementStore & AdminRoleStore,
  options: AdminAnnouncementRouteOptions = {},
): Hono<AuthenticatedEnvironment> {
  const routes = new Hono<AuthenticatedEnvironment>();
  const allowInsecureHttp = options.allowInsecureHttp ?? false;

  routes.get('/announcements', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'announcements:read');
    const page = await service.listAnnouncements({
      status: parseAnnouncementStatus(context.req.query('status')),
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify an announcement.');
    return context.json(page);
  });

  routes.post('/announcements', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'announcements:create');
    const body = await readJsonBody(context);
    const announcement = await service.createAnnouncement({
      title: body['title'] as string,
      body: body['body'] as string,
      level: body['level'] as 'info' | 'warning' | 'maintenance',
      expires_at: (body['expires_at'] as string | null | undefined) ?? null,
    }, context.get('auth').sub);
    return context.json({ announcement }, 201);
  });

  routes.get('/announcements/:id', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'announcements:read');
    const announcement = await service.getAnnouncement(context.req.param('id'));
    if (announcement === null) throw new ApiError(404, 'announcement_not_found', 'The announcement does not exist.');
    return context.json({ announcement });
  });

  routes.patch('/announcements/:id', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'announcements:edit');
    const body = await readJsonBody(context);
    const result = await service.updateAnnouncement(context.req.param('id'), body);
    return transitionResponse(result, context);
  });

  routes.post('/announcements/:id/publish', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'announcements:publish');
    const result = await service.publishAnnouncement(context.req.param('id'));
    return transitionResponse(result, context);
  });

  routes.post('/announcements/:id/unpublish', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'announcements:publish');
    const result = await service.unpublishAnnouncement(context.req.param('id'));
    return transitionResponse(result, context);
  });

  routes.post('/announcements/:id/archive', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'announcements:publish');
    const result = await service.archiveAnnouncement(context.req.param('id'));
    return transitionResponse(result, context);
  });

  return routes;
}

/**
 * User announcement routes (SD §5.1). Mounted on the authenticated app at
 * `/announcements`; the vault notification bell lists the unread ones and
 * marks them read when dismissed.
 */
export function createUserAnnouncementRoutes(
  service: AdminAnnouncementService,
  options: AdminAnnouncementRouteOptions = {},
): Hono<AuthenticatedEnvironment> {
  const routes = new Hono<AuthenticatedEnvironment>();
  const allowInsecureHttp = options.allowInsecureHttp ?? false;

  routes.get('/', async (context) => {
    requireHttps(context, allowInsecureHttp);
    const readParam = context.req.query('read');
    if (readParam !== undefined && readParam !== 'true' && readParam !== 'false') {
      throw new ApiError(400, 'invalid_request', 'read must be true or false.');
    }
    const read = readParam === 'true';
    const announcements = read
      ? await service.listReadAnnouncements(context.get('auth').sub)
      : await service.listUnreadAnnouncements(context.get('auth').sub);
    return context.json({ announcements });
  });

  routes.post('/:id/read', async (context) => {
    requireHttps(context, allowInsecureHttp);
    const result = await service.markAnnouncementRead(context.req.param('id'), context.get('auth').sub);
    if (result === null) throw new ApiError(404, 'announcement_not_found', 'The announcement does not exist or is not published.');
    return context.json(result);
  });

  return routes;
}
