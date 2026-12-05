import { Hono } from 'hono';
import type { Context } from 'hono';
import { ApiError } from '../app.js';
import type { AuthenticatedEnvironment } from '../middleware/authentication.js';
import { queryCursor, queryLimit } from './console.js';
import type { AdminBillingService } from './billing-service.js';
import { requirePermission } from './require-permission.js';
import type {
  AdminBillingChargeTypeFilter,
  AdminBillingGiftCodeStatusFilter,
  AdminBillingPaymentStatusFilter,
  AdminBillingPlanFilter,
  AdminBillingProviderFilter,
  AdminBillingStore,
  AdminBillingSubscriptionStatusFilter,
  AdminRoleStore,
} from './types.js';

export interface AdminBillingRouteOptions {
  readonly allowInsecureHttp?: boolean;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function requireUuid(value: string, name: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new ApiError(400, 'invalid_request', `The ${name} must be a UUID.`);
  }
  return value;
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

function parseSubscriptionStatus(value: string | undefined): AdminBillingSubscriptionStatusFilter {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'active' || value === 'past_due' || value === 'expired' || value === 'failed') return value;
  throw new ApiError(400, 'invalid_filter', 'status must be all, active, past_due, expired or failed.');
}

function parsePlanFilter(value: string | undefined): AdminBillingPlanFilter {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'free' || value === 'pro' || value === 'cloud') return value;
  throw new ApiError(400, 'invalid_filter', 'plan must be all, free, pro or cloud.');
}

function parseProviderFilter(value: string | undefined): AdminBillingProviderFilter {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'dodo' || value === 'gift') return value;
  throw new ApiError(400, 'invalid_filter', 'provider must be all, dodo or gift.');
}

function parsePaymentStatus(value: string | undefined): AdminBillingPaymentStatusFilter {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'succeeded' || value === 'failed' || value === 'refunded' || value === 'processing') return value;
  throw new ApiError(400, 'invalid_filter', 'status must be all, succeeded, failed, refunded or processing.');
}

function parseChargeType(value: string | undefined): AdminBillingChargeTypeFilter {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'new' || value === 'renewal' || value === 'plan_change') return value;
  throw new ApiError(400, 'invalid_filter', 'charge_type must be all, new, renewal or plan_change.');
}

function parseGiftCodeStatus(value: string | undefined): AdminBillingGiftCodeStatusFilter {
  if (value === undefined || value === 'all') return 'all';
  if (value === 'unused' || value === 'redeemed' || value === 'expired' || value === 'revoked') return value;
  throw new ApiError(400, 'invalid_filter', 'status must be all, unused, redeemed, expired or revoked.');
}

