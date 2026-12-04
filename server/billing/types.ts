/**
 * Billing canonical model + provider adapter interface
 * (System Design v1.55 §3.1, billing V1 step 1 skeleton).
 *
 * The adapter translates between one payment provider (Dodo first) and our
 * canonical model: provider statuses are mapped to BillingSubscriptionStatus
 * inside the adapter, and provider webhooks pass through verifyWebhook
 * before any internal processing. No provider implementation, no routes,
 * no pages in this step.
 */

/** Payment-provider adapters. 'dodo' is the first; extend for Stripe etc. */
export type BillingProviderId = 'dodo';

/**
 * Owner of a subscriptions row: a payment provider, or 'gift' for a
 * gift-code redemption (no provider, no auto-renew, provider_subscription_id
 * is the gift code).
 */
export type BillingSubscriptionProvider = BillingProviderId | 'gift';

/**
 * Canonical subscription status set. Cancellation is the
 * cancel_at_period_end flag, not a status.
 */
export type BillingSubscriptionStatus = 'active' | 'past_due' | 'expired' | 'failed';

/** Plan catalog (plans table seed). */
export type BillingPlanCode = 'free' | 'pro' | 'cloud';

export type BillingInterval = 'month' | 'year';

/** Canonical subscription, mirroring the subscriptions table (§3.1). */
export interface BillingSubscription {
  readonly id: string;
  readonly userId: string;
  readonly provider: BillingSubscriptionProvider;
  readonly providerCustomerId: string | null;
  readonly providerSubscriptionId: string;
  readonly planCode: BillingPlanCode;
  readonly status: BillingSubscriptionStatus;
  readonly currentPeriodStart: Date;
  readonly currentPeriodEnd: Date;
  readonly cancelAtPeriodEnd: boolean;
  readonly source: 'checkout' | 'gift';
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface BillingCheckoutInput {
  readonly planCode: BillingPlanCode;
  readonly interval: BillingInterval;
  readonly providerProductId: string;
  readonly customerEmail: string;
  readonly returnUrl: string;
}

export interface BillingCheckout {
  readonly checkoutUrl: string;
}

/** What a provider reports for one of its subscriptions, already mapped to canonical statuses. */
export interface BillingProviderSubscription {
  readonly providerSubscriptionId: string;
  readonly status: BillingSubscriptionStatus;
  readonly currentPeriodStart: Date;
  readonly currentPeriodEnd: Date;
  readonly cancelAtPeriodEnd: boolean;
}

/**
 * Webhook verification input. Dodo sends webhook-id / webhook-timestamp /
 * webhook-signature headers over the raw request body; the adapter verifies
 * the signature against its own webhook secret.
 */
export interface BillingWebhookVerificationInput {
  readonly rawBody: Buffer;
  readonly webhookId: string;
  readonly timestamp: string;
  readonly signature: string;
}

/** One provider product, as returned by createProduct / listProducts. */
export interface BillingProviderProduct {
  readonly productId: string;
  readonly name: string | null;
  /** Top-level price in the smallest currency unit, if the provider reported one. */
  readonly priceCents: number | null;
  readonly currency: string | null;
  readonly isRecurring: boolean;
  readonly metadata: Readonly<Record<string, string>>;
}

export interface BillingCreateProductInput {
  readonly planCode: BillingPlanCode;
  readonly interval: BillingInterval;
  /** Display name, e.g. 'Sealero Pro (monthly)'. */
  readonly name: string;
  /** Amount in the smallest currency unit (cents for USD). */
  readonly amountCents: number;
  /** ISO 4217 currency. Defaults to 'USD'. */
  readonly currency?: string;
}

export interface BillingListProductsOptions {
  /** When true (default), only recurring (subscription) products. */
  readonly recurring?: boolean;
  /** When true, include archived products. Defaults to false. */
  readonly includeArchived?: boolean;
  /** Page size, 1-100. Defaults to 100. Single page only; no auto-paging. */
  readonly pageSize?: number;
}

export interface BillingProvider {
  readonly id: BillingProviderId;
  createCheckout(input: BillingCheckoutInput): Promise<BillingCheckout>;
  cancelSubscription(providerSubscriptionId: string, atPeriodEnd: boolean): Promise<void>;
  changePlan(providerSubscriptionId: string, providerProductId: string): Promise<void>;
  getSubscription(providerSubscriptionId: string): Promise<BillingProviderSubscription | null>;
  /** Fetches one provider payment (used by the webhook renewed handler). Null on 404. */
  getPayment(paymentId: string): Promise<BillingProviderPayment | null>;
  /** Archives a provider product (Dodo: DELETE /products/{id}). Used by the admin price-change flow. */
  archiveProduct(productId: string): Promise<void>;
  /** Creates a provider product (used by the admin price flow). */
  createProduct(input: BillingCreateProductInput): Promise<BillingProviderProduct>;
  /** Lists provider products, one page (used by the admin price flow for dedupe and linking). */
  listProducts(options?: BillingListProductsOptions): Promise<readonly BillingProviderProduct[]>;
  verifyWebhook(input: BillingWebhookVerificationInput): Promise<boolean>;
}

/** One provider payment, as reported by getPayment. */
export interface BillingProviderPayment {
  readonly providerPaymentId: string;
  readonly totalAmountCents: number;
  readonly currency: string;
  readonly status: string;
  /** Dodo charge_type: new / renewal / plan_change / on_demand / null. */
  readonly chargeType: string | null;
  readonly subscriptionId: string | null;
  readonly createdAt: Date;
}

/** One plans row. */
export interface BillingPlan {
  readonly code: BillingPlanCode;
  readonly name: string;
  readonly storageLimitBytes: number;
  readonly mcpMonthlyLimit: number | null;
  readonly browserExtension: boolean;
  readonly isActive: boolean;
  readonly sortOrder: number;
}

/**
 * Free plan fallback, used when billing is unconfigured or the plans seed
 * is missing (self-hosted, tests with an empty catalog). Matches the V10
 * seed: 100 MB storage, 100 MCP calls/month, no browser extension.
 */
export const FREE_PLAN_FALLBACK: BillingPlan = {
  code: 'free',
  name: 'Free',
  storageLimitBytes: 104857600,
  mcpMonthlyLimit: 100,
  browserExtension: false,
  isActive: true,
  sortOrder: 1,
};

/** One plan_prices row. */
export interface BillingPlanPrice {
  readonly id: string;
  readonly planCode: BillingPlanCode;
  readonly provider: string;
  readonly interval: BillingInterval;
  readonly providerProductId: string | null;
  readonly providerPriceId: string | null;
  readonly amountCents: number;
  readonly currency: string;
  readonly isActive: boolean;
}

/**
 * Public plan view for GET /v1/billing/plans (landing pricing). Only
 * display fields: no provider product/price ids, no secrets, no internal
 * ids. A plan with no buyable price (Free, or self-hosted) has an empty
 * prices array and the landing page falls back to its built-in copy.
 */
export interface PublicBillingPlanPrice {
  readonly interval: BillingInterval;
  readonly amountCents: number;
  readonly currency: string;
}

export interface PublicBillingPlan {
  readonly code: BillingPlanCode;
  readonly name: string;
  readonly storageLimitBytes: number;
  readonly mcpMonthlyLimit: number | null;
  readonly browserExtension: boolean;
  readonly prices: readonly PublicBillingPlanPrice[];
}

/** One billing_providers row (secrets stay encrypted here; never plaintext). */
export interface BillingProviderRow {
  readonly provider: string;
  readonly mode: 'test' | 'live';
  readonly isActive: boolean;
  readonly apiKeyEnc: string | null;
  readonly webhookSecretEnc: string | null;
  readonly webhookSecretPrevEnc: string | null;
  readonly displayName: string | null;
}

/** One payments row. */
export interface BillingPayment {
  readonly id: string;
  readonly subscriptionId: string | null;
  readonly provider: string;
  readonly providerPaymentId: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly status: 'succeeded' | 'failed' | 'refunded' | 'processing';
  readonly chargeType: 'new' | 'renewal' | 'plan_change';
  readonly paidAt: Date | null;
}

/** Cursor for payment history: keyset on (paid_at DESC NULLS LAST, id DESC). */
export interface BillingPaymentCursor {
  readonly paidAt: string | null;
  readonly id: string;
}

export interface BillingPaymentPage {
  readonly payments: readonly BillingPayment[];
  readonly hasMore: boolean;
  readonly nextCursor: BillingPaymentCursor | null;
}

/** Input for upserting a subscription row from a provider event. */
export interface BillingSubscriptionUpsert {
  readonly userId: string;
  readonly provider: BillingSubscriptionProvider;
  readonly providerCustomerId: string | null;
  readonly providerSubscriptionId: string;
  readonly planCode: BillingPlanCode;
  readonly status: BillingSubscriptionStatus;
  readonly currentPeriodStart: Date;
  readonly currentPeriodEnd: Date;
  readonly cancelAtPeriodEnd: boolean;
  readonly source: 'checkout' | 'gift';
}

/** Input for recording a payment row (idempotent on provider_payment_id). */
export interface BillingPaymentInsert {
  readonly userId: string;
  readonly subscriptionId: string | null;
  readonly provider: string;
  readonly providerPaymentId: string;
  readonly amountCents: number;
  readonly currency: string;
  readonly status: 'succeeded' | 'failed' | 'refunded' | 'processing';
  readonly chargeType: 'new' | 'renewal' | 'plan_change';
  readonly paidAt: Date | null;
}

export type BillingGiftRedeemOutcome =
  | { readonly kind: 'redeemed'; readonly subscription: BillingSubscription }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'already_subscribed' };

