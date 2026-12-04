/**
 * Dodo Payments adapter for the BillingProvider interface
 * (System Design v1.55 §3.1/§5, billing V1 step 2).
 *
 * Pure adapter: baseUrl, apiKey and both webhook secrets are passed in by
 * the caller (decrypted from billing_providers in step 3+); this module
 * never reads environment variables or the database, and never calls the
 * live API. Test mode is selected by passing the test base URL
 * (DODO_TEST_BASE_URL); there is no separate mode flag.
 *
 * Endpoint reference (all verified against docs.dodopayments.com):
 * - POST /checkouts — create checkout session (checkout-sessions/create)
 * - POST /products — create product (products/post-products)
 * - GET /products — list products (products/get-products)
 * - GET /subscriptions/{id} — retrieve subscription (Go SDK + subscription
 *   integration guide; path also visible in dodopayments-go subscription.go)
 * - GET /payments/{id} — retrieve payment (webhook renewed handler needs
 *   the renewal amount; payment webhook data carries the same fields)
 * - PATCH /subscriptions/{id} — update subscription: {status: 'cancelled'}
 *   cancels immediately, {cancel_at_next_billing_date: true} cancels at
 *   period end (subscription integration guide)
 * - POST /subscriptions/{id}/change-plan — change plan (Go SDK + guide)
 * - Webhooks — Standard Webhooks HMAC-SHA256 over
 *   `{webhook-id}.{webhook-timestamp}.{raw body}`, key = base64-decoded
 *   secret after stripping the `whsec_` prefix, signature header holds
 *   space-separated `v1,<base64>` entries
 *   (developer-resources/webhooks)
 *
 * Status mapping: only Dodo `active` / `past_due` grant access in our
 * canonical model. Dodo `cancelled` maps to `expired` (ended, will not
 * renew); `pending` / `on_hold` / `paused` grant no access and map to
 * `failed`. Unknown statuses map to `failed` (fail closed: no access on a
 * state we do not understand). Our rows are created on the
 * `subscription.active` webhook, so `pending` should not normally appear
 * here; the mapping is defensive.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  BillingCheckout,
  BillingCheckoutInput,
  BillingCreateProductInput,
  BillingListProductsOptions,
  BillingProvider,
  BillingProviderPayment,
  BillingProviderProduct,
  BillingProviderSubscription,
  BillingSubscriptionStatus,
  BillingWebhookVerificationInput,
} from './types.js';

/** Dodo API base URL for test mode. */
export const DODO_TEST_BASE_URL = 'https://test.dodopayments.com';

/** Dodo API base URL for live mode. */
export const DODO_LIVE_BASE_URL = 'https://live.dodopayments.com';

const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
/** Subscription period for products we create: 20 years, so a monthly or
 * yearly plan keeps renewing instead of expiring after one cycle (Dodo
 * recommends a period much longer than the payment frequency). */
const SUBSCRIPTION_PERIOD_COUNT = 20;

export interface DodoBillingAdapterConfig {
  /** Dodo API base URL (DODO_TEST_BASE_URL or DODO_LIVE_BASE_URL). */
  readonly baseUrl: string;
  /** Dodo API key (Bearer token). */
  readonly apiKey: string;
  /** Current webhook signing secret (`whsec_...`), or null if not configured. */
  readonly webhookSecret: string | null;
  /** Previous webhook signing secret, kept during Dodo's 24h rotation
   * overlap; null when there is none. */
  readonly webhookSecretPrev: string | null;
  /** Injectable fetch (tests pass a mock). Defaults to global fetch. */
  readonly fetchImpl?: typeof fetch;
  /** Per-request timeout in milliseconds. Defaults to 10_000. */
  readonly requestTimeoutMs?: number;
}

export type DodoCreateProductInput = BillingCreateProductInput;

export type DodoListProductsOptions = BillingListProductsOptions;

/** One Dodo product, as returned by createProduct / listProducts. */
export interface DodoProduct extends BillingProviderProduct {
  readonly taxCategory: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** One Dodo payment, as returned by getPayment. */
export interface DodoPayment {
  readonly paymentId: string;
  readonly totalAmountCents: number;
  readonly currency: string;
  readonly status: string;
  readonly chargeType: string | null;
  readonly subscriptionId: string | null;
  readonly createdAt: Date;
}

/** Error thrown for any failed Dodo call. `status` is the HTTP status, or
 * 0 for transport / timeout / malformed-response failures. */
export class DodoBillingError extends Error {
  readonly status: number;
  readonly dodoCode: string | undefined;

