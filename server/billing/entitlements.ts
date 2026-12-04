import type {
  BillingPlan,
  BillingStore,
  BillingSubscription,
} from './types.js';
import { FREE_PLAN_FALLBACK } from './types.js';

/**
 * Entitlement checks (System Design v1.55 §3.1/§5.1). Read-time rules only;
 * nothing here writes except the MCP counter, which is best-effort and
 * never blocks a call.
 *
 * Self-hosted rule (Tai): with no billing provider configured, the Free
 * plan applies but MCP is unlimited (only the browser extension stays
 * unavailable). The stored Free plan row still says 100/month; the
 * override lives here, not in the seed.
 */

export interface EntitlementPlan {
  readonly plan: BillingPlan;
  readonly subscription: BillingSubscription | null;
}

export function monthKey(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function getEntitlementPlan(
  store: BillingStore,
  userId: string,
  now: Date,
): Promise<EntitlementPlan> {
  const provider = await store.getActiveBillingProvider();
  const subscription = await store.getActiveBillingSubscription(userId, now);
  if (subscription !== null) {
    const plan = await store.getBillingPlan(subscription.planCode);
    return { plan: plan ?? FREE_PLAN_FALLBACK, subscription };
  }
  const free = await store.getBillingPlan('free');
  const plan = free ?? FREE_PLAN_FALLBACK;
  if (provider === null) {
    return { plan: { ...plan, mcpMonthlyLimit: null }, subscription: null };
  }
  return { plan, subscription: null };
}

export async function getStorageUsageBytes(
  store: BillingStore,
  userId: string,
): Promise<number> {
  return store.getStorageUsageBytes(userId);
}

/**
 * Whether a new/updated item of additionalBytes fits the user's storage
 * quota. Wired in step 4: POST /v1/vault/items (new item size) and
 * PUT /v1/vault/items/:id (size delta) in server/routes/vault.ts.
 */
export async function checkStorageQuota(
  store: BillingStore,
  userId: string,
  additionalBytes: number,
  now: Date,
): Promise<{ readonly allowed: boolean; readonly usageBytes: number; readonly limitBytes: number }> {
  const { plan } = await getEntitlementPlan(store, userId, now);
  const usageBytes = await store.getStorageUsageBytes(userId);
  return {
    allowed: usageBytes + additionalBytes <= plan.storageLimitBytes,
    usageBytes,
    limitBytes: plan.storageLimitBytes,
  };
}

export async function checkMcpQuota(
  store: BillingStore,
  userId: string,
  now: Date,
): Promise<{ readonly allowed: boolean; readonly calls: number; readonly limit: number | null }> {
  const { plan } = await getEntitlementPlan(store, userId, now);
  if (plan.mcpMonthlyLimit === null) {
    return { allowed: true, calls: 0, limit: null };
  }
  const calls = await store.getMcpMonthlyUsage(userId, monthKey(now));
  return { allowed: calls < plan.mcpMonthlyLimit, calls, limit: plan.mcpMonthlyLimit };
}

/** Counts one MCP tool call. Best-effort: a failed count never blocks the call. */
export async function recordMcpCall(
  store: BillingStore,
  userId: string,
  now: Date,
): Promise<void> {
  try {
    await store.incrementMcpMonthlyUsage(userId, monthKey(now));
  } catch {
    console.error(JSON.stringify({ level: 'error', event: 'mcp_usage_count_failed' }));
  }
}

/** The quota gate handleMcpRequest uses: check before a tools/call, record after. */
export interface McpQuotaGate {
  check(userId: string): Promise<{ readonly allowed: boolean; readonly calls: number; readonly limit: number | null }>;
  record(userId: string): Promise<void>;
}

export function createMcpQuotaGate(
  store: BillingStore,
  now: () => Date = () => new Date(),
): McpQuotaGate {
  return {
    check: (userId: string) => checkMcpQuota(store, userId, now()),
    record: (userId: string) => recordMcpCall(store, userId, now()),
  };
}

export function canUseExtension(plan: BillingPlan): boolean {
  return plan.browserExtension;
}
