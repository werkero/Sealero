import { ApiError } from '../app.js';
import type { AppConfig } from '../config.js';
import { decryptSecret } from '../services/encryption.js';
import { DodoBillingAdapter, DODO_LIVE_BASE_URL, DODO_TEST_BASE_URL } from './dodo.js';
import { monthKey } from './entitlements.js';
import type {
  BillingInterval,
  BillingPaymentCursor,
  BillingPaymentPage,
  BillingPlan,
  BillingPlanCode,
  BillingProvider,
  BillingProviderRow,
  BillingStore,
  BillingSubscription,
  PublicBillingPlan,
} from './types.js';
import { FREE_PLAN_FALLBACK } from './types.js';

/**
 * Billing service (System Design v1.55 §5.1). Pure service layer: the
 * store and config come in as parameters, the provider adapter is built
 * from the active billing_providers row (keys decrypted with APP_KEY).
 * No billing configured (no active provider row) means self-hosted: the
 * Free plan applies and provider calls fail closed with
 * billing_unavailable.
 */

export interface BillingAdapterSecrets {
  readonly apiKey: string;
  readonly webhookSecret: string | null;
  readonly webhookSecretPrev: string | null;
}

export type BillingAdapterFactory = (
  provider: BillingProviderRow,
  secrets: BillingAdapterSecrets,
) => BillingProvider;

export interface BillingServiceDependencies {
  readonly store: BillingStore;
  readonly config: AppConfig;
  /** Public site origin for the checkout return URL (the JWT issuer in deployment). */
  readonly siteOrigin: string;
  /** Tests inject a mock adapter; production builds the Dodo adapter. */
  readonly adapterFactory?: BillingAdapterFactory;
  readonly now?: (() => Date) | undefined;
}

export interface BillingSubscriptionView {
  readonly plan: BillingPlan;
  readonly subscription: BillingSubscription | null;
}

/** Subscription view plus the usage the billing page shows. */
export interface BillingSubscriptionOverview extends BillingSubscriptionView {
  readonly usage: { readonly storageUsedBytes: number; readonly mcpUsed: number };
  /** False when no active provider row with a configured API key exists (self-hosted). */
  readonly billingConfigured: boolean;
}

function defaultAdapterFactory(
  provider: BillingProviderRow,
  secrets: BillingAdapterSecrets,
): BillingProvider {
  if (provider.provider !== 'dodo') {
    throw new ApiError(503, 'billing_unavailable', 'The configured billing provider is not supported.');
  }
  return new DodoBillingAdapter({
    baseUrl: provider.mode === 'live' ? DODO_LIVE_BASE_URL : DODO_TEST_BASE_URL,
    apiKey: secrets.apiKey,
    webhookSecret: secrets.webhookSecret,
    webhookSecretPrev: secrets.webhookSecretPrev,
  });
}

function isPlanCode(value: string): value is BillingPlanCode {
  return value === 'free' || value === 'pro' || value === 'cloud';
}

function isInterval(value: string): value is BillingInterval {
  return value === 'month' || value === 'year';
}

export class BillingService {
  readonly store: BillingStore;
  private readonly config: AppConfig;
  private readonly siteOrigin: string;
  private readonly adapterFactory: BillingAdapterFactory;
  private readonly nowFn: () => Date;

  constructor(dependencies: BillingServiceDependencies) {
    this.store = dependencies.store;
    this.config = dependencies.config;
    this.siteOrigin = dependencies.siteOrigin.replace(/\/+$/, '');
    this.adapterFactory = dependencies.adapterFactory ?? defaultAdapterFactory;
    this.nowFn = dependencies.now ?? (() => new Date());
  }

  private now(): Date {
    return this.nowFn();
  }

  async getActiveProvider(): Promise<BillingProviderRow | null> {
    return this.store.getActiveBillingProvider();
  }

  /**
   * Builds the adapter for the active provider row. Returns null when
   * billing is not configured; throws billing_unavailable when the row
   * exists but its keys cannot be decrypted (APP_KEY missing or bad).
   */
  async buildProviderAdapter(): Promise<{
    readonly provider: BillingProviderRow;
    readonly adapter: BillingProvider;
  } | null> {
    const provider = await this.store.getActiveBillingProvider();
    if (provider === null) return null;
    if (provider.apiKeyEnc === null) return null;
    const appKey = this.config.appKey;
    if (appKey === undefined) {
      throw new ApiError(503, 'billing_unavailable', 'Billing is not configured.');
    }
    let apiKey: string;
    let webhookSecret: string | null;
    let webhookSecretPrev: string | null;
    try {
      apiKey = decryptSecret(provider.apiKeyEnc, appKey);
      webhookSecret = provider.webhookSecretEnc === null
        ? null
        : decryptSecret(provider.webhookSecretEnc, appKey);
      webhookSecretPrev = provider.webhookSecretPrevEnc === null
        ? null
        : decryptSecret(provider.webhookSecretPrevEnc, appKey);
    } catch {
      throw new ApiError(503, 'billing_unavailable', 'Billing is not configured.');
    }
    return {
      provider,
      adapter: this.adapterFactory(provider, { apiKey, webhookSecret, webhookSecretPrev }),
    };
  }

