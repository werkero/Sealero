import { ApiError } from '../app.js';
import { mapDodoSubscriptionStatus } from './dodo.js';
import type { BillingService } from './service.js';
import type {
  BillingPlanCode,
  BillingSubscription,
} from './types.js';

/**
 * Webhook normalization + processing (System Design v1.55 §5.1). Dodo
 * signs the raw body (Standard Webhooks, verified by the adapter); the
 * handler dedupes on webhook_events (provider, webhook_id), then applies
 * each event idempotently: subscription upserts expire superseded rows,
 * payment inserts ignore duplicates. A failed event keeps its row as
 * failed so Dodo's retry re-runs it; only already-processed events are
 * skipped as duplicates.
 *
 * Verified Dodo payload shapes (docs.dodopayments.com, webhook intents):
 * envelope {business_id, type, timestamp, data}; subscription data carries
 * subscription_id / product_id / status / previous_billing_date /
 * next_billing_date / cancel_at_next_billing_date / customer {email} /
 * metadata / payment_id (renewed only); payment data carries payment_id /
 * total_amount / currency / status / charge_type (new / renewal /
 * plan_change / on_demand / null) / subscription_id / subscription_ids /
 * customer / created_at.
 */

export interface BillingWebhookHeaders {
  readonly webhookId: string;
  readonly timestamp: string;
  readonly signature: string;
}

export type BillingWebhookOutcome =
  | { readonly outcome: 'processed' }
  | { readonly outcome: 'duplicate' };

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

function parseDate(value: unknown, field: string): Date {
  const text = asString(value);
  if (text === null) throw new Error(`Webhook payload is missing ${field}.`);
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new Error(`Webhook payload has an invalid ${field}: ${text}.`);
  return date;
}

function isPlanCode(value: string): value is BillingPlanCode {
  return value === 'free' || value === 'pro' || value === 'cloud';
}

/** Only subscription charge types are recorded; one-time / on-demand charges are not subscription billing. */
function mapChargeType(value: unknown): 'new' | 'renewal' | 'plan_change' | null {
  if (value === 'new' || value === 'renewal' || value === 'plan_change') return value;
  return null;
}

const SUBSCRIPTION_EVENTS = new Set([
  'subscription.active',
  'subscription.updated',
  'subscription.renewed',
  'subscription.past_due',
  'subscription.on_hold',
  'subscription.paused',
  'subscription.unpaused',
  'subscription.plan_changed',
  'subscription.cancelled',
  'subscription.expired',
  'subscription.failed',
]);

