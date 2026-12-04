import { Hono } from 'hono';
import { ApiError } from '../app.js';
import { queryLimit } from '../admin/console.js';
import type { AuthenticatedEnvironment } from '../middleware/authentication.js';
import { handleBillingWebhook } from '../billing/webhook.js';
import type { BillingService } from '../billing/service.js';
import type { BillingPaymentCursor, BillingSubscription } from '../billing/types.js';

/**
 * User billing routes (System Design v1.55 §5.1) and the public webhook
 * entry. User routes mount under the JWT middleware in auth/app.ts;
 * the webhook route mounts on the public app root — it must never pass
 * through requireAccessToken (Dodo has no user session; the signature is
 * its credential).
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const ISO_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/;

function subscriptionView(subscription: BillingSubscription): Record<string, unknown> {
  return {
    id: subscription.id,
    provider: subscription.provider,
    plan_code: subscription.planCode,
    status: subscription.status,
    current_period_start: subscription.currentPeriodStart.toISOString(),
    current_period_end: subscription.currentPeriodEnd.toISOString(),
    cancel_at_period_end: subscription.cancelAtPeriodEnd,
    source: subscription.source,
  };
}

function encodePaymentCursor(cursor: BillingPaymentCursor): string {
  const text = `${cursor.paidAt ?? ''}|${cursor.id}`;
  return Buffer.from(text, 'utf8').toString('base64url');
}

function decodePaymentCursor(value: string): BillingPaymentCursor | null {
  if (!BASE64URL_PATTERN.test(value)) return null;
  let decoded: Buffer;
  try {
    decoded = Buffer.from(value, 'base64url');
  } catch {
    return null;
  }
  if (decoded.toString('base64url') !== value) return null;
  const text = decoded.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(decoded)) return null;
  const separator = text.indexOf('|');
  if (separator < 0 || separator !== text.lastIndexOf('|')) return null;
  const paidAt = text.slice(0, separator);
  const id = text.slice(separator + 1);
  if (!UUID_PATTERN.test(id)) return null;
  if (paidAt === '') return { paidAt: null, id };
  if (!ISO_TIMESTAMP_PATTERN.test(paidAt)) return null;
  const date = new Date(paidAt);
  if (Number.isNaN(date.getTime())) return null;
  return { paidAt: date.toISOString(), id };
}

function readPlanBody(body: unknown): { planCode: string; interval: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'invalid_request', 'The request body must be a JSON object.');
  }
  const record = body as Record<string, unknown>;
  const planCode = record['plan_code'];
  const interval = record['interval'];
  if (typeof planCode !== 'string' || typeof interval !== 'string') {
    throw new ApiError(400, 'invalid_request', 'plan_code and interval are required.');
  }
  return { planCode, interval };
}

async function readJsonBody(context: { req: { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await context.req.json();
  } catch {
    throw new ApiError(400, 'invalid_request', 'The request body must be valid JSON.');
  }
}

export function createBillingRoutes(service: BillingService): Hono<AuthenticatedEnvironment> {
  const routes = new Hono<AuthenticatedEnvironment>();

  routes.post('/checkout', async (context) => {
    const { planCode, interval } = readPlanBody(await readJsonBody(context));
    const result = await service.createCheckout(context.get('auth').sub, planCode, interval);
    return context.json({ checkout_url: result.checkoutUrl });
  });

  routes.get('/subscription', async (context) => {
    const view = await service.getBillingOverview(context.get('auth').sub);
    return context.json({
      plan: {
        code: view.plan.code,
        name: view.plan.name,
        storage_limit_bytes: view.plan.storageLimitBytes,
        mcp_monthly_limit: view.plan.mcpMonthlyLimit,
        browser_extension: view.plan.browserExtension,
      },
      subscription: view.subscription === null ? null : subscriptionView(view.subscription),
      usage: {
        storage_used_bytes: view.usage.storageUsedBytes,
        mcp_used: view.usage.mcpUsed,
      },
      billing_configured: view.billingConfigured,
    });
  });

  routes.get('/payments', async (context) => {
    const limit = queryLimit(context);
    const rawCursor = context.req.query('cursor');
    const cursor = rawCursor === undefined ? null : decodePaymentCursor(rawCursor);
    if (rawCursor !== undefined && cursor === null) {
      throw new ApiError(400, 'invalid_cursor', 'The cursor is invalid.');
    }
    const page = await service.getPayments(context.get('auth').sub, limit, cursor);
    return context.json({
      payments: page.payments.map((payment) => ({
        id: payment.id,
        subscription_id: payment.subscriptionId,
        provider: payment.provider,
        amount_cents: payment.amountCents,
        currency: payment.currency,
        status: payment.status,
        charge_type: payment.chargeType,
        paid_at: payment.paidAt === null ? null : payment.paidAt.toISOString(),
      })),
      has_more: page.hasMore,
      next_cursor: page.nextCursor === null ? null : encodePaymentCursor(page.nextCursor),
    });
  });

  routes.post('/cancel', async (context) => {
    const subscription = await service.cancelSubscription(context.get('auth').sub);
    return context.json({ subscription: subscriptionView(subscription) });
  });

  routes.post('/change-plan', async (context) => {
    const { planCode, interval } = readPlanBody(await readJsonBody(context));
    const subscription = await service.changePlan(context.get('auth').sub, planCode, interval);
    return context.json({ subscription: subscriptionView(subscription) });
  });

  routes.post('/gift/redeem', async (context) => {
    const body = await readJsonBody(context);
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new ApiError(400, 'invalid_request', 'The request body must be a JSON object.');
    }
    const code = (body as Record<string, unknown>)['code'];
    if (typeof code !== 'string') {
      throw new ApiError(400, 'invalid_request', 'code is required.');
    }
    const subscription = await service.redeemGift(context.get('auth').sub, code);
    return context.json({ subscription: subscriptionView(subscription) });
  });

  return routes;
}

export function createBillingWebhookRoutes(service: BillingService): Hono {
  const routes = new Hono();

  routes.post('/webhooks', async (context) => {
    // The raw body is the signed content: never parse it before verifying.
    const rawBody = Buffer.from(await context.req.arrayBuffer());
    const outcome = await handleBillingWebhook(service, rawBody, {
      webhookId: context.req.header('webhook-id') ?? '',
      timestamp: context.req.header('webhook-timestamp') ?? '',
      signature: context.req.header('webhook-signature') ?? '',
    });
    return context.json({ received: true, duplicate: outcome.outcome === 'duplicate' });
  });

  return routes;
}

/**
 * Public billing routes (no JWT): the landing pricing section reads its
 * amounts from here. Only display fields are returned; see
 * BillingService.getPublicPlans.
 */
export function createBillingPublicRoutes(service: BillingService): Hono {
  const routes = new Hono();

  routes.get('/plans', async (context) => {
    const plans = await service.getPublicPlans();
    return context.json({
      plans: plans.map((plan) => ({
        code: plan.code,
        name: plan.name,
        storage_limit_bytes: plan.storageLimitBytes,
        mcp_monthly_limit: plan.mcpMonthlyLimit,
        browser_extension: plan.browserExtension,
        prices: plan.prices.map((price) => ({
          interval: price.interval,
          amount_cents: price.amountCents,
          currency: price.currency,
        })),
      })),
    });
  });

  return routes;
}