  constructor(message: string, status = 0, dodoCode?: string) {
    super(message);
    this.name = 'DodoBillingError';
    this.status = status;
    this.dodoCode = dodoCode;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asBoolean(value: unknown): boolean {
  return value === true;
}

function asStringMap(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (record === null) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === 'string') {
      out[key] = entry;
    }
  }
  return out;
}

function parseErrorBody(text: string): { message: string | null; code: string | null } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { message: null, code: null };
  }
  const record = asRecord(parsed);
  if (record === null) {
    return { message: null, code: null };
  }
  const nested = asRecord(record['error']);
  const message =
    asString(record['message']) ?? (nested === null ? null : asString(nested['message']));
  const code = asString(record['code']) ?? (nested === null ? null : asString(nested['code']));
  return { message, code };
}

function parseDate(value: unknown, field: string): Date {
  const text = asString(value);
  if (text === null) {
    throw new DodoBillingError(`Dodo subscription is missing ${field}.`);
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new DodoBillingError(`Dodo subscription has an invalid ${field}: ${text}.`);
  }
  return date;
}

/**
 * Maps a Dodo subscription status to our canonical set. Only `active` and
 * `past_due` grant access; everything else maps to a no-access state.
 */
export function mapDodoSubscriptionStatus(status: string): BillingSubscriptionStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'past_due':
      return 'past_due';
    case 'expired':
      return 'expired';
    case 'failed':
      return 'failed';
    case 'cancelled':
      // Ended by merchant/customer; will not renew.
      return 'expired';
    case 'pending':
    case 'on_hold':
    case 'paused':
    default:
      // No access, and not a clean end: payment never completed (pending),
      // access revoked pending a new payment method (on_hold), or paused.
      // Unknown future statuses fail closed to no access.
      return 'failed';
  }
}

function mapDodoProduct(data: Record<string, unknown>): DodoProduct {
  const productId = asString(data['product_id']);
  if (productId === null) {
    throw new DodoBillingError('Dodo product response is missing product_id.');
  }
  const priceDetail = asRecord(data['price_detail']);
  const priceCents = asNumber(data['price']) ?? (priceDetail === null ? null : asNumber(priceDetail['price']));
  const currency =
    asString(data['currency']) ?? (priceDetail === null ? null : asString(priceDetail['currency']));
  return {
    productId,
    name: asString(data['name']),
    priceCents,
    currency,
    isRecurring: asBoolean(data['is_recurring']),
    taxCategory: asString(data['tax_category']),
    metadata: asStringMap(data['metadata']),
    createdAt: asString(data['created_at']) ?? '',
    updatedAt: asString(data['updated_at']) ?? '',
  };
}

function decodeBase64(value: string): Buffer | null {
  if (value === '') {
    return null;
  }
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === 0 ? null : decoded;
}

function decodeWebhookSecret(secret: string): Buffer | null {
  const stripped = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  return decodeBase64(stripped);
}

function verifyWithSecret(
  rawBody: Buffer,
  webhookId: string,
  timestamp: string,
  signature: string,
  secret: string,
): boolean {
  const key = decodeWebhookSecret(secret);
  if (key === null) {
    return false;
  }
  const signed = Buffer.concat([Buffer.from(`${webhookId}.${timestamp}.`, 'utf8'), rawBody]);
  const expected = createHmac('sha256', key).update(signed).digest();
  const candidates = signature
    .split(/\s+/)
    .filter((entry) => entry.startsWith('v1,'))
    .map((entry) => entry.slice('v1,'.length));
  for (const candidate of candidates) {
    const received = decodeBase64(candidate);
    if (
      received !== null &&
      received.length === expected.length &&
      timingSafeEqual(received, expected)
    ) {
      return true;
    }
  }
  return false;
}

export class DodoBillingAdapter implements BillingProvider {
  readonly id = 'dodo' as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly webhookSecret: string | null;
  private readonly webhookSecretPrev: string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;

