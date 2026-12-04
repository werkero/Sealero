export const ADMIN_SETTING_FIELDS = [
  { key: 'server_name', kind: 'string', defaultValue: 'Sealero', constraintKey: 'constraints.serverName' },
  { key: 'allow_registration', kind: 'boolean', defaultValue: true, constraintKey: 'constraints.boolean' },
  { key: 'require_email_verification', kind: 'boolean', defaultValue: true, constraintKey: 'constraints.boolean' },
  { key: 'max_vault_size_mb', kind: 'integer', defaultValue: 100, constraintKey: 'constraints.maxVaultSize' },
  { key: 'smtp_host', kind: 'nullable-string', defaultValue: null, constraintKey: 'constraints.smtpHost' },
  { key: 'smtp_port', kind: 'nullable-integer', defaultValue: null, constraintKey: 'constraints.smtpPort' },
  { key: 'smtp_user', kind: 'nullable-string', defaultValue: null, constraintKey: 'constraints.smtpUser' },
  { key: 'smtp_pass', kind: 'write-only-secret', defaultValue: null, constraintKey: 'constraints.smtpPass' },
  { key: 'smtp_from', kind: 'nullable-email', defaultValue: null, constraintKey: 'constraints.smtpFrom' },
  { key: 'smtp_secure', kind: 'boolean', defaultValue: false, constraintKey: 'constraints.boolean' },
  { key: 'min_app_version_android', kind: 'nullable-semver', defaultValue: null, constraintKey: 'constraints.semver' },
  { key: 'min_app_version_ios', kind: 'nullable-semver', defaultValue: null, constraintKey: 'constraints.semver' },
  { key: 'min_app_version_web', kind: 'nullable-semver', defaultValue: null, constraintKey: 'constraints.semver' },
] as const

export type AdminSettingKey = (typeof ADMIN_SETTING_FIELDS)[number]['key']
export type AdminSettingSource = 'db' | 'env' | 'default'

/** GET /v1/admin/settings never includes the SMTP password value. */
export interface AdminSettings {
  readonly server_name: string
  readonly allow_registration: boolean
  readonly require_email_verification: boolean
  readonly max_vault_size_mb: number
  readonly smtp_host: string | null
  readonly smtp_port: number | null
  readonly smtp_user: string | null
  readonly smtp_from: string | null
  readonly smtp_secure: boolean
  readonly min_app_version_android: string | null
  readonly min_app_version_ios: string | null
  readonly min_app_version_web: string | null
}

export interface AdminOverviewResponse {
  readonly total_users: number
  readonly today_new_users: number
  readonly today_active_users: number
  readonly tombstone_cleanup: {
    readonly last_cleanup_at: string | null
    readonly last_cleanup_status: 'success' | 'failed' | null
  }
}

export interface AdminOverviewTrendDay {
  readonly date: string
  readonly new_users: number
  readonly active_users: number
}

export interface AdminOverviewTrendResponse {
  readonly days: readonly AdminOverviewTrendDay[]
}

/** One RBAC permission from the catalog (System Design §3.1). */
export interface AdminPermission {
  readonly key: string
  readonly module: string
  readonly description: string | null
}

/** One role with its permission keys and user count (System Design §5.2). */
export interface AdminRole {
  readonly id: string
  readonly name: string
  readonly description: string | null
  readonly created_at: string
  readonly is_system: boolean
  readonly permission_keys: readonly string[]
  readonly user_count: number
}

export interface AdminRolesResponse {
  readonly roles: readonly AdminRole[]
}

export interface AdminPermissionsResponse {
  readonly permissions: readonly AdminPermission[]
}

export interface AdminMyPermissionsResponse {
  readonly permissions: readonly string[]
}

/** POST /v1/admin/roles body. */
export interface AdminRoleCreateInput {
  readonly name: string
  readonly description?: string | null
  readonly permission_keys: readonly string[]
}

/** PATCH /v1/admin/roles/{id} body: name cannot change. */
export interface AdminRoleUpdateInput {
  readonly description?: string | null
  readonly permission_keys?: readonly string[]
}