  /** The user's effective plan: the active subscription's plan, else Free. */
  async getUserPlan(userId: string): Promise<BillingSubscriptionView> {
    const subscription = await this.store.getActiveBillingSubscription(userId, this.now());
    if (subscription === null) {
      const free = await this.store.getBillingPlan('free');
      return { plan: free ?? FREE_PLAN_FALLBACK, subscription: null };
    }
    const plan = await this.store.getBillingPlan(subscription.planCode);
    return { plan: plan ?? FREE_PLAN_FALLBACK, subscription };
  }

  async getSubscription(userId: string): Promise<BillingSubscriptionView> {
    return this.getUserPlan(userId);
  }

  /** The subscription view plus current usage, for the billing page. */
  async getBillingOverview(userId: string): Promise<BillingSubscriptionOverview> {
    const view = await this.getUserPlan(userId);
    const now = this.now();
    const provider = await this.store.getActiveBillingProvider();
    const [storageUsedBytes, mcpUsed] = await Promise.all([
      this.store.getStorageUsageBytes(userId),
      this.store.getMcpMonthlyUsage(userId, monthKey(now)),
    ]);
    return {
      ...view,
      usage: { storageUsedBytes, mcpUsed },
      billingConfigured: provider !== null && provider.apiKeyEnc !== null,
    };
  }

  /**
   * Public plan catalog for the landing pricing section. Only active
   * plans, sort_order ascending; prices are the active provider's active
   * rows with a product to buy. Without an active provider (self-hosted)
   * every plan reports no prices and the landing page falls back to its
   * built-in copy. No provider product ids or secrets leave the server.
   */
  async getPublicPlans(): Promise<readonly PublicBillingPlan[]> {
    const [plans, prices, provider] = await Promise.all([
      this.store.listBillingPlans(),
      this.store.listActiveBillingPlanPrices(),
      this.store.getActiveBillingProvider(),
    ]);
    const providerId = provider === null ? null : provider.provider;
    return plans
      .filter((plan) => plan.isActive)
      .map((plan) => ({
        code: plan.code,
        name: plan.name,
        storageLimitBytes: plan.storageLimitBytes,
        mcpMonthlyLimit: plan.mcpMonthlyLimit,
        browserExtension: plan.browserExtension,
        prices: prices
          .filter((price) => price.planCode === plan.code
            && price.provider === providerId
            && price.providerProductId !== null)
          .map((price) => ({
            interval: price.interval,
            amountCents: price.amountCents,
            currency: price.currency,
          })),
      }));
  }

  async createCheckout(
    userId: string,
    planCode: string,
    interval: string,
  ): Promise<{ readonly checkoutUrl: string }> {
    if (!isPlanCode(planCode) || planCode === 'free') {
      throw new ApiError(400, 'invalid_plan', 'The plan cannot be purchased.');
    }
    if (!isInterval(interval)) {
      throw new ApiError(400, 'invalid_request', 'The interval must be month or year.');
    }
    const plan = await this.store.getBillingPlan(planCode);
    if (plan === null || !plan.isActive) {
      throw new ApiError(400, 'invalid_plan', 'The plan cannot be purchased.');
    }
    const built = await this.buildProviderAdapter();
    if (built === null) {
      throw new ApiError(503, 'billing_unavailable', 'Billing is not configured.');
    }
    const price = await this.store.getBillingPlanPrice(planCode, built.provider.provider, interval);
    if (price === null || !price.isActive || price.providerProductId === null) {
      throw new ApiError(400, 'price_not_configured', 'This plan has no price configured yet.');
    }
    const user = await this.store.findUserById(userId);
    if (user === null) {
      throw new ApiError(404, 'not_found', 'The requested resource was not found.');
    }
    const returnUrl = `${this.siteOrigin}/users/${userId}/billing?checkout=success`;
    try {
      const checkout = await built.adapter.createCheckout({
        planCode,
        interval,
        providerProductId: price.providerProductId,
        customerEmail: user.email,
        returnUrl,
      });
      return { checkoutUrl: checkout.checkoutUrl };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const detail = error instanceof Error ? error.message : 'Unknown error';
      throw new ApiError(503, 'billing_provider_error', `The billing provider failed: ${detail}`);
    }
  }

  async getPayments(
    userId: string,
    limit: number,
    cursor: BillingPaymentCursor | null,
  ): Promise<BillingPaymentPage> {
    return this.store.listBillingPayments(userId, limit, cursor);
  }