/** Admin billing routes (SD §5.2). Mounted on the authenticated app at `/admin`. */
export function createAdminBillingRoutes(
  service: AdminBillingService,
  store: AdminBillingStore & AdminRoleStore,
  options: AdminBillingRouteOptions = {},
): Hono<AuthenticatedEnvironment> {
  const routes = new Hono<AuthenticatedEnvironment>();
  const allowInsecureHttp = options.allowInsecureHttp ?? false;

  routes.get('/billing/subscriptions', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:read');
    const page = await service.listSubscriptions({
      status: parseSubscriptionStatus(context.req.query('status')),
      plan: parsePlanFilter(context.req.query('plan')),
      provider: parseProviderFilter(context.req.query('provider')),
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify a subscription.');
    return context.json({
      subscriptions: page.items,
      total_count: page.total_count,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    });
  });

  routes.get('/billing/payments', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:read');
    const page = await service.listPayments({
      status: parsePaymentStatus(context.req.query('status')),
      chargeType: parseChargeType(context.req.query('charge_type')),
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify a payment.');
    return context.json({
      payments: page.items,
      total_count: page.total_count,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    });
  });

  routes.get('/billing/plan-prices', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:read');
    const prices = await service.listPlanPrices();
    return context.json({ prices });
  });

  routes.post('/billing/plan-prices', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:manage');
    const body = await readJsonBody(context);
    const planCode = body['plan_code'];
    const interval = body['interval'];
    const amountCents = body['amount_cents'];
    const providerProductId = body['provider_product_id'];
    const providerProductIdValue =
      typeof providerProductId === 'string' && providerProductId !== '' ? providerProductId : null;
    // amount_cents is only required when no existing product is linked:
    // when linking, the server takes the amount from the provider product.
    if (typeof planCode !== 'string' || typeof interval !== 'string' ||
      (providerProductIdValue === null && typeof amountCents !== 'number') ||
      (providerProductIdValue !== null && amountCents !== undefined && typeof amountCents !== 'number') ||
      (providerProductId !== undefined && providerProductId !== null && typeof providerProductId !== 'string')) {
      throw new ApiError(400, 'invalid_request', 'plan_code, interval and amount_cents are required.');
    }
    const outcome = await service.createPlanPrice({
      planCode,
      interval,
      ...(typeof amountCents === 'number' ? { amountCents } : {}),
      providerProductId: providerProductIdValue,
    });
    if (outcome.kind === 'already_exists') {
      throw new ApiError(409, 'price_already_exists', 'A price already exists for this plan and interval.');
    }
    return context.json({ price: outcome.price }, 201);
  });

  routes.put('/billing/plan-prices/:id', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:manage');
    const id = requireUuid(context.req.param('id'), 'id');
    const body = await readJsonBody(context);
    const amountCents = body['amount_cents'];
    if (typeof amountCents !== 'number') {
      throw new ApiError(400, 'invalid_request', 'amount_cents is required.');
    }
    const outcome = await service.updatePlanPrice(id, amountCents);
    if (outcome.kind === 'not_found') {
      throw new ApiError(404, 'price_not_found', 'The price does not exist.');
    }
    return context.json({ price: outcome.price });
  });

  routes.get('/billing/providers', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:read');
    const providers = await service.listProviders();
    return context.json({ providers });
  });

  routes.put('/billing/providers/:provider/:mode', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:manage');
    const provider = context.req.param('provider');
    const mode = context.req.param('mode');
    if ((provider !== 'dodo') || (mode !== 'test' && mode !== 'live')) {
      throw new ApiError(404, 'provider_not_found', 'The provider does not exist.');
    }
    const body = await readJsonBody(context);
    const apiKey = body['api_key'];
    const webhookSecret = body['webhook_secret'];
    const webhookSecretPrev = body['webhook_secret_prev'];
    const isActive = body['is_active'];
    if (
      (apiKey !== undefined && typeof apiKey !== 'string') ||
      (webhookSecret !== undefined && typeof webhookSecret !== 'string') ||
      (webhookSecretPrev !== undefined && typeof webhookSecretPrev !== 'string') ||
      (isActive !== undefined && typeof isActive !== 'boolean')
    ) {
      throw new ApiError(400, 'invalid_request', 'api_key, webhook_secret and webhook_secret_prev must be strings; is_active must be a boolean.');
    }
    const providerInput: {
      apiKey?: string;
      webhookSecret?: string;
      webhookSecretPrev?: string;
      isActive?: boolean;
    } = {};
    if (typeof apiKey === 'string') providerInput.apiKey = apiKey;
    if (typeof webhookSecret === 'string') providerInput.webhookSecret = webhookSecret;
    if (typeof webhookSecretPrev === 'string') providerInput.webhookSecretPrev = webhookSecretPrev;
    if (typeof isActive === 'boolean') providerInput.isActive = isActive;
    const outcome = await service.updateProvider(provider, mode, providerInput);
    if (outcome.kind === 'not_found') {
      throw new ApiError(404, 'provider_not_found', 'The provider does not exist.');
    }
    return context.json({ provider: outcome.provider });
  });

  routes.post('/billing/providers', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:manage');
    const body = await readJsonBody(context);
    const provider = body['provider'];
    const mode = body['mode'];
    const apiKey = body['api_key'];
    const webhookSecret = body['webhook_secret'];
    const webhookSecretPrev = body['webhook_secret_prev'];
    const isActive = body['is_active'];
    if (typeof provider !== 'string' || typeof mode !== 'string' ||
      (apiKey !== undefined && typeof apiKey !== 'string') ||
      (webhookSecret !== undefined && typeof webhookSecret !== 'string') ||
      (webhookSecretPrev !== undefined && typeof webhookSecretPrev !== 'string') ||
      (isActive !== undefined && typeof isActive !== 'boolean')) {
      throw new ApiError(400, 'invalid_request', 'provider and mode are required; api_key, webhook_secret and webhook_secret_prev must be strings; is_active must be a boolean.');
    }
    const providerInput: {
      provider: string;
      mode: string;
      apiKey?: string;
      webhookSecret?: string;
      webhookSecretPrev?: string;
      isActive?: boolean;
    } = { provider, mode };
    if (typeof apiKey === 'string') providerInput.apiKey = apiKey;
    if (typeof webhookSecret === 'string') providerInput.webhookSecret = webhookSecret;
    if (typeof webhookSecretPrev === 'string') providerInput.webhookSecretPrev = webhookSecretPrev;
    if (typeof isActive === 'boolean') providerInput.isActive = isActive;
    const outcome = await service.createProvider(providerInput);
    if (outcome.kind === 'already_exists') {
      throw new ApiError(409, 'provider_already_exists', 'A provider already exists for this provider and mode.');
    }
    return context.json({ provider: outcome.provider }, 201);
  });

  routes.delete('/billing/providers/:provider/:mode', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:manage');
    const provider = context.req.param('provider');
    const mode = context.req.param('mode');
    if ((provider !== 'dodo') || (mode !== 'test' && mode !== 'live')) {
      throw new ApiError(404, 'provider_not_found', 'The provider does not exist.');
    }
    const outcome = await service.deleteProvider(provider, mode);
    if (outcome.kind === 'not_found') {
      throw new ApiError(404, 'provider_not_found', 'The provider does not exist.');
    }
    if (outcome.kind === 'active') {
      throw new ApiError(400, 'provider_active', 'The active provider cannot be deleted.');
    }
    if (outcome.kind === 'in_use') {
      throw new ApiError(400, 'provider_in_use', 'The provider has active subscriptions and cannot be deleted.');
    }
    return context.json({ deleted: true });
  });

  routes.get('/billing/dodo-products', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:read');
    const products = await service.listDodoProducts();
    return context.json({ products });
  });

  routes.get('/billing/gift-codes', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:read');
    const page = await service.listGiftCodes({
      status: parseGiftCodeStatus(context.req.query('status')),
      cursor: queryCursor(context),
      limit: queryLimit(context),
    });
    if (page === null) throw new ApiError(400, 'invalid_cursor', 'The cursor does not identify a gift code.');
    return context.json({
      gift_codes: page.items,
      total_count: page.total_count,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
    });
  });

  routes.post('/billing/gift-codes', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:manage');
    const body = await readJsonBody(context);
    const planCode = body['plan_code'];
    const interval = body['interval'];
    const count = body['count'];
    const expiresInDays = body['expires_in_days'];
    if (typeof planCode !== 'string' || typeof interval !== 'string' || typeof count !== 'number' ||
      (expiresInDays !== undefined && typeof expiresInDays !== 'number')) {
      throw new ApiError(400, 'invalid_request', 'plan_code, interval and count are required.');
    }
    const giftInput: {
      planCode: string;
      interval: string;
      count: number;
      expiresInDays?: number;
    } = { planCode, interval, count };
    if (typeof expiresInDays === 'number') giftInput.expiresInDays = expiresInDays;
    const giftCodes = await service.createGiftCodes(giftInput, context.get('auth').sub);
    return context.json({ gift_codes: giftCodes }, 201);
  });

  routes.post('/billing/gift-codes/:id/revoke', async (context) => {
    requireHttps(context, allowInsecureHttp);
    await requirePermission(store, context, 'billing:manage');
    const id = requireUuid(context.req.param('id'), 'id');
    const outcome = await service.revokeGiftCode(id);
    if (outcome.kind === 'not_found') {
      throw new ApiError(404, 'gift_code_not_found', 'The gift code does not exist.');
    }
    if (outcome.kind === 'not_revocable') {
      throw new ApiError(409, 'gift_code_not_revocable', 'Only an unused gift code can be revoked.');
    }
    return context.json({ gift_code: outcome.giftCode });
  });

  return routes;
}