  constructor(config: DodoBillingAdapterConfig) {
    const baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
    if (baseUrl === '') {
      throw new DodoBillingError('Dodo baseUrl is required.');
    }
    if (config.apiKey.trim() === '') {
      throw new DodoBillingError('Dodo apiKey is required.');
    }
    this.baseUrl = baseUrl;
    this.apiKey = config.apiKey;
    this.webhookSecret = config.webhookSecret;
    this.webhookSecretPrev = config.webhookSecretPrev;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
    this.requestTimeoutMs = config.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private async requestJson<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let response: Response;
    const init: RequestInit = {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new DodoBillingError(
          `Dodo request ${method} ${path} timed out after ${this.requestTimeoutMs}ms.`,
          0,
        );
      }
      const detail = error instanceof Error ? error.message : String(error);
      throw new DodoBillingError(`Dodo request ${method} ${path} failed: ${detail}`, 0);
    }
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new DodoBillingError(
        `Dodo response for ${method} ${path} could not be read: ${detail}`,
        response.status,
      );
    }
    if (!response.ok) {
      const parsed = parseErrorBody(text);
      const message = parsed.message ?? `Dodo request failed with HTTP ${response.status}.`;
      throw new DodoBillingError(message, response.status, parsed.code ?? undefined);
    }
    if (text.trim() === '') {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new DodoBillingError(
        `Dodo returned invalid JSON for ${method} ${path}.`,
        response.status,
      );
    }
  }

  async createCheckout(input: BillingCheckoutInput): Promise<BillingCheckout> {
    const data = await this.requestJson<Record<string, unknown>>('POST', '/checkouts', {
      product_cart: [{ product_id: input.providerProductId, quantity: 1 }],
      customer: { email: input.customerEmail },
      return_url: input.returnUrl,
      metadata: { plan_code: input.planCode, interval: input.interval },
    });
    const checkoutUrl = asString(data['checkout_url']);
    if (checkoutUrl === null) {
      throw new DodoBillingError('Dodo checkout response is missing checkout_url.');
    }
    return { checkoutUrl };
  }

  async cancelSubscription(providerSubscriptionId: string, atPeriodEnd: boolean): Promise<void> {
    const path = `/subscriptions/${encodeURIComponent(providerSubscriptionId)}`;
    if (atPeriodEnd) {
      await this.requestJson<unknown>('PATCH', path, { cancel_at_next_billing_date: true });
    } else {
      await this.requestJson<unknown>('PATCH', path, { status: 'cancelled' });
    }
  }

  async changePlan(providerSubscriptionId: string, providerProductId: string): Promise<void> {
    await this.requestJson<unknown>(
      'POST',
      `/subscriptions/${encodeURIComponent(providerSubscriptionId)}/change-plan`,
      {
        product_id: providerProductId,
        quantity: 1,
        proration_billing_mode: 'prorated_immediately',
        on_payment_failure: 'prevent_change',
      },
    );
  }

  async getSubscription(
    providerSubscriptionId: string,
  ): Promise<BillingProviderSubscription | null> {
    let data: Record<string, unknown>;
    try {
      data = await this.requestJson<Record<string, unknown>>(
        'GET',
        `/subscriptions/${encodeURIComponent(providerSubscriptionId)}`,
      );
    } catch (error) {
      if (error instanceof DodoBillingError && error.status === 404) {
        return null;
      }
      throw error;
    }
    const subscriptionId = asString(data['subscription_id']);
    if (subscriptionId === null) {
      throw new DodoBillingError('Dodo subscription response is missing subscription_id.');
    }
    const status = asString(data['status']);
    if (status === null) {
      throw new DodoBillingError('Dodo subscription response is missing status.');
    }
    const previousBillingDate = data['previous_billing_date'];
    const currentPeriodStart =
      previousBillingDate === null || previousBillingDate === undefined
        ? parseDate(data['created_at'], 'created_at')
        : parseDate(previousBillingDate, 'previous_billing_date');
    return {
      providerSubscriptionId: subscriptionId,
      status: mapDodoSubscriptionStatus(status),
      currentPeriodStart,
      currentPeriodEnd: parseDate(data['next_billing_date'], 'next_billing_date'),
      cancelAtPeriodEnd: asBoolean(data['cancel_at_next_billing_date']),
    };
  }

  async getPayment(paymentId: string): Promise<BillingProviderPayment | null> {
    let data: Record<string, unknown>;
    try {
      data = await this.requestJson<Record<string, unknown>>(
        'GET',
        `/payments/${encodeURIComponent(paymentId)}`,
      );
    } catch (error) {
      if (error instanceof DodoBillingError && error.status === 404) {
        return null;
      }
      throw error;
    }
    const id = asString(data['payment_id']);
    if (id === null) {
      throw new DodoBillingError('Dodo payment response is missing payment_id.');
    }
    const totalAmount = asNumber(data['total_amount']);
    if (totalAmount === null) {
      throw new DodoBillingError('Dodo payment response is missing total_amount.');
    }
    const currency = asString(data['currency']);
    if (currency === null) {
      throw new DodoBillingError('Dodo payment response is missing currency.');
    }
    const status = asString(data['status']);
    if (status === null) {
      throw new DodoBillingError('Dodo payment response is missing status.');
    }
    const chargeType = data['charge_type'];
    const subscriptionId = asString(data['subscription_id']);
    return {
      providerPaymentId: id,
      totalAmountCents: totalAmount,
      currency,
      status,
      chargeType: typeof chargeType === 'string' ? chargeType : null,
      subscriptionId,
      createdAt: parseDate(data['created_at'], 'created_at'),
    };
  }

  async createProduct(input: DodoCreateProductInput): Promise<DodoProduct> {
    const currency = input.currency ?? 'USD';
    const interval = input.interval === 'month' ? 'Month' : 'Year';
    const data = await this.requestJson<Record<string, unknown>>('POST', '/products', {
      name: input.name,
      price: {
        type: 'recurring_price',
        currency,
        price: input.amountCents,
        discount: 0,
        payment_frequency_count: 1,
        payment_frequency_interval: interval,
        subscription_period_count: SUBSCRIPTION_PERIOD_COUNT,
        subscription_period_interval: 'Year',
        purchasing_power_parity: false,
      },
      tax_category: 'saas',
      metadata: { plan_code: input.planCode, interval: input.interval },
    });
    return mapDodoProduct(data);
  }

  async listProducts(options: DodoListProductsOptions = {}): Promise<DodoProduct[]> {
    const pageSize = Math.min(100, Math.max(1, options.pageSize ?? 100));
    const params = new URLSearchParams({
      recurring: String(options.recurring ?? true),
      page_size: String(pageSize),
      page_number: '0',
    });
    if (options.includeArchived === true) {
      params.set('archived', 'true');
    }
    const data = await this.requestJson<Record<string, unknown>>('GET', `/products?${params}`);
    const items = data['items'];
    if (!Array.isArray(items)) {
      throw new DodoBillingError('Dodo product list response is missing items.');
    }
    const products: DodoProduct[] = [];
    for (const item of items) {
      const record = asRecord(item);
      if (record === null) {
        throw new DodoBillingError('Dodo product list contains a non-object item.');
      }
      products.push(mapDodoProduct(record));
    }
    return products;
  }

  /**
   * Archives a product (Dodo: DELETE /products/{id}). Archived products
   * are hidden from new checkouts; existing subscriptions keep working.
   * A 404 (already archived or never existed) is not an error here.
   */
  async archiveProduct(productId: string): Promise<void> {
    try {
      await this.requestJson<unknown>('DELETE', `/products/${encodeURIComponent(productId)}`);
    } catch (error) {
      if (error instanceof DodoBillingError && error.status === 404) return;
      throw error;
    }
  }

  /**
   * Verifies a Standard Webhooks signature. Tries the current secret first,
   * then the previous secret (Dodo keeps the old secret valid for 24h after
   * rotation). Returns false — never throws — on any failure, so the caller
   * can answer 401.
   *
   * Note: the 5-minute timestamp window from the Standard Webhooks spec is
   * intentionally NOT enforced here. Dodo retries a delivery up to 8 times
   * reusing the original webhook-id (and timestamp), so a strict window
   * would turn a >5 minute outage into a permanently lost event. Replay
   * protection comes from webhook-id dedupe in the webhook_events table
   * (step 3), which makes a replayed genuine delivery a no-op. The
   * timestamp is still required and must be numeric, and it is part of the
   * signed content.
   */
  async verifyWebhook(input: BillingWebhookVerificationInput): Promise<boolean> {
    const { rawBody, webhookId, timestamp, signature } = input;
    if (!Buffer.isBuffer(rawBody) || webhookId === '' || timestamp === '' || signature === '') {
      return false;
    }
    if (!/^\d+$/.test(timestamp)) {
      return false;
    }
    const secrets = [this.webhookSecret, this.webhookSecretPrev];
    for (const secret of secrets) {
      if (secret === null || secret === '') {
        continue;
      }
      if (verifyWithSecret(rawBody, webhookId, timestamp, signature, secret)) {
        return true;
      }
    }
    return false;
  }
}
