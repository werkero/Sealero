import { randomInt } from 'node:crypto';
import { ApiError } from '../app.js';
import { encryptSecret } from '../services/encryption.js';
import type { BillingService } from '../billing/service.js';
import type {
  AdminBillingGiftCode,
  AdminBillingGiftCodeQuery,
  AdminBillingPayment,
  AdminBillingPaymentQuery,
  AdminBillingPlanPrice,
  AdminBillingProvider,
  AdminBillingStore,
  AdminBillingSubscription,
  AdminBillingSubscriptionQuery,
  AdminPage,
} from './types.js';

/**
 * Admin billing service (System Design v1.55 §5.2). Owns the Dodo
 * interaction for price management (create / archive products) and the
 * APP_KEY encryption of provider secrets. The store never sees plaintext
 * keys, and the API never returns them — only configured/not-configured
 * flags.
 */

export interface AdminDodoProduct {
  readonly product_id: string;
  readonly name: string | null;
  readonly price_cents: number | null;
  readonly currency: string | null;
  readonly is_recurring: boolean;
  readonly metadata: { readonly plan_code: string | null; readonly interval: string | null };
}

export type AdminBillingCreatePriceOutcome =
  | { readonly kind: 'ok'; readonly price: AdminBillingPlanPrice }
  | { readonly kind: 'already_exists' };

export type AdminBillingUpdatePriceOutcome =
  | { readonly kind: 'ok'; readonly price: AdminBillingPlanPrice }
  | { readonly kind: 'not_found' };

export type AdminBillingUpdateProviderOutcome =
  | { readonly kind: 'ok'; readonly provider: AdminBillingProvider }
  | { readonly kind: 'not_found' };

export type AdminBillingCreateProviderOutcome =
  | { readonly kind: 'ok'; readonly provider: AdminBillingProvider }
  | { readonly kind: 'already_exists' };

export type AdminBillingDeleteProviderOutcome =
  | { readonly kind: 'ok' }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'active' }
  | { readonly kind: 'in_use' };

export type AdminBillingRevokeGiftCodeOutcome =
  | { readonly kind: 'ok'; readonly giftCode: AdminBillingGiftCode }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_revocable' };

const GIFT_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function generateGiftCode(): string {
  const groups: string[] = [];
  for (let group = 0; group < 3; group++) {
    let text = '';
    for (let index = 0; index < 4; index++) {
      text += GIFT_CODE_ALPHABET[randomInt(GIFT_CODE_ALPHABET.length)];
    }
    groups.push(text);
  }
  return `SEALERO-${groups.join('-')}`;
}

function productName(planCode: 'pro' | 'cloud', interval: 'month' | 'year'): string {
  const plan = planCode === 'pro' ? 'Pro' : 'Cloud';
  return `Sealero ${plan} (${interval === 'month' ? 'monthly' : 'yearly'})`;
}

function isPricePlanCode(value: string): value is 'pro' | 'cloud' {
  return value === 'pro' || value === 'cloud';
}

function isInterval(value: string): value is 'month' | 'year' {
  return value === 'month' || value === 'year';
}

function billingUnavailable(): ApiError {
  return new ApiError(503, 'billing_unavailable', 'Billing is not configured.');
}

export class AdminBillingService {
  private readonly nowFn: () => Date;

  constructor(
    private readonly store: AdminBillingStore,
    private readonly billingService: BillingService,
    private readonly appKey: Buffer | undefined,
    now: () => Date = () => new Date(),
  ) {
    this.nowFn = now;
  }

  private now(): Date {
    return this.nowFn();
  }

  listSubscriptions(query: AdminBillingSubscriptionQuery): Promise<AdminPage<AdminBillingSubscription> | null> {
    return this.store.listBillingSubscriptions(query);
  }

  listPayments(query: AdminBillingPaymentQuery): Promise<AdminPage<AdminBillingPayment> | null> {
    return this.store.listAdminBillingPayments(query);
  }

  listPlanPrices(): Promise<readonly AdminBillingPlanPrice[]> {
    return this.store.listBillingPlanPrices();
  }

  listProviders(): Promise<readonly AdminBillingProvider[]> {
    return this.store.listBillingProviders();
  }

  listGiftCodes(query: AdminBillingGiftCodeQuery): Promise<AdminPage<AdminBillingGiftCode> | null> {
    return this.store.listBillingGiftCodes(query);
  }