export interface AdminRoleResponse {
  readonly role: AdminRole
}

export interface AdminRoleAssignResponse {
  readonly role: AdminRole
  readonly user: AdminUserListItem
}

/** PUT /v1/admin/settings body: only changed keys; null clears a nullable key. */
export type AdminSettingsUpdate = Partial<Record<AdminSettingKey, string | number | boolean | null>>

export interface AdminSettingsResponse {
  readonly settings: AdminSettings
  /** Includes smtp_pass, whose value is represented only by its source. */
  readonly sources: Readonly<Record<AdminSettingKey, AdminSettingSource>>
  readonly smtp_pass_configured: boolean
  readonly tombstone_retention_days: 30
}

export interface AdminPage<T> {
  readonly items: readonly T[]
  readonly total_count: number
  readonly has_more: boolean
  readonly next_cursor: string | null
}
/** GET /v1/admin/users returns `users`, not the generic page's `items` field. */
export interface UsersResponse {
  readonly users: readonly AdminUserListItem[]
  readonly total_count: number
  readonly has_more: boolean
  readonly next_cursor: string | null
}
export interface AdminUserDevice {
  readonly id: string
  readonly device_name: string
  readonly device_type: 'app' | 'extension' | 'web'
  readonly revoked_at: string | null
  readonly created_at: string
  readonly last_login_at: string | null
}
export interface AdminLoginHistoryEntry {
  readonly id: string
  readonly device_id: string | null
  readonly device_name: string | null
  readonly ip_address: string | null
  readonly user_agent: string | null
  readonly result: 'success' | 'failed'
  readonly failure_code: string | null
  readonly created_at: string
}
export interface AdminUserDetailResponse {
  readonly user: AdminUserListItem
  readonly devices: readonly AdminUserDevice[]
  readonly login_history: AdminPage<AdminLoginHistoryEntry>
}

export const ADMIN_AUDIT_ACTIONS = [
  'user_disable',
  'user_enable',
  'user_delete',
  'account.self_delete',
  'account.self_delete_denied',
  'device_revoke',
  'device_revoke_all',
  'db_dump',
  'settings_update',
  'make_admin',
  'remove_admin',
  'role_create',
  'role_update',
  'role_delete',
  'role_assign',
  'role_remove',
  'mcp_confirmation_requested',
  'mcp_get_item',
  'oauth_token_invalid_grant',
] as const

export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number]
export type AdminAuditMetadata =
  | { readonly keys_changed: readonly AdminSettingKey[] }
  | { readonly device_id: string }
  | { readonly role_id: string; readonly role_name: string; readonly permission_keys?: readonly string[] }
  | Readonly<Record<string, never>>

export interface AdminAuditRow {
  readonly id: string
  readonly actor_user_id: string | null
  readonly target_user_id: string | null
  readonly action: string
  readonly target_type: string | null
  readonly metadata: AdminAuditMetadata
  readonly ip_address: string | null
  readonly created_at: string
}
/** GET /v1/admin/audit uses the generic `items` page shape. */
export type AdminAuditResponse = AdminPage<AdminAuditRow>

/** GET /v1/admin/security/overview. */
export interface AdminSecurityOverviewResponse {
  readonly reuse_alerts_total: number
  readonly reuse_alerts_today: number
  readonly failed_logins_today: number
  readonly active_devices: number
}

/** One day of security activity from GET /v1/admin/security/trend. */
export interface AdminSecurityTrendDay {
  readonly date: string
  readonly failed_logins: number
  readonly reuse_alerts: number
}

/** Daily security activity from GET /v1/admin/security/trend. */
export interface AdminSecurityTrendResponse {
  readonly days: AdminSecurityTrendDay[]
}

/** One refresh-token reuse alert from GET /v1/admin/security/alerts. */
export interface AdminSecurityAlert {
  readonly id: string
  readonly type: 'refresh_reuse'
  readonly user_id: string
  readonly user_email: string
  readonly user_display_name: string | null
  readonly device_id: string | null
  readonly device_name: string | null
  readonly reuse_alerted_at: string
}