  /**
   * Cancels at period end. Gift subscriptions have no provider: only the
   * flag is set (read-time expiry drops access when the period ends).
   */
  async cancelSubscription(userId: string): Promise<BillingSubscription> {
    const subscription = await this.store.getActiveBillingSubscription(userId, this.now());
    if (subscription === null) {
      throw new ApiError(404, 'subscription_not_found', 'There is no active subscription to cancel.');
    }
    if (subscription.provider !== 'gift') {
      const built = await this.buildProviderAdapter();
      if (built === null) {
        throw new ApiError(503, 'billing_unavailable', 'Billing is not configured.');
      }
      try {
        await built.adapter.cancelSubscription(subscription.providerSubscriptionId, true);
      } catch (error) {
        // The provider no longer knows this subscription: still record the
        // local cancel so the user is not stuck with an un-cancellable row.
        const status = (error as { readonly status?: unknown }).status;
        if (status !== 404) {
          if (error instanceof ApiError) throw error;
          const detail = error instanceof Error ? error.message : 'Unknown error';
          throw new ApiError(503, 'billing_provider_error', `The billing provider failed: ${detail}`);
        }
      }
    }
    const updated = await this.store.updateBillingSubscription(
      subscription.provider,
      subscription.providerSubscriptionId,
      { cancelAtPeriodEnd: true },
    );
    if (updated === null) {
      throw new ApiError(404, 'subscription_not_found', 'There is no active subscription to cancel.');
    }
    return updated;
  }

  async changePlan(
    userId: string,
    planCode: string,
    interval: string,
  ): Promise<BillingSubscription> {
    if (!isPlanCode(planCode) || planCode === 'free') {
      throw new ApiError(400, 'invalid_plan', 'The plan cannot be purchased.');
    }
    if (!isInterval(interval)) {
      throw new ApiError(400, 'invalid_request', 'The interval must be month or year.');
    }
    const subscription = await this.store.getActiveBillingSubscription(userId, this.now());
    if (subscription === null) {
      throw new ApiError(404, 'subscription_not_found', 'There is no active subscription to change.');
    }
    if (subscription.provider === 'gift') {
      throw new ApiError(400, 'cannot_change_gift_plan', 'A gift subscription cannot change plan.');
    }
    const built = await this.buildProviderAdapter();
    if (built === null) {
      throw new ApiError(503, 'billing_unavailable', 'Billing is not configured.');
    }
    const price = await this.store.getBillingPlanPrice(planCode, built.provider.provider, interval);
    if (price === null || !price.isActive || price.providerProductId === null) {
      throw new ApiError(400, 'price_not_configured', 'This plan has no price configured yet.');
    }
    try {
      await built.adapter.changePlan(subscription.providerSubscriptionId, price.providerProductId);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const detail = error instanceof Error ? error.message : 'Unknown error';
      throw new ApiError(503, 'billing_provider_error', `The billing provider failed: ${detail}`);
    }
    // Refresh the period from the provider: proration may move it.
    let periodStart = subscription.currentPeriodStart;
    let periodEnd = subscription.currentPeriodEnd;
    let cancelAtPeriodEnd = subscription.cancelAtPeriodEnd;
    try {
      const refreshed = await built.adapter.getSubscription(subscription.providerSubscriptionId);
      if (refreshed !== null) {
        periodStart = refreshed.currentPeriodStart;
        periodEnd = refreshed.currentPeriodEnd;
        cancelAtPeriodEnd = refreshed.cancelAtPeriodEnd;
      }
    } catch {
      // The plan already changed at the provider; keep the stored period.
      // The plan_changed webhook will sync it.
    }
    const updated = await this.store.updateBillingSubscription(
      subscription.provider,
      subscription.providerSubscriptionId,
      { planCode, currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, cancelAtPeriodEnd },
    );
    if (updated === null) {
      throw new ApiError(404, 'subscription_not_found', 'There is no active subscription to change.');
    }
    return updated;
  }

  /**
   * Redeems a gift code: 1 year of the code's plan, provider 'gift', no
   * auto-renew. Codes are matched case-insensitively (stored uppercase).
   */
  async redeemGift(userId: string, rawCode: string): Promise<BillingSubscription> {
    const code = rawCode.trim().toUpperCase();
    if (code === '' || code.length > 64) {
      throw new ApiError(400, 'gift_code_invalid', 'The gift code is invalid.');
    }
    const now = this.now();
    const found = await this.store.findGiftCode(code);
    if (found === null || found.status === 'redeemed' || found.status === 'revoked') {
      throw new ApiError(400, 'gift_code_invalid', 'The gift code is invalid.');
    }
    if (found.status === 'expired' || found.expiresAt.getTime() <= now.getTime()) {
      throw new ApiError(400, 'gift_code_expired', 'The gift code has expired.');
    }
    const existing = await this.store.getActiveBillingSubscription(userId, now);
    if (existing !== null) {
      throw new ApiError(409, 'already_subscribed', 'This account already has an active subscription.');
    }
    const periodEnd = new Date(now.getTime());
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    const outcome = await this.store.redeemGiftCode({
      code,
      userId,
      planCode: found.planCode,
      now,
      periodEnd,
    });
    if (outcome.kind === 'invalid') {
      throw new ApiError(400, 'gift_code_invalid', 'The gift code is invalid.');
    }
    if (outcome.kind === 'already_subscribed') {
      throw new ApiError(409, 'already_subscribed', 'This account already has an active subscription.');
    }
    return outcome.subscription;
  }
}