  /** Dodo product catalog (read-only proxy for the link-existing dropdown). */
  async listDodoProducts(): Promise<readonly AdminDodoProduct[]> {
    const built = await this.billingService.buildProviderAdapter();
    if (built === null) throw billingUnavailable();
    let products: readonly { productId: string; name: string | null; priceCents: number | null; currency: string | null; isRecurring: boolean; metadata: Readonly<Record<string, string>> }[];
    try {
      products = await built.adapter.listProducts({ pageSize: 100 });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const detail = error instanceof Error ? error.message : 'Unknown error';
      throw new ApiError(503, 'billing_provider_error', `The billing provider failed: ${detail}`);
    }
    return products.map((product) => ({
      product_id: product.productId,
      name: product.name,
      price_cents: product.priceCents,
      currency: product.currency,
      is_recurring: product.isRecurring,
      metadata: {
        plan_code: product.metadata['plan_code'] ?? null,
        interval: product.metadata['interval'] ?? null,
      },
    }));
  }

  /**
   * Creates a price mapping. When an existing provider product id is given,
   * its price is taken from the provider, so amountCents may be omitted
   * (a supplied value is ignored). When no product id is given, an
   * existing product with the same (plan_code, interval) metadata is
   * linked instead of creating a duplicate; otherwise a new Dodo product
   * is created and its id backfilled. The price row belongs to the active
   * provider.
   */
  async createPlanPrice(input: {
    readonly planCode: string;
    readonly interval: string;
    readonly amountCents?: number;
    readonly providerProductId?: string | null;
  }): Promise<AdminBillingCreatePriceOutcome> {
    if (!isPricePlanCode(input.planCode)) {
      throw new ApiError(400, 'invalid_request', 'plan_code must be pro or cloud.');
    }
    if (!isInterval(input.interval)) {
      throw new ApiError(400, 'invalid_request', 'interval must be month or year.');
    }
    const active = await this.billingService.getActiveProvider();
    if (active === null) throw billingUnavailable();
    const built = await this.billingService.buildProviderAdapter();
    if (built === null) throw billingUnavailable();
    let productId = input.providerProductId ?? null;
    let amountCents: number;
    try {
      if (productId !== null) {
        const products = await built.adapter.listProducts({ pageSize: 100 });
        const linked = products.find((product) => product.productId === productId);
        if (linked === undefined || linked.priceCents === null) {
          throw new ApiError(400, 'invalid_request', 'provider_product_id not found.');
        }
        amountCents = linked.priceCents;
      } else {
        if (typeof input.amountCents !== 'number' || !Number.isInteger(input.amountCents) || input.amountCents <= 0) {
          throw new ApiError(400, 'invalid_request', 'amount_cents must be a positive integer.');
        }
        amountCents = input.amountCents;
        const existing = await built.adapter.listProducts({ pageSize: 100 });
        const match = existing.find((product) =>
          product.metadata['plan_code'] === input.planCode &&
          product.metadata['interval'] === input.interval);
        if (match !== undefined) {
          productId = match.productId;
        } else {
          const created = await built.adapter.createProduct({
            planCode: input.planCode,
            interval: input.interval,
            name: productName(input.planCode, input.interval),
            amountCents,
            currency: 'USD',
          });
          productId = created.productId;
        }
      }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const detail = error instanceof Error ? error.message : 'Unknown error';
      throw new ApiError(503, 'billing_provider_error', `The billing provider failed: ${detail}`);
    }
    const price = await this.store.insertBillingPlanPrice({
      planCode: input.planCode,
      provider: active.provider,
      interval: input.interval,
      providerProductId: productId,
      amountCents,
      currency: 'USD',
    });
    if (price === null) return { kind: 'already_exists' };
    return { kind: 'ok', price };
  }