export type AdminSecurityAlertsResponse = AdminPage<AdminSecurityAlert>

/** One global login attempt from GET /v1/admin/security/logins. */
export interface AdminSecurityLoginRow {
  readonly id: string
  readonly user_id: string | null
  readonly user_email: string | null
  readonly device_name: string | null
  readonly ip_address: string | null
  readonly user_agent: string | null
  readonly result: 'success' | 'failed'
  readonly failure_code: string | null
  readonly created_at: string
}

export type AdminSecurityLoginsResponse = AdminPage<AdminSecurityLoginRow>

/** One active device from GET /v1/admin/security/devices. */
export interface AdminSecurityDeviceRow {
  readonly id: string
  readonly user_id: string
  readonly user_email: string
  readonly device_name: string
  readonly device_type: 'app' | 'extension' | 'web'
  readonly created_at: string
  readonly last_active_at: string | null
}

export type AdminSecurityDevicesResponse = AdminPage<AdminSecurityDeviceRow>

/** One system-health component probe result (SD §5.2). */
export type AdminHealthComponentStatus = 'ok' | 'degraded' | 'down'
export type AdminHealthComponentName = 'api' | 'database' | 'email' | 'storage'

export interface AdminHealthComponent {
  readonly name: AdminHealthComponentName
  readonly status: AdminHealthComponentStatus
  readonly latency_ms: number | null
  readonly detail: string | null
}

export interface AdminHealthResponse {
  readonly status: AdminHealthComponentStatus
  readonly checked_at: string
  readonly components: readonly AdminHealthComponent[]
}

/** One scheduled job with its latest run (SD §5.2). */
export interface AdminJobRun {
  readonly id: string
  readonly job_name: string
  readonly status: 'running' | 'success' | 'failed'
  readonly started_at: string
  readonly finished_at: string | null
  readonly rows_affected: number | null
  readonly error: string | null
  readonly triggered_by: 'cron' | 'manual'
}

export interface AdminJob {
  readonly name: string
  readonly description: string
  readonly schedule: string
  readonly last_run: AdminJobRun | null
}

export interface AdminJobsResponse {
  readonly jobs: readonly AdminJob[]
}

export type AdminJobRunsResponse = AdminPage<AdminJobRun>

/** One error-log group (SD §5.2, error logs). */
export type AdminErrorLevel = 'error' | 'warning'

export interface AdminErrorLog {
  readonly id: string
  readonly fingerprint: string
  readonly level: AdminErrorLevel
  readonly message: string
  readonly endpoint: string | null
  readonly count: number
  readonly first_seen_at: string
  readonly last_seen_at: string
  readonly status: 'open' | 'resolved'
  readonly resolved_by: string | null
  readonly resolved_at: string | null
}

export interface AdminErrorLogDetail extends AdminErrorLog {
  readonly stack: string | null
  readonly metadata: Record<string, unknown> | null
  readonly user_id: string | null
}

export type AdminErrorLogListResponse = AdminPage<AdminErrorLog>

export type AdminAnnouncementLevel = 'info' | 'warning' | 'maintenance'
export type AdminAnnouncementStatus = 'draft' | 'published' | 'archived'

export interface AdminAnnouncement {
  readonly id: string
  readonly title: string
  readonly body: string
  readonly level: AdminAnnouncementLevel
  readonly status: AdminAnnouncementStatus
  readonly published_at: string | null
  readonly expires_at: string | null
  readonly created_by: string | null
  readonly created_at: string
  readonly updated_at: string
  readonly read_count: number
}

export interface AdminAnnouncementRead {
  readonly user_id: string
  readonly email: string | null
  readonly read_at: string
}

export interface AdminAnnouncementDetail extends AdminAnnouncement {
  readonly reads: readonly AdminAnnouncementRead[]
}

export type AdminAnnouncementListResponse = AdminPage<AdminAnnouncement>

export interface AdminAnnouncementCreateInput {
  readonly title: string
  readonly body: string
  readonly level: AdminAnnouncementLevel
  readonly expires_at: string | null
}