/**
 * Store surface the billing service, webhook handler and entitlements use.
 * Every method is a single statement (or one CTE statement) so no
 * cross-method transaction is needed; writes that must be idempotent use
 * ON CONFLICT DO NOTHING. Implemented by SqlAuthStore.
 */
export interface BillingStore {
  findUserById(userId: string): Promise<{ readonly id: string; readonly email: string } | null>;
  findUserByEmail(email: string): Promise<{ readonly id: string; readonly email: string } | null>;
  getActiveBillingProvider(): Promise<BillingProviderRow | null>;
  getBillingPlan(code: string): Promise<BillingPlan | null>;
  /** All plans, sort_order ascending (the public list filters is_active). */
  listBillingPlans(): Promise<readonly BillingPlan[]>;
  /** Active plan_prices rows, plan_code then interval ascending. */
  listActiveBillingPlanPrices(): Promise<readonly BillingPlanPrice[]>;
  getBillingPlanPrice(
    planCode: string,
    provider: string,
    interval: BillingInterval,
  ): Promise<BillingPlanPrice | null>;
  findBillingPlanPriceByProductId(
    provider: string,
    providerProductId: string,
  ): Promise<BillingPlanPrice | null>;
  /**
   * The user's currently effective subscription (status active/past_due).
   * Gift subscriptions self-expire at read time: a gift row whose
   * current_period_end has passed is not returned. Dodo rows rely on
   * webhooks for expiry (a past_due row in its grace window stays).
   */
  getActiveBillingSubscription(userId: string, now: Date): Promise<BillingSubscription | null>;
  getBillingSubscriptionByProviderId(
    provider: string,
    providerSubscriptionId: string,
  ): Promise<BillingSubscription | null>;
  /**
   * Inserts or updates a subscription row by (provider,
   * provider_subscription_id). When the incoming row is active/past_due,
   * any other active/past_due row of the same user is expired first (one
   * effective subscription per user).
   */
  upsertBillingSubscription(input: BillingSubscriptionUpsert): Promise<BillingSubscription>;
  updateBillingSubscription(
    provider: string,
    providerSubscriptionId: string,
    patch: {
      readonly planCode?: BillingPlanCode;
      readonly status?: BillingSubscriptionStatus;
      readonly currentPeriodStart?: Date;
      readonly currentPeriodEnd?: Date;
      readonly cancelAtPeriodEnd?: boolean;
    },
  ): Promise<BillingSubscription | null>;
  /** Inserts a payment row; returns null when the provider payment id already exists. */
  insertBillingPayment(input: BillingPaymentInsert): Promise<BillingPayment | null>;
  listBillingPayments(
    userId: string,
    limit: number,
    cursor: BillingPaymentCursor | null,
  ): Promise<BillingPaymentPage>;
  /** Claims a webhook event row; returns the row id, or null when the (provider, webhook_id) already exists. */
  insertBillingWebhookEvent(
    provider: string,
    webhookId: string,
    eventType: string,
    payload: string,
    receivedAt: Date,
  ): Promise<string | null>;
  getBillingWebhookEvent(
    provider: string,
    webhookId: string,
  ): Promise<{ readonly id: string; readonly status: 'received' | 'processed' | 'failed' } | null>;
  markBillingWebhookEvent(
    id: string,
    status: 'processed' | 'failed',
    error: string | null,
    processedAt: Date,
  ): Promise<void>;
  getMcpMonthlyUsage(userId: string, month: string): Promise<number>;
  incrementMcpMonthlyUsage(userId: string, month: string): Promise<number>;
  /** Total stored ciphertext bytes for the user (same measure as the admin overview). */
  getStorageUsageBytes(userId: string): Promise<number>;
  findGiftCode(code: string): Promise<{
    readonly id: string;
    readonly code: string;
    readonly planCode: BillingPlanCode;
    readonly interval: BillingInterval;
    readonly status: 'unused' | 'redeemed' | 'expired' | 'revoked';
    readonly expiresAt: Date;
    readonly redeemedBy: string | null;
  } | null>;
  /**
   * Atomically claims an unused, unexpired gift code and creates the gift
   * subscription (1 year, provider 'gift'). Any other effective
   * subscription of the user is expired first; a concurrent redemption
   * that wins the one-active-subscription rule reports already_subscribed.
   */
  redeemGiftCode(input: {
    readonly code: string;
    readonly userId: string;
    readonly planCode: BillingPlanCode;
    readonly now: Date;
    readonly periodEnd: Date;
  }): Promise<BillingGiftRedeemOutcome>;
}