  /**
   * Changes a price: creates a new Dodo product at the new amount and
   * archives the old one, then repoints the plan_prices row. Existing
   * subscribers keep their old price because their subscriptions point
   * at the old product. An archive failure is logged but does not fail
   * the change — the row already points at the new product, so no new
   * checkout can use the old one.
   */
  async updatePlanPrice(id: string, amountCents: number): Promise<AdminBillingUpdatePriceOutcome> {
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw new ApiError(400, 'invalid_request', 'amount_cents must be a positive integer.');
    }
    const current = await this.store.getAdminBillingPlanPrice(id);
    if (current === null) return { kind: 'not_found' };
    if (current.amount_cents === amountCents) return { kind: 'ok', price: current };
    if (!isPricePlanCode(current.plan_code) || !isInterval(current.interval)) {
      throw new ApiError(400, 'invalid_request', 'The stored price has an unsupported plan or interval.');
    }
    const built = await this.billingService.buildProviderAdapter();
    if (built === null) throw billingUnavailable();
    let createdProductId: string;
    try {
      const created = await built.adapter.createProduct({
        planCode: current.plan_code,
        interval: current.interval,
        name: productName(current.plan_code, current.interval),
        amountCents,
        currency: current.currency,
      });
      createdProductId = created.productId;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const detail = error instanceof Error ? error.message : 'Unknown error';
      throw new ApiError(503, 'billing_provider_error', `The billing provider failed: ${detail}`);
    }
    if (current.provider_product_id !== null) {
      try {
        await built.adapter.archiveProduct(current.provider_product_id);
      } catch (error) {
        console.error(JSON.stringify({
          level: 'error',
          event: 'billing_archive_product_failed',
          productId: current.provider_product_id,
          error: error instanceof Error ? error.message : 'unknown error',
        }));
      }
    }
    const updated = await this.store.updateBillingPlanPrice(id, {
      providerProductId: createdProductId,
      amountCents,
    });
    if (updated === null) return { kind: 'not_found' };
    return { kind: 'ok', price: updated };
  }

  /**
   * Updates one provider row. Blank secrets mean "no change" (the route
   * passes undefined for them). An is_active switch deactivates the other
   * row in the store, so exactly one row stays active.
   */
  async updateProvider(
    provider: string,
    mode: string,
    input: {
      readonly apiKey?: string;
      readonly webhookSecret?: string;
      readonly webhookSecretPrev?: string;
      readonly isActive?: boolean;
    },
  ): Promise<AdminBillingUpdateProviderOutcome> {
    const existing = await this.store.getBillingProvider(provider, mode);
    if (existing === null) return { kind: 'not_found' };
    const needsEncryption =
      (input.apiKey !== undefined && input.apiKey !== '') ||
      (input.webhookSecret !== undefined && input.webhookSecret !== '') ||
      (input.webhookSecretPrev !== undefined && input.webhookSecretPrev !== '');
    if (needsEncryption && this.appKey === undefined) throw billingUnavailable();
    const patch: {
      apiKeyEnc?: string;
      webhookSecretEnc?: string;
      webhookSecretPrevEnc?: string;
      isActive?: boolean;
    } = {};
    // The key is checked here (not in the constructor) so a missing
    // APP_KEY only fails the calls that actually encrypt, never startup
    // or unrelated admin reads.
    if (this.appKey !== undefined) {
      if (input.apiKey !== undefined && input.apiKey !== '') {
        patch.apiKeyEnc = encryptSecret(input.apiKey, this.appKey);
      }
      if (input.webhookSecret !== undefined && input.webhookSecret !== '') {
        patch.webhookSecretEnc = encryptSecret(input.webhookSecret, this.appKey);
      }
      if (input.webhookSecretPrev !== undefined && input.webhookSecretPrev !== '') {
        patch.webhookSecretPrevEnc = encryptSecret(input.webhookSecretPrev, this.appKey);
      }
    }
    if (input.isActive !== undefined) patch.isActive = input.isActive;
    const updated = await this.store.updateBillingProvider(provider, mode, patch);
    if (updated === null) return { kind: 'not_found' };
    return { kind: 'ok', provider: updated };
  }

  /**
   * Creates a provider row. Only Dodo is wired up, so provider must be
   * 'dodo' and mode test|live; anything else is a 400. Blank secrets mean
   * "not configured" (the row is still created). is_active true switches
   * the active row over, same invariant as the update path.
   */
  async createProvider(input: {
    readonly provider: string;
    readonly mode: string;
    readonly apiKey?: string;
    readonly webhookSecret?: string;
    readonly webhookSecretPrev?: string;
    readonly isActive?: boolean;
  }): Promise<AdminBillingCreateProviderOutcome> {
    if (input.provider !== 'dodo') {
      throw new ApiError(400, 'invalid_request', 'Only the Dodo provider is supported.');
    }
    if (input.mode !== 'test' && input.mode !== 'live') {
      throw new ApiError(400, 'invalid_request', 'mode must be test or live.');
    }
    const existing = await this.store.getBillingProvider(input.provider, input.mode);
    if (existing !== null) return { kind: 'already_exists' };
    const needsEncryption =
      (input.apiKey !== undefined && input.apiKey !== '') ||
      (input.webhookSecret !== undefined && input.webhookSecret !== '') ||
      (input.webhookSecretPrev !== undefined && input.webhookSecretPrev !== '');
    if (needsEncryption && this.appKey === undefined) throw billingUnavailable();
    const create: {
      apiKeyEnc?: string;
      webhookSecretEnc?: string;
      webhookSecretPrevEnc?: string;
      isActive?: boolean;
    } = {};
    // The key is checked here (not in the constructor) so a missing
    // APP_KEY only fails the calls that actually encrypt, never startup
    // or unrelated admin reads.
    if (this.appKey !== undefined) {
      if (input.apiKey !== undefined && input.apiKey !== '') {
        create.apiKeyEnc = encryptSecret(input.apiKey, this.appKey);
      }
      if (input.webhookSecret !== undefined && input.webhookSecret !== '') {
        create.webhookSecretEnc = encryptSecret(input.webhookSecret, this.appKey);
      }
      if (input.webhookSecretPrev !== undefined && input.webhookSecretPrev !== '') {
        create.webhookSecretPrevEnc = encryptSecret(input.webhookSecretPrev, this.appKey);
      }
    }
    if (input.isActive !== undefined) create.isActive = input.isActive;
    const created = await this.store.createBillingProvider({
      provider: input.provider,
      mode: input.mode,
      displayName: `Dodo (${input.mode === 'test' ? 'Test' : 'Live'})`,
      ...create,
    });
    if (created === null) return { kind: 'already_exists' };
    return { kind: 'ok', provider: created };
  }

  /**
   * Deletes a provider row. The active row cannot be deleted, and neither
   * can a provider with an active or past-due subscription — the check is
   * by provider name, because subscriptions only record the provider,
   * not the mode.
   */
  async deleteProvider(
    provider: string,
    mode: string,
  ): Promise<AdminBillingDeleteProviderOutcome> {
    const existing = await this.store.getBillingProvider(provider, mode);
    if (existing === null) return { kind: 'not_found' };
    if (existing.is_active) return { kind: 'active' };
    if (await this.store.hasActiveBillingSubscriptions(provider)) return { kind: 'in_use' };
    const deleted = await this.store.deleteBillingProvider(provider, mode);
    if (!deleted) return { kind: 'not_found' };
    return { kind: 'ok' };
  }

  /**
   * Generates gift codes in batch. Default expiry is 12 months from now;
   * expires_in_days overrides it. Codes are SEALERO-XXXX-XXXX-XXXX
   * (uppercase alphanumerics); a collision retries the missing ones.
   */
  async createGiftCodes(input: {
    readonly planCode: string;
    readonly interval: string;
    readonly count: number;
    readonly expiresInDays?: number;
  }, createdBy: string): Promise<readonly AdminBillingGiftCode[]> {
    if (!isPricePlanCode(input.planCode)) {
      throw new ApiError(400, 'invalid_request', 'plan_code must be pro or cloud.');
    }
    if (input.interval !== 'year') {
      throw new ApiError(400, 'invalid_request', 'interval must be year.');
    }
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > 100) {
      throw new ApiError(400, 'invalid_request', 'count must be between 1 and 100.');
    }
    if (input.expiresInDays !== undefined &&
      (!Number.isInteger(input.expiresInDays) || input.expiresInDays < 1 || input.expiresInDays > 3650)) {
      throw new ApiError(400, 'invalid_request', 'expires_in_days must be between 1 and 3650.');
    }
    const now = this.now();
    let expiresAt: Date;
    if (input.expiresInDays !== undefined) {
      expiresAt = new Date(now.getTime() + input.expiresInDays * 24 * 60 * 60 * 1000);
    } else {
      expiresAt = new Date(now.getTime());
      expiresAt.setFullYear(expiresAt.getFullYear() + 1);
    }
    const created: AdminBillingGiftCode[] = [];
    for (let attempt = 0; attempt < 3 && created.length < input.count; attempt++) {
      const missing = input.count - created.length;
      const batch = Array.from({ length: missing }, () => ({
        code: generateGiftCode(),
        planCode: input.planCode,
        interval: input.interval,
        createdBy,
        expiresAt,
      }));
      const inserted = await this.store.insertBillingGiftCodes(batch);
      created.push(...inserted);
    }
    return created;
  }

  async revokeGiftCode(id: string): Promise<AdminBillingRevokeGiftCodeOutcome> {
    const existing = await this.store.getBillingGiftCode(id);
    if (existing === null) return { kind: 'not_found' };
    const revoked = await this.store.revokeBillingGiftCode(id);
    if (revoked === null) return { kind: 'not_revocable' };
    return { kind: 'ok', giftCode: revoked };
  }
}