export interface AdminAnnouncementUpdateInput {
  readonly title?: string
  readonly body?: string
  readonly level?: AdminAnnouncementLevel
  readonly expires_at?: string | null
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const settingKeySet = new Set<string>(ADMIN_SETTING_FIELDS.map(({ key }) => key))

/** Keep only metadata explicitly allowed by System Design v1.46 §5.2. */
export function sanitizeAuditMetadata(action: string, metadata: unknown): Record<string, string | string[]> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return {}
  const record = metadata as Record<string, unknown>

  if (action === 'settings_update' && Array.isArray(record.keys_changed)) {
    const keysChanged = [...new Set(record.keys_changed.filter(
      (key): key is string => typeof key === 'string' && settingKeySet.has(key),
    ))]
    return { keys_changed: keysChanged }
  }

  if (action === 'device_revoke' && typeof record.device_id === 'string' && uuidPattern.test(record.device_id)) {
    return { device_id: record.device_id }
  }

  if (
    (action === 'role_create' || action === 'role_update' || action === 'role_delete' || action === 'role_assign' || action === 'role_remove') &&
    typeof record.role_id === 'string' && uuidPattern.test(record.role_id) &&
    typeof record.role_name === 'string' && record.role_name !== ''
  ) {
    const permissionKeys = Array.isArray(record.permission_keys)
      ? [...new Set(record.permission_keys.filter((key): key is string => typeof key === 'string'))]
      : undefined
    return permissionKeys === undefined
      ? { role_id: record.role_id, role_name: record.role_name }
      : { role_id: record.role_id, role_name: record.role_name, permission_keys: permissionKeys }
  }

  return {}
}

export const ADMIN_USER_FILTER_OPTIONS = {
  status: ['all', 'active', 'disabled'],
  verified: ['all', 'verified', 'unverified'],
  role: ['all', 'admin', 'user'],
} as const

export const ADMIN_USER_LIST_COLUMNS = [
  'email',
  'created_at',
  'last_login_at',
  'email_verified_at',
  'is_admin',
  'is_super_admin',
  'disabled_at',
  'device_count',
  'ciphertext_total_bytes',
] as const

export const ADMIN_USER_DEVICE_COLUMNS = [
  'device_name',
  'device_type',
  'created_at',
  'last_login_at',
] as const

export const ADMIN_USER_LOGIN_COLUMNS = [
  'created_at',
  'device_name',
  'device_id',
  'ip_address',
  'user_agent',
  'result',
  'failure_code',
] as const

export const ADMIN_USER_ACTIONS = [
  'disable',
  'enable',
  'delete',
  'make_admin',
  'remove_admin',
] as const

/**
 * User actions that require the administrator to re-enter their login
 * password (System Design §5.2). Kept separate from ADMIN_USER_ACTIONS:
 * that list is pinned by contract tests, and revoke-all is not part of it.
 */
export const ADMIN_USER_PASSWORD_ACTIONS = [
  'delete',
  'revoke_all_devices',
] as const

/** Single-device revocation is per-device; revoking all of a user's devices is a user action. */
export const ADMIN_DEVICE_ACTIONS = ['revoke'] as const

export interface AdminUserListItem {
  readonly id: string
  readonly email: string
  readonly display_name: string | null
  readonly avatar_url: string | null
  readonly created_at: string
  readonly email_verified_at: string | null
  readonly disabled_at: string | null
  readonly is_admin: boolean
  readonly is_super_admin: boolean
  readonly device_count: number
  readonly last_login_at: string | null
  readonly ciphertext_total_bytes: number
}

/** One subscription from GET /v1/admin/billing/subscriptions. */
export interface AdminBillingSubscription {
  readonly id: string
  readonly user_id: string
  readonly user_email: string
  readonly provider: string
  readonly provider_subscription_id: string | null
  readonly plan_code: string
  readonly status: 'active' | 'past_due' | 'expired' | 'failed'
  readonly current_period_start: string | null
  readonly current_period_end: string | null
  readonly cancel_at_period_end: boolean
  readonly source: string
  readonly created_at: string
}