export async function handleBillingWebhook(
  service: BillingService,
  rawBody: Buffer,
  headers: BillingWebhookHeaders,
  now: Date = new Date(),
): Promise<BillingWebhookOutcome> {
  const built = await service.buildProviderAdapter();
  if (built === null) {
    throw new ApiError(503, 'billing_unavailable', 'Billing is not configured.');
  }
  const verified = await built.adapter.verifyWebhook({
    rawBody,
    webhookId: headers.webhookId,
    timestamp: headers.timestamp,
    signature: headers.signature,
  });
  if (!verified) {
    throw new ApiError(401, 'invalid_webhook_signature', 'The webhook signature is invalid.');
  }

  let envelope: unknown;
  try {
    envelope = JSON.parse(rawBody.toString('utf8')) as unknown;
  } catch {
    throw new ApiError(400, 'invalid_webhook_payload', 'The webhook body must be valid JSON.');
  }
  const record = asRecord(envelope);
  const eventType = record === null ? null : asString(record['type']);
  const data = record === null ? null : asRecord(record['data']);
  if (eventType === null || data === null) {
    throw new ApiError(400, 'invalid_webhook_payload', 'The webhook body is missing type or data.');
  }

  const store = service.store;
  const claimedId = await store.insertBillingWebhookEvent(
    built.provider.provider,
    headers.webhookId,
    eventType,
    rawBody.toString('utf8'),
    now,
  );
  if (claimedId === null) {
    const existing = await store.getBillingWebhookEvent(built.provider.provider, headers.webhookId);
    if (existing !== null && existing.status === 'processed') {
      return { outcome: 'duplicate' };
    }
    // Received/failed before (a retry): re-run processing below. The row
    // id for marking is fetched after processing.
  }
  const eventRowId = claimedId ?? (await store.getBillingWebhookEvent(
    built.provider.provider,
    headers.webhookId,
  ))?.id;
  if (eventRowId === undefined) {
    throw new ApiError(503, 'billing_unavailable', 'The webhook event could not be recorded.');
  }

  try {
    await processBillingEvent(service, eventType, data);
    await store.markBillingWebhookEvent(eventRowId, 'processed', null, now);
    return { outcome: 'processed' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Unknown error';
    await store.markBillingWebhookEvent(eventRowId, 'failed', detail.slice(0, 500), now);
    throw error;
  }
}

async function resolveSubscriptionUser(
  service: BillingService,
  providerSubscriptionId: string,
  data: Record<string, unknown>,
): Promise<string | null> {
  const store = service.store;
  const existing = await store.getBillingSubscriptionByProviderId('dodo', providerSubscriptionId);
  if (existing !== null) return existing.userId;
  const metadata = asRecord(data['metadata']);
  const metadataUserId = metadata === null ? null : asString(metadata['user_id']);
  if (metadataUserId !== null) {
    const user = await store.findUserById(metadataUserId);
    if (user !== null) return user.id;
  }
  const customer = asRecord(data['customer']);
  const email = customer === null ? null : asString(customer['email']);
  if (email === null) return null;
  const user = await store.findUserByEmail(email);
  return user === null ? null : user.id;
}

async function resolvePlanCode(
  service: BillingService,
  data: Record<string, unknown>,
): Promise<BillingPlanCode | null> {
  // product_id is the live truth of the current plan: Dodo does not update
  // the checkout-time metadata on a plan change, so metadata.plan_code can
  // be stale (e.g. still "pro" after switching to Cloud) and must not win.
  const productId = asString(data['product_id']);
  if (productId !== null) {
    const price = await service.store.findBillingPlanPriceByProductId('dodo', productId);
    if (price !== null) return price.planCode;
  }
  const metadata = asRecord(data['metadata']);
  const metadataPlan = metadata === null ? null : asString(metadata['plan_code']);
  if (metadataPlan !== null && isPlanCode(metadataPlan)) return metadataPlan;
  return null;
}

async function processSubscriptionEvent(
  service: BillingService,
  eventType: string,
  data: Record<string, unknown>,
): Promise<void> {
  const subscriptionId = asString(data['subscription_id']);
  if (subscriptionId === null) throw new Error('Subscription webhook is missing subscription_id.');
  const status = asString(data['status']);
  if (status === null) throw new Error('Subscription webhook is missing status.');
  const userId = await resolveSubscriptionUser(service, subscriptionId, data);
  if (userId === null) {
    throw new Error(`Cannot resolve a user for subscription ${subscriptionId}.`);
  }
  const store = service.store;
  const existing = await store.getBillingSubscriptionByProviderId('dodo', subscriptionId);

  if (eventType === 'subscription.cancelled') {
    const cancelAtPeriodEnd = asBoolean(data['cancel_at_next_billing_date']);
    if (cancelAtPeriodEnd) {
      // Still active until the period ends: only set the flag.
      if (existing !== null) {
        await store.updateBillingSubscription('dodo', subscriptionId, { cancelAtPeriodEnd: true });
      }
      return;
    }
    // Immediate cancel: the subscription is over now.
    const planCode = await resolvePlanCode(service, data);
    if (planCode === null) throw new Error(`Cannot resolve a plan for subscription ${subscriptionId}.`);
    const periodStart = data['previous_billing_date'] === null || data['previous_billing_date'] === undefined
      ? parseDate(data['created_at'], 'created_at')
      : parseDate(data['previous_billing_date'], 'previous_billing_date');
    await store.upsertBillingSubscription({
      userId,
      provider: 'dodo',
      providerCustomerId: readCustomerId(data),
      providerSubscriptionId: subscriptionId,
      planCode,
      status: 'expired',
      currentPeriodStart: periodStart,
      currentPeriodEnd: parseDate(data['next_billing_date'], 'next_billing_date'),
      cancelAtPeriodEnd: true,
      source: 'checkout',
    });
    return;
  }

  const planCode = await resolvePlanCode(service, data);
  if (planCode === null) throw new Error(`Cannot resolve a plan for subscription ${subscriptionId}.`);
  const periodStart = data['previous_billing_date'] === null || data['previous_billing_date'] === undefined
    ? parseDate(data['created_at'], 'created_at')
    : parseDate(data['previous_billing_date'], 'previous_billing_date');
  const upserted = await store.upsertBillingSubscription({
    userId,
    provider: 'dodo',
    providerCustomerId: readCustomerId(data),
    providerSubscriptionId: subscriptionId,
    planCode,
    status: mapDodoSubscriptionStatus(status),
    currentPeriodStart: periodStart,
    currentPeriodEnd: parseDate(data['next_billing_date'], 'next_billing_date'),
    cancelAtPeriodEnd: asBoolean(data['cancel_at_next_billing_date']),
    source: 'checkout',
  });

  if (eventType === 'subscription.renewed') {
    // Dodo sends renewed alongside payment.succeeded, but the renewed
    // payload only carries the payment id: fetch the payment to record it.
    const paymentId = asString(data['payment_id']);
    if (paymentId !== null) {
      const built = await service.buildProviderAdapter();
      if (built === null) throw new Error('Billing is not configured.');
      const payment = await built.adapter.getPayment(paymentId);
      if (payment === null) throw new Error(`Renewal payment ${paymentId} was not found.`);
      const chargeType = mapChargeType(payment.chargeType) ?? 'renewal';
      await store.insertBillingPayment({
        userId,
        subscriptionId: upserted.id,
        provider: 'dodo',
        providerPaymentId: payment.providerPaymentId,
        amountCents: payment.totalAmountCents,
        currency: payment.currency,
        status: payment.status === 'succeeded' ? 'succeeded' : 'processing',
        chargeType,
        paidAt: payment.status === 'succeeded' ? payment.createdAt : null,
      });
    }
  }
}

function readCustomerId(data: Record<string, unknown>): string | null {
  const customer = asRecord(data['customer']);
  if (customer === null) return null;
  return asString(customer['customer_id']);
}

async function processPaymentEvent(
  service: BillingService,
  eventType: string,
  data: Record<string, unknown>,
): Promise<void> {
  const paymentId = asString(data['payment_id']);
  if (paymentId === null) throw new Error('Payment webhook is missing payment_id.');
  const amount = asNumber(data['total_amount']);
  if (amount === null) throw new Error('Payment webhook is missing total_amount.');
  const currency = asString(data['currency']);
  if (currency === null) throw new Error('Payment webhook is missing currency.');
  const chargeType = mapChargeType(data['charge_type']);
  // One-time / on-demand charges are not subscription billing: record the
  // event receipt only, no payment row.
  if (chargeType === null) return;
  const subscriptionIds = data['subscription_ids'];
  const firstSubscriptionId = Array.isArray(subscriptionIds)
    ? asString(subscriptionIds[0])
    : null;
  const providerSubscriptionId = asString(data['subscription_id']) ?? firstSubscriptionId;
  let subscription: BillingSubscription | null = null;
  let userId: string | null = null;
  if (providerSubscriptionId !== null) {
    subscription = await service.store.getBillingSubscriptionByProviderId('dodo', providerSubscriptionId);
    userId = subscription === null ? null : subscription.userId;
  }
  if (userId === null) {
    const customer = asRecord(data['customer']);
    const email = customer === null ? null : asString(customer['email']);
    if (email !== null) {
      const user = await service.store.findUserByEmail(email);
      userId = user === null ? null : user.id;
    }
  }
  if (userId === null) {
    throw new Error(`Cannot resolve a user for payment ${paymentId}.`);
  }
  const paidAt = eventType === 'payment.succeeded' ? parseDate(data['created_at'], 'created_at') : null;
  await service.store.insertBillingPayment({
    userId,
    subscriptionId: subscription === null ? null : subscription.id,
    provider: 'dodo',
    providerPaymentId: paymentId,
    amountCents: amount,
    currency,
    status: eventType === 'payment.succeeded' ? 'succeeded' : 'failed',
    chargeType,
    paidAt,
  });
}

async function processBillingEvent(
  service: BillingService,
  eventType: string,
  data: Record<string, unknown>,
): Promise<void> {
  if (SUBSCRIPTION_EVENTS.has(eventType)) {
    await processSubscriptionEvent(service, eventType, data);
    return;
  }
  if (eventType === 'payment.succeeded' || eventType === 'payment.failed') {
    await processPaymentEvent(service, eventType, data);
    return;
  }
  // Any other event type (refunds, disputes, invoices, ...): acknowledged
  // and ignored; the receipt stays in webhook_events.
}
