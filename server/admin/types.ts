export type AdminUserStatusFilter = 'all' | 'active' | 'disabled';
export type AdminUserVerifiedFilter = 'all' | 'verified' | 'unverified';
export type AdminUserRoleFilter = 'all' | 'admin' | 'user' | 'super_admin';

export interface AdminUserListQuery {
  readonly search: string | null;
  readonly status: AdminUserStatusFilter;
  readonly verified: AdminUserVerifiedFilter;
  readonly role: AdminUserRoleFilter;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface AdminPage<T> {
  readonly items: readonly T[];
  readonly total_count: number;
  readonly has_more: boolean;
  readonly next_cursor: string | null;
}

export interface AdminUserSummary {
  readonly id: string;
  readonly email: string;
  readonly display_name: string | null;
  readonly avatar_url: string | null;
  readonly created_at: string;
  readonly email_verified_at: string | null;
  readonly disabled_at: string | null;
  readonly is_admin: boolean;
  readonly is_super_admin: boolean;
  readonly device_count: number;
  readonly last_login_at: string | null;
  readonly ciphertext_total_bytes: number;
}

export type AdminDeviceType = 'app' | 'extension' | 'web';

export interface AdminDeviceSummary {
  readonly id: string;
  readonly device_name: string;
  readonly device_type: AdminDeviceType;
  readonly revoked_at: string | null;
  readonly created_at: string;
  readonly last_login_at: string | null;
}

export interface AdminLoginHistoryEntry {
  readonly id: string;
  readonly device_id: string | null;
  readonly device_name: string | null;
  readonly ip_address: string | null;
  readonly user_agent: string | null;
  readonly result: 'success' | 'failed';
  readonly failure_code: string | null;
  readonly created_at: string;
}

export interface AdminUserDetailBase {
  readonly user: AdminUserSummary;
  readonly devices: readonly AdminDeviceSummary[];
}

export const ADMIN_SETTING_KEYS = [
  'server_name',
  'allow_registration',
  'require_email_verification',
  'max_vault_size_mb',
  'smtp_host',
  'smtp_port',
  'smtp_user',
  'smtp_pass',
  'smtp_from',
  'smtp_secure',
  'min_app_version_android',
  'min_app_version_ios',
  'min_app_version_web',
] as const;

export type AdminSettingKey = (typeof ADMIN_SETTING_KEYS)[number];
export type AdminSettingSource = 'db' | 'env' | 'default';
export type PublicAdminSettingKey = Exclude<AdminSettingKey, 'smtp_pass'>;
export type AdminSettingEnvironmentValue = string | number | boolean;

export interface AdminSettingsEnvironment {
  readonly values: Readonly<Partial<Record<PublicAdminSettingKey, AdminSettingEnvironmentValue>>>;
  readonly smtpPassConfigured: boolean;
}

export interface AdminSettings {
  readonly server_name: string;
  readonly allow_registration: boolean;
  readonly require_email_verification: boolean;
  readonly max_vault_size_mb: number;
  readonly smtp_host: string | null;
  readonly smtp_port: number | null;
  readonly smtp_user: string | null;
  readonly smtp_from: string | null;
  readonly smtp_secure: boolean;
  readonly min_app_version_android: string | null;
  readonly min_app_version_ios: string | null;
  readonly min_app_version_web: string | null;
}

export interface AdminSettingsResponse {
  readonly settings: AdminSettings;
  readonly sources: Readonly<Record<AdminSettingKey, AdminSettingSource>>;
  readonly smtp_pass_configured: boolean;
  readonly tombstone_retention_days: 30;
}

export interface AdminHealthSettings {
  readonly server_name: string;
  readonly min_app_versions: {
    readonly android: string | null;
    readonly ios: string | null;
    readonly web: string | null;
  };
}

export type AdminAuditMetadata =
  | { readonly keys_changed: readonly AdminSettingKey[] }
  | { readonly device_id: string }
  | Readonly<Record<string, never>>;

export interface AdminAuditEntry {
  readonly id: string;
  readonly actor_user_id: string | null;
  readonly target_user_id: string | null;
  readonly action: string;
  readonly target_type: string | null;
  readonly metadata: AdminAuditMetadata;
  readonly ip_address: string | null;
  readonly created_at: string;
}

export interface AdminAuditQuery {
  readonly actorUserId: string | null;
  readonly targetUserId: string | null;
  readonly action: string | null;
  readonly from: Date | null;
  readonly to: Date | null;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface AdminUserReadStore {
  hasAdminRole(userId: string): Promise<boolean>;
  listAdminUsers(query: AdminUserListQuery): Promise<AdminPage<AdminUserSummary> | null>;
  getAdminUser(userId: string): Promise<AdminUserDetailBase | null>;
  listAdminUserLoginHistory(
    userId: string,
    cursor: string | null,
    limit: number,
  ): Promise<AdminPage<AdminLoginHistoryEntry> | null>;
  findAdminDeviceOwner(deviceId: string): Promise<string | null>;
}

export interface AdminOverview {
  readonly total_users: number;
  readonly today_new_users: number;
  readonly today_active_users: number;
  readonly tombstone_cleanup: {
    readonly last_cleanup_at: string | null;
    readonly last_cleanup_status: 'success' | 'failed' | null;
  };
}

/** One UTC day in the admin overview trend. */
export interface AdminOverviewTrendDay {
  readonly date: string;
  readonly new_users: number;
  readonly active_users: number;
}

/** Daily new/active users for the last `days` UTC days, ending today. */
export interface AdminOverviewTrend {
  readonly days: readonly AdminOverviewTrendDay[];
}

export interface AdminConsoleReadStore {
  listAdminSettings(): Promise<Readonly<Record<string, string>>>;
  listAdminAuditLogs(query: AdminAuditQuery): Promise<AdminPage<AdminAuditEntry> | null>;
  getAdminOverview(now: Date): Promise<AdminOverview>;
  getAdminOverviewTrend(now: Date, days: number): Promise<AdminOverviewTrend>;
}

/** Security overview counts for the admin security center (SD §5.2). */
export interface AdminSecurityOverview {
  readonly reuse_alerts_total: number;
  readonly reuse_alerts_today: number;
  readonly failed_logins_today: number;
  readonly active_devices: number;
}

/** One day of security activity: failed logins and reuse alerts (UTC day). */
export interface AdminSecurityTrendDay {
  readonly date: string;
  readonly failed_logins: number;
  readonly reuse_alerts: number;
}

/** Daily security activity over a range of days. */
export interface AdminSecurityTrend {
  readonly days: AdminSecurityTrendDay[];
}

/** One refresh-token reuse event: a rotated token presented again. */
export interface AdminSecurityAlert {
  readonly id: string;
  readonly type: 'refresh_reuse';
  readonly user_id: string;
  readonly user_email: string;
  readonly user_display_name: string | null;
  readonly device_id: string | null;
  readonly device_name: string | null;
  readonly reuse_alerted_at: string;
}

export interface AdminSecurityAlertQuery {
  readonly cursor: string | null;
  readonly limit: number;
}

/** One global login attempt (login_logs joined with the user). */
export interface AdminSecurityLoginRow {
  readonly id: string;
  readonly user_id: string | null;
  readonly user_email: string | null;
  readonly device_name: string | null;
  readonly ip_address: string | null;
  readonly user_agent: string | null;
  readonly result: 'success' | 'failed';
  readonly failure_code: string | null;
  readonly created_at: string;
}

export interface AdminSecurityLoginQuery {
  readonly search: string | null;
  readonly result: 'all' | 'success' | 'failed';
  readonly from: Date | null;
  readonly to: Date | null;
  readonly cursor: string | null;
  readonly limit: number;
}

/** One active (non-revoked) device, joined with its owner. */
export interface AdminSecurityDeviceRow {
  readonly id: string;
  readonly user_id: string;
  readonly user_email: string;
  readonly device_name: string;
  readonly device_type: AdminDeviceType;
  readonly created_at: string;
  readonly last_active_at: string | null;
}

export interface AdminSecurityDeviceQuery {
  readonly search: string | null;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface AdminSecurityReadStore {
  getSecurityOverview(now: Date): Promise<AdminSecurityOverview>;
  getSecurityTrend(now: Date, days: number): Promise<AdminSecurityTrend>;
  listReuseAlerts(query: AdminSecurityAlertQuery): Promise<AdminPage<AdminSecurityAlert> | null>;
  listSecurityLogins(query: AdminSecurityLoginQuery): Promise<AdminPage<AdminSecurityLoginRow> | null>;
  listSecurityDevices(query: AdminSecurityDeviceQuery): Promise<AdminPage<AdminSecurityDeviceRow> | null>;
}

/** One system-health component probe result (SD §5.2, system health). */
export type AdminHealthComponentStatus = 'ok' | 'degraded' | 'down';
export type AdminHealthComponentName = 'api' | 'database' | 'email' | 'storage';

export interface AdminHealthComponent {
  readonly name: AdminHealthComponentName;
  readonly status: AdminHealthComponentStatus;
  /** Probe latency in milliseconds (database only). */
  readonly latency_ms: number | null;
  /** Human-readable detail, e.g. table/connection/size counts. */
  readonly detail: string | null;
}

/** System health snapshot: overall status is the worst component status. */
export interface AdminHealth {
  readonly status: AdminHealthComponentStatus;
  readonly checked_at: string;
  readonly components: readonly AdminHealthComponent[];
}

/** One scheduled job (the registry lives in code; runs live in job_runs). */
export interface AdminJob {
  readonly name: string;
  readonly description: string;
  /** Cron schedule in words, e.g. 'daily 03:00 UTC'. */
  readonly schedule: string;
  readonly last_run: AdminJobRun | null;
}

/** One recorded run of a scheduled job (job_runs row). */
export interface AdminJobRun {
  readonly id: string;
  readonly job_name: string;
  readonly status: 'running' | 'success' | 'failed';
  readonly started_at: string;
  readonly finished_at: string | null;
  readonly rows_affected: number | null;
  readonly error: string | null;
  readonly triggered_by: 'cron' | 'manual';
}

export interface AdminJobRunQuery {
  readonly cursor: string | null;
  readonly limit: number;
}

/** Read store for the system-health module (SD §5.2). Phase 1 is read-only. */
export interface AdminHealthReadStore {
  getAdminHealth(now: Date): Promise<AdminHealth>;
  listJobs(): Promise<readonly AdminJob[]>;
  listJobRuns(jobName: string, query: AdminJobRunQuery): Promise<AdminPage<AdminJobRun> | null>;
  /** Record a finished job run (used by the maintenance endpoint). */
  insertJobRun(run: {
    readonly job_name: string;
    readonly status: 'success' | 'failed';
    readonly started_at: Date;
    readonly finished_at: Date;
    readonly rows_affected: number | null;
    readonly error: string | null;
    readonly triggered_by: 'cron' | 'manual';
  }): Promise<void>;
}

/** Error-log severity (SD §5.2, error logs). */
export type AdminErrorLevel = 'error' | 'warning';

/** One error-log group (error_logs row, list shape). */
export interface AdminErrorLog {
  readonly id: string;
  readonly fingerprint: string;
  readonly level: AdminErrorLevel;
  readonly message: string;
  readonly endpoint: string | null;
  readonly count: number;
  readonly first_seen_at: string;
  readonly last_seen_at: string;
  readonly status: 'open' | 'resolved';
  readonly resolved_by: string | null;
  readonly resolved_at: string | null;
}

/** One error-log group with full detail (stack, metadata, affected user). */
export interface AdminErrorLogDetail extends AdminErrorLog {
  readonly stack: string | null;
  readonly metadata: Record<string, unknown> | null;
  readonly user_id: string | null;
}

export interface AdminErrorLogQuery {
  readonly status: 'all' | 'open' | 'resolved';
  readonly level: 'all' | AdminErrorLevel;
  readonly search: string | null;
  readonly cursor: string | null;
  readonly limit: number;
}

/** A client error report (already scrubbed and fingerprinted by the service). */
export interface AdminErrorReportInput {
  readonly level: AdminErrorLevel;
  readonly message: string;
  readonly stack: string | null;
  readonly endpoint: string | null;
  readonly metadata: Record<string, unknown> | null;
  readonly user_id: string | null;
  readonly fingerprint: string;
}

export interface AdminErrorReportResult {
  readonly id: string;
  readonly fingerprint: string;
  readonly count: number;
}

/** Store for the error-log module (SD §5.2). */
export interface AdminErrorLogStore {
  /** Rate-limit check for error reports from one IP (60/hour). */
  checkErrorReportRateLimit(ipAddress: string, now: Date): Promise<{ limited: boolean; retryAfterSeconds: number }>;
  /** Dedup by fingerprint: insert a new group or bump count + last_seen_at. */
  reportError(input: AdminErrorReportInput, now: Date): Promise<AdminErrorReportResult>;
  listErrorLogs(query: AdminErrorLogQuery): Promise<AdminPage<AdminErrorLog> | null>;
  getErrorLog(id: string): Promise<AdminErrorLogDetail | null>;
  resolveErrorLog(id: string, adminId: string, now: Date): Promise<AdminErrorLogDetail | null>;
  reopenErrorLog(id: string): Promise<AdminErrorLogDetail | null>;
  /** Delete groups last seen before `before` (30-day retention, run by cleanup). */
  deleteOldErrorLogs(before: Date): Promise<number>;
}

/** Announcement level (SD §5.2, announcements). */
export type AdminAnnouncementLevel = 'info' | 'warning' | 'maintenance';

/** Announcement status (SD §5.2, announcements). */
export type AdminAnnouncementStatus = 'draft' | 'published' | 'archived';

/** One announcement (announcements row, list shape). */
export interface AdminAnnouncement {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly level: AdminAnnouncementLevel;
  readonly status: AdminAnnouncementStatus;
  readonly published_at: string | null;
  readonly expires_at: string | null;
  readonly created_by: string | null;
  readonly created_at: string;
  readonly updated_at: string;
  /** Number of users who marked this announcement read. */
  readonly read_count: number;
}

/** One read record (announcement_reads row + reader email). */
export interface AdminAnnouncementRead {
  readonly user_id: string;
  readonly email: string | null;
  readonly read_at: string;
}

/** One announcement with its recent reads (detail shape). */
export interface AdminAnnouncementDetail extends AdminAnnouncement {
  readonly reads: readonly AdminAnnouncementRead[];
}

/** One announcement as shown to a user (no read count, no author). */
export interface UserAnnouncement {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly level: AdminAnnouncementLevel;
  readonly published_at: string;
  readonly expires_at: string | null;
}

export interface AdminAnnouncementQuery {
  readonly status: 'all' | AdminAnnouncementStatus;
  readonly cursor: string | null;
  readonly limit: number;
}

/** Fields for creating an announcement (draft). */
export interface AdminAnnouncementCreateInput {
  readonly title: string;
  readonly body: string;
  readonly level: AdminAnnouncementLevel;
  readonly expires_at: string | null;
}

/**
 * Fields for updating a draft or published announcement (partial).
 * `expires_at: undefined` leaves it alone, `null` clears it, a string sets it.
 */
export interface AdminAnnouncementUpdateInput {
  readonly title?: string;
  readonly body?: string;
  readonly level?: AdminAnnouncementLevel;
  readonly expires_at?: string | null;
}

/** Result of a publish/unpublish/archive/update transition. */
export type AdminAnnouncementTransitionResult =
  | { readonly outcome: 'success'; readonly announcement: AdminAnnouncement }
  | { readonly outcome: 'not_found' }
  | { readonly outcome: 'archived' };

/** Sends a published announcement to one user by email (SD §5.2). Implemented by SmtpNotifications; optional in the service so tests and local dev can run without mail. */
export interface AnnouncementNotifier {
  sendAnnouncement(input: {
    readonly email: string;
    readonly title: string;
    readonly body: string;
    readonly level: AdminAnnouncementLevel;
  }): Promise<void>;
}

/** Store for the announcements module (SD §5.2). */
/** Notification flags from user_preferences (SD §3.1); no row means all on. */
export interface NotificationPreferences {
  readonly notify_announcements: boolean;
  readonly notify_info: boolean;
  readonly notify_warning: boolean;
  readonly notify_maintenance: boolean;
}

export interface AdminAnnouncementStore {
  listAnnouncements(query: AdminAnnouncementQuery): Promise<AdminPage<AdminAnnouncement> | null>;
  getAnnouncement(id: string): Promise<AdminAnnouncementDetail | null>;
  createAnnouncement(input: AdminAnnouncementCreateInput, adminId: string, now: Date): Promise<AdminAnnouncement>;
  updateAnnouncement(id: string, input: AdminAnnouncementUpdateInput, now: Date): Promise<AdminAnnouncementTransitionResult>;
  publishAnnouncement(id: string, now: Date): Promise<AdminAnnouncementTransitionResult>;
  unpublishAnnouncement(id: string): Promise<AdminAnnouncementTransitionResult>;
  archiveAnnouncement(id: string): Promise<AdminAnnouncementTransitionResult>;
  /** User-side: published, unexpired, unread announcements for a user. */
  listUnreadAnnouncements(userId: string, now: Date): Promise<readonly UserAnnouncement[]>;
  /** User-side: published, unexpired, already-read announcements for a user. */
  listReadAnnouncements(userId: string, now: Date): Promise<readonly UserAnnouncement[]>;
  /** User-side: notification flags for a user; no preference row means all on. */
  getNotificationPreferences(userId: string): Promise<NotificationPreferences>;
  /**
   * Email recipients for a published announcement: users who opted into
   * email (notify_email), have the master switch on, and have this level on.
   * No preference row means email off (opt-in), so they are not included.
   */
  listAnnouncementEmailRecipients(level: AdminAnnouncementLevel): Promise<readonly string[]>;
  /**
   * User-side: mark an announcement read (idempotent). Returns null when
   * the announcement does not exist or is not published.
   */
  markAnnouncementRead(announcementId: string, userId: string, now: Date): Promise<{ announcement_id: string; read_at: string } | null>;
}

/** One RBAC permission: a `<module>:<action>` key from the catalog (SD §3.1). */
export interface AdminPermission {
  readonly key: string;
  readonly module: string;
  readonly description: string | null;
}

/** One role with its permission keys and user count (SD §3.1, §5.2). */
export interface AdminRole {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly created_at: string;
  /** True for the seed roles admin, user, super_admin. */
  readonly is_system: boolean;
  /** Permission keys; super_admin always lists all 7. */
  readonly permission_keys: readonly string[];
  readonly user_count: number;
}

export type AdminRoleMutationOutcome =
  | 'success'
  | 'not_found'
  | 'forbidden'
  | 'action_forbidden'
  | 'invalid_name'
  | 'name_taken'
  | 'invalid_permissions'
  | 'actor_missing'
  | 'actor_disabled'
  | 'target_missing';

export interface AdminRoleStore {
  hasPermission(userId: string, permissionKey: string): Promise<boolean>;
  getUserPermissions(userId: string): Promise<readonly string[]>;
  listPermissions(): Promise<readonly AdminPermission[]>;
  listRoles(): Promise<readonly AdminRole[]>;
  getRole(roleId: string): Promise<AdminRole | null>;
  listRoleUsers(roleId: string, cursor: string | null, limit: number): Promise<AdminPage<AdminUserSummary> | null>;
}

/** Billing admin lists (SD §5.2). All rows are snake_case, as returned by the admin API. */

export type AdminBillingSubscriptionStatusFilter = 'all' | 'active' | 'past_due' | 'expired' | 'failed';
export type AdminBillingPlanFilter = 'all' | 'free' | 'pro' | 'cloud';
export type AdminBillingProviderFilter = 'all' | 'dodo' | 'gift';
export type AdminBillingPaymentStatusFilter = 'all' | 'succeeded' | 'failed' | 'refunded' | 'processing';
export type AdminBillingChargeTypeFilter = 'all' | 'new' | 'renewal' | 'plan_change';
export type AdminBillingGiftCodeStatusFilter = 'all' | 'unused' | 'redeemed' | 'expired' | 'revoked';

export interface AdminBillingSubscriptionQuery {
  readonly status: AdminBillingSubscriptionStatusFilter;
  readonly plan: AdminBillingPlanFilter;
  readonly provider: AdminBillingProviderFilter;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface AdminBillingPaymentQuery {
  readonly status: AdminBillingPaymentStatusFilter;
  readonly chargeType: AdminBillingChargeTypeFilter;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface AdminBillingGiftCodeQuery {
  readonly status: AdminBillingGiftCodeStatusFilter;
  readonly cursor: string | null;
  readonly limit: number;
}

export interface AdminBillingSubscription {
  readonly id: string;
  readonly user_id: string;
  readonly user_email: string;
  readonly provider: string;
  readonly provider_subscription_id: string;
  readonly plan_code: string;
  readonly status: string;
  readonly current_period_start: string;
  readonly current_period_end: string;
  readonly cancel_at_period_end: boolean;
  readonly source: string;
  readonly created_at: string;
}

export interface AdminBillingPayment {
  readonly id: string;
  readonly user_id: string;
  readonly user_email: string;
  readonly subscription_id: string | null;
  readonly provider: string;
  readonly provider_payment_id: string;
  readonly amount_cents: number;
  readonly currency: string;
  readonly status: string;
  readonly charge_type: string;
  readonly paid_at: string | null;
}

export interface AdminBillingPlanPrice {
  readonly id: string;
  readonly plan_code: string;
  readonly provider: string;
  readonly interval: string;
  readonly provider_product_id: string | null;
  readonly provider_price_id: string | null;
  readonly amount_cents: number;
  readonly currency: string;
  readonly is_active: boolean;
}

export interface AdminBillingProvider {
  readonly provider: string;
  readonly mode: string;
  readonly is_active: boolean;
  readonly display_name: string | null;
  readonly api_key_configured: boolean;
  readonly webhook_secret_configured: boolean;
  readonly webhook_secret_prev_configured: boolean;
}

export interface AdminBillingGiftCode {
  readonly id: string;
  readonly code: string;
  readonly plan_code: string;
  readonly interval: string;
  readonly status: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly redeemed_by: string | null;
  readonly redeemed_by_email: string | null;
  readonly redeemed_at: string | null;
}

/**
 * Store surface for the admin billing section. Secrets are never exposed
 * here: provider rows report only configured/not-configured flags, and
 * key updates take already-encrypted values (the service encrypts with
 * APP_KEY before calling updateBillingProvider).
 */
export interface AdminBillingStore {
  listBillingSubscriptions(query: AdminBillingSubscriptionQuery): Promise<AdminPage<AdminBillingSubscription> | null>;
  listAdminBillingPayments(query: AdminBillingPaymentQuery): Promise<AdminPage<AdminBillingPayment> | null>;
  listBillingPlanPrices(): Promise<readonly AdminBillingPlanPrice[]>;
  getAdminBillingPlanPrice(id: string): Promise<AdminBillingPlanPrice | null>;
  /** Inserts a price row; returns null when (plan_code, provider, interval) already exists. */
  insertBillingPlanPrice(input: {
    readonly planCode: string;
    readonly provider: string;
    readonly interval: string;
    readonly providerProductId: string | null;
    readonly amountCents: number;
    readonly currency: string;
  }): Promise<AdminBillingPlanPrice | null>;
  updateBillingPlanPrice(
    id: string,
    patch: { readonly providerProductId?: string; readonly amountCents?: number },
  ): Promise<AdminBillingPlanPrice | null>;
  listBillingProviders(): Promise<readonly AdminBillingProvider[]>;
  getBillingProvider(provider: string, mode: string): Promise<AdminBillingProvider | null>;
  /**
   * Updates one provider row. Only the provided encrypted values are
   * overwritten; isActive true deactivates every other row in the same
   * statement, so exactly one row stays active.
   */
  updateBillingProvider(
    provider: string,
    mode: string,
    patch: {
      readonly apiKeyEnc?: string;
      readonly webhookSecretEnc?: string;
      readonly webhookSecretPrevEnc?: string;
      readonly isActive?: boolean;
    },
  ): Promise<AdminBillingProvider | null>;
  /**
   * Inserts a provider row; returns null when (provider, mode) already
   * exists. isActive true deactivates every other row, same as the
   * update path, so exactly one row stays active.
   */
  createBillingProvider(input: {
    readonly provider: string;
    readonly mode: string;
    readonly displayName: string;
    readonly apiKeyEnc?: string;
    readonly webhookSecretEnc?: string;
    readonly webhookSecretPrevEnc?: string;
    readonly isActive?: boolean;
  }): Promise<AdminBillingProvider | null>;
  /** Deletes a provider row; returns false when the row does not exist. */
  deleteBillingProvider(provider: string, mode: string): Promise<boolean>;
  /** True when the provider has an active or past-due subscription. */
  hasActiveBillingSubscriptions(provider: string): Promise<boolean>;
  listBillingGiftCodes(query: AdminBillingGiftCodeQuery): Promise<AdminPage<AdminBillingGiftCode> | null>;
  getBillingGiftCode(id: string): Promise<AdminBillingGiftCode | null>;
  insertBillingGiftCodes(codes: readonly {
    readonly code: string;
    readonly planCode: string;
    readonly interval: string;
    readonly createdBy: string;
    readonly expiresAt: Date;
  }[]): Promise<readonly AdminBillingGiftCode[]>;
  /** Revokes an unused code; returns null when the code is missing or not unused. */
  revokeBillingGiftCode(id: string): Promise<AdminBillingGiftCode | null>;
}