export interface AdminBillingSubscriptionsResponse {
  readonly subscriptions: readonly AdminBillingSubscription[]
  readonly total_count: number
  readonly has_more: boolean
  readonly next_cursor: string | null
}

/** One payment from GET /v1/admin/billing/payments. */
export interface AdminBillingPayment {
  readonly id: string
  readonly user_id: string
  readonly user_email: string
  readonly subscription_id: string | null
  readonly provider: string
  readonly provider_payment_id: string | null
  readonly amount_cents: number
  readonly currency: string
  readonly status: 'succeeded' | 'failed' | 'refunded' | 'processing'
  readonly charge_type: 'new' | 'renewal' | 'plan_change'
  readonly paid_at: string | null
}

export interface AdminBillingPaymentsResponse {
  readonly payments: readonly AdminBillingPayment[]
  readonly total_count: number
  readonly has_more: boolean
  readonly next_cursor: string | null
}

/** One plan price from GET /v1/admin/billing/plan-prices. */
export interface AdminBillingPlanPrice {
  readonly id: string
  readonly plan_code: string
  readonly provider: string
  readonly interval: 'month' | 'year'
  readonly provider_product_id: string | null
  readonly provider_price_id: string | null
  readonly amount_cents: number
  readonly currency: string
  readonly is_active: boolean
}

export interface AdminBillingPlanPricesResponse {
  readonly prices: readonly AdminBillingPlanPrice[]
}

export interface AdminBillingPlanPriceResponse {
  readonly price: AdminBillingPlanPrice
}

/** One billing provider row from GET /v1/admin/billing/providers. */
export interface AdminBillingProvider {
  readonly provider: string
  readonly mode: 'test' | 'live'
  readonly is_active: boolean
  readonly display_name: string
  readonly api_key_configured: boolean
  readonly webhook_secret_configured: boolean
  readonly webhook_secret_prev_configured: boolean
}

export interface AdminBillingProvidersResponse {
  readonly providers: readonly AdminBillingProvider[]
}

export interface AdminBillingProviderResponse {
  readonly provider: AdminBillingProvider
}

/** One Dodo product from GET /v1/admin/billing/dodo-products. */
export interface AdminBillingDodoProduct {
  readonly product_id: string
  readonly name: string
  readonly price_cents: number
  readonly currency: string
  readonly is_recurring: boolean
  readonly metadata: {
    readonly plan_code?: string
    readonly interval?: string
  }
}

export interface AdminBillingDodoProductsResponse {
  readonly products: readonly AdminBillingDodoProduct[]
}

/** One gift code from GET /v1/admin/billing/gift-codes. */
export interface AdminBillingGiftCode {
  readonly id: string
  readonly code: string
  readonly plan_code: string
  readonly interval: string
  readonly status: 'unused' | 'redeemed' | 'expired' | 'revoked'
  readonly created_at: string
  readonly expires_at: string | null
  readonly redeemed_by: string | null
  readonly redeemed_by_email: string | null
  readonly redeemed_at: string | null
}

export interface AdminBillingGiftCodesResponse {
  readonly gift_codes: readonly AdminBillingGiftCode[]
  readonly total_count: number
  readonly has_more: boolean
  readonly next_cursor: string | null
}

export interface AdminBillingGiftCodeResponse {
  readonly gift_code: AdminBillingGiftCode
}

export interface AdminBillingGiftCodesCreateResponse {
  readonly gift_codes: readonly AdminBillingGiftCode[]
}

export const ADMIN_BILLING_SUBSCRIPTION_FILTER_OPTIONS = {
  status: ['all', 'active', 'past_due', 'expired', 'failed'],
  plan: ['all', 'free', 'pro', 'cloud'],
  provider: ['all', 'dodo', 'gift'],
} as const

export const ADMIN_BILLING_PAYMENT_FILTER_OPTIONS = {
  status: ['all', 'succeeded', 'failed', 'refunded', 'processing'],
  chargeType: ['all', 'new', 'renewal', 'plan_change'],
} as const

export const ADMIN_BILLING_GIFT_CODE_FILTER_OPTIONS = {
  status: ['all', 'unused', 'redeemed', 'expired', 'revoked'],
} as const
