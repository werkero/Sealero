import { randomUUID } from 'node:crypto';
import { rateLimitKey, rateLimitWindow, retryAfterSeconds } from '../auth/rate-limit.js';
import { ERROR_REPORT_IP_LIMIT, ERROR_REPORT_RATE_WINDOW_MS } from '../admin/error-log.js';
import type {
  AccessOwnerStatus,
  AuthAuditLogInput,
  AuthCodePurpose,
  AuthCodeRecord,
  AuthDevice,
  AuthStore,
  AuthTransaction,
  AuthUser,
  LoginLogInput,
  NewRefreshTokenInput,
  RateLimitWindow,
  RefreshOwnerStatus,
  RefreshTokenRecord,
  UserPreferences,
  UserPreferencesPatch,
} from '../auth/types.js';
import type { DeviceType } from '../auth/types.js';
import type { PrivacyConsentStore } from '../auth/consent-types.js';
import type {
  VaultAccessStatus,
  VaultCreateOutcome,
  VaultDeleteOutcome,
  VaultDomainMatch,
  VaultItemInput,
  VaultItemPayload,
  VaultItemResponse,
  VaultItemStatus,
  VaultListItem,
  VaultPage,
  VaultStore,
  VaultKeyRecord,
  VaultKeyStore,
  VaultKeyWriteInput,
  VaultKeyWriteOutcome,
  VaultTimestamp,
  VaultUpdateOutcome,
} from '../vault/types.js';
import { computeWrappingStateHash, kdfTierIndex } from '../vault/key.js';
import type { DeviceListCursor } from '../devices/cursor.js';
import type { DeviceListItem, DeviceListStore, DeviceRevocationStore } from '../devices/types.js';
import type {
  AdminDeviceSummary,
  AdminDeviceType,
  AdminLoginHistoryEntry,
  AdminPage,
  AdminUserDetailBase,
  AdminUserListQuery,
  AdminUserReadStore,
  AdminUserSummary,
  AdminAuditEntry,
  AdminAuditMetadata,
  AdminAuditQuery,
  AdminConsoleReadStore,
  AdminErrorLevel,
  AdminErrorLog,
  AdminErrorLogDetail,
  AdminErrorLogQuery,
  AdminErrorLogStore,
  AdminErrorReportInput,
  AdminErrorReportResult,
  AdminAnnouncement,
  AdminAnnouncementCreateInput,
  AdminAnnouncementDetail,
  AdminAnnouncementLevel,
  AdminAnnouncementQuery,
  AdminAnnouncementStatus,
  AdminAnnouncementStore,
  AdminAnnouncementTransitionResult,
  AdminAnnouncementUpdateInput,
  NotificationPreferences,
  UserAnnouncement,
  AdminHealth,
  AdminHealthReadStore,
  AdminJob,
  AdminJobRun,
  AdminJobRunQuery,
  AdminOverview,
  AdminOverviewTrend,
  AdminOverviewTrendDay,
  AdminPermission,
  AdminRole,
  AdminRoleStore,
  AdminSecurityAlert,
  AdminSecurityAlertQuery,
  AdminSecurityDeviceQuery,
  AdminSecurityDeviceRow,
  AdminSecurityLoginQuery,
  AdminSecurityLoginRow,
  AdminSecurityOverview,
  AdminSecurityReadStore,
  AdminSecurityTrend,
  AdminSecurityTrendDay,
  AdminSettingKey,
  AdminBillingGiftCode,
  AdminBillingGiftCodeQuery,
  AdminBillingPayment,
  AdminBillingPaymentQuery,
  AdminBillingPlanPrice,
  AdminBillingProvider,
  AdminBillingStore,
  AdminBillingSubscription,
  AdminBillingSubscriptionQuery,
} from '../admin/types.js';
import { ADMIN_SETTING_KEYS } from '../admin/types.js';
import type {
  McpConfirmationInput,
  McpConfirmationRecord,
  McpConfirmationStore,
  OAuthAuthCodeInput,
  OAuthAuthCodeRecord,
  OAuthAuthorizationAccess,
  OAuthAuthorizationInput,
  OAuthAuthorizationRecord,
  OAuthAuthorizationRotation,
  OAuthStore,
} from '../oauth/types.js';
import type {
  BillingGiftRedeemOutcome,
  BillingPayment,
  BillingPaymentCursor,
  BillingPaymentPage,
  BillingPlan,
  BillingPlanPrice,
  BillingProviderRow,
  BillingStore,
  BillingSubscription,
  BillingSubscriptionUpsert,
} from '../billing/types.js';

export interface SqlResult<Row> {
  readonly rows: readonly Row[];
}

export interface SqlConnection {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<SqlResult<Row>>;
}

export interface TransactionalSqlDatabase extends SqlConnection {
  transaction<T>(callback: (connection: SqlConnection) => Promise<T>): Promise<T>;
}

interface UserRow extends Record<string, unknown> {
  id: string;
  email: string;
  login_password_hash: string;
  disabled_at: Date | string | null;
  email_verified_at: Date | string | null;
}

interface DeviceRow extends Record<string, unknown> {
  id: string;
  device_name: string;
  device_type: string;
}

interface DeviceListRow extends Record<string, unknown> {
  id: string;
  device_name: string;
  device_type: string;
  created_at: string;
  revoked_at: Date | string | null;
  last_active_at: Date | string | null;
}

interface RefreshRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  device_id: string | null;
  token_hash: string;
  expires_at: Date | string;
  absolute_expires_at: Date | string;
  revoked_at: Date | string | null;
  revoked_reason: RefreshTokenRecord['revokedReason'];
  reuse_alerted_at: Date | string | null;
}

interface OwnerStatusRow extends Record<string, unknown> {
  email: string;
  account_disabled_at: Date | string | null;
  device_revoked_at: Date | string | null;
}

interface VaultKeyRow extends Record<string, unknown> {
  wrapped_dek: string;
  nonce: string;
  kdf_salt: string;
  kdf_params: string;
  dek_version: string | number | bigint;
  master_password_version: string | number | bigint;
}

function mapUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.login_password_hash,
    disabledAt: row.disabled_at,
    emailVerifiedAt: row.email_verified_at,
  };
}

function mapRefresh(row: RefreshRow): RefreshTokenRecord {
  return {
    id: row.id,
    userId: row.user_id,
    deviceId: row.device_id,
    tokenHash: row.token_hash,
    expiresAt: row.expires_at,
    absoluteExpiresAt: row.absolute_expires_at,
    revokedAt: row.revoked_at,
    revokedReason: row.revoked_reason,
    reuseAlertedAt: row.reuse_alerted_at,
  };
}

function mapVaultKey(row: VaultKeyRow): VaultKeyRecord {
  const dekVersion = Number(row.dek_version);
  const masterPasswordVersion = Number(row.master_password_version);
  if (
    !Number.isSafeInteger(dekVersion) || dekVersion < 1 ||
    !Number.isSafeInteger(masterPasswordVersion) || masterPasswordVersion < 1
  ) {
    throw new Error('The database returned an invalid vault key version.');
  }
  return {
    wrapped_dek: row.wrapped_dek,
    nonce: row.nonce,
    kdf_salt: row.kdf_salt,
    kdf_params: row.kdf_params,
    dek_version: dekVersion,
    master_password_version: masterPasswordVersion,
  };
}

interface AuthCodeRow extends Record<string, unknown> {
  id: string;
  email: string;
  code_hash: string;
  purpose: AuthCodePurpose;
  expires_at: Date | string;
  attempts: number;
  used_at: Date | string | null;
  created_at: Date | string;
}

interface AdminUserRow extends Record<string, unknown> {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  created_at: Date | string;
  email_verified_at: Date | string | null;
  disabled_at: Date | string | null;
  is_admin: boolean;
  is_super_admin: boolean;
  device_count: string | number | bigint;
  last_login_at: Date | string | null;
  ciphertext_total_bytes: string | number | bigint;
}

interface AdminRoleRow extends Record<string, unknown> {
  id: string;
  name: string;
  description: string | null;
  created_at: Date | string;
  is_system: boolean;
  permission_keys: string;
  user_count: string | number | bigint;
}

function mapAdminRole(row: AdminRoleRow): AdminRole {
  const createdAt = adminTimestamp(row.created_at);
  if (createdAt === null) throw new Error('A role must have created_at.');
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    created_at: createdAt,
    is_system: row.is_system,
    permission_keys: row.permission_keys === '' ? [] : row.permission_keys.split(','),
    user_count: adminInteger(row.user_count),
  };
}

interface AdminDeviceRow extends Record<string, unknown> {
  id: string;
  device_name: string;
  device_type: string;
  revoked_at: Date | string | null;
  created_at: Date | string;
  last_login_at: Date | string | null;
}

interface AdminLoginHistoryRow extends Record<string, unknown> {
  id: string;
  device_id: string | null;
  device_name: string | null;
  ip_address: string | null;
  user_agent: string | null;
  result: 'success' | 'failed';
  failure_code: string | null;
  created_at: Date | string;
}

interface AdminReuseAlertRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  user_email: string;
  user_display_name: string | null;
  device_id: string | null;
  device_name: string | null;
  reuse_alerted_at: Date | string;
}

interface AdminSecurityLoginDbRow extends Record<string, unknown> {
  id: string;
  user_id: string | null;
  user_email: string | null;
  device_name: string | null;
  ip_address: string | null;
  user_agent: string | null;
  result: 'success' | 'failed';
  failure_code: string | null;
  created_at: Date | string;
}

interface AdminSecurityDeviceDbRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  user_email: string;
  device_name: string;
  device_type: string;
  created_at: string;
  last_active_at: Date | string | null;
}

interface AdminJobRunRow extends Record<string, unknown> {
  id: string;
  job_name: string;
  status: 'running' | 'success' | 'failed';
  started_at: string;
  finished_at: string | null;
  rows_affected: number | null;
  error: string | null;
  triggered_by: 'cron' | 'manual';
}

function mapJobRun(row: AdminJobRunRow): AdminJobRun {
  return {
    id: row.id,
    job_name: row.job_name,
    status: row.status,
    started_at: row.started_at,
    finished_at: row.finished_at,
    rows_affected: row.rows_affected,
    error: row.error,
    triggered_by: row.triggered_by,
  };
}

interface AdminErrorLogRow extends Record<string, unknown> {
  id: string;
  fingerprint: string;
  level: AdminErrorLevel;
  message: string;
  stack: string | null;
  endpoint: string | null;
  user_id: string | null;
  metadata: Record<string, unknown> | string | null;
  count: string | number | bigint;
  first_seen_at: Date | string;
  last_seen_at: Date | string;
  status: 'open' | 'resolved';
  resolved_by: string | null;
  resolved_at: Date | string | null;
}

function parseErrorMetadata(value: AdminErrorLogRow['metadata']): Record<string, unknown> | null {
  if (value === null) return null;
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : null;
    } catch {
      return null;
    }
  }
  return value;
}

function mapErrorLog(row: AdminErrorLogRow): AdminErrorLog {
  const firstSeenAt = adminTimestamp(row.first_seen_at);
  const lastSeenAt = adminTimestamp(row.last_seen_at);
  if (firstSeenAt === null || lastSeenAt === null) throw new Error('An error log must have first_seen_at and last_seen_at.');
  return {
    id: row.id,
    fingerprint: row.fingerprint,
    level: row.level,
    message: row.message,
    endpoint: row.endpoint,
    count: adminInteger(row.count),
    first_seen_at: firstSeenAt,
    last_seen_at: lastSeenAt,
    status: row.status,
    resolved_by: row.resolved_by,
    resolved_at: adminTimestamp(row.resolved_at),
  };
}

function mapErrorLogDetail(row: AdminErrorLogRow): AdminErrorLogDetail {
  return {
    ...mapErrorLog(row),
    stack: row.stack,
    metadata: parseErrorMetadata(row.metadata),
    user_id: row.user_id,
  };
}

const ADMIN_ERROR_LOG_SELECT = `SELECT id, fingerprint, level, message, stack, endpoint, user_id, metadata,
  count, first_seen_at, last_seen_at, status, resolved_by, resolved_at FROM error_logs`;

interface AdminAnnouncementRow extends Record<string, unknown> {
  id: string;
  title: string;
  body: string;
  level: AdminAnnouncementLevel;
  status: AdminAnnouncementStatus;
  published_at: Date | string | null;
  expires_at: Date | string | null;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  read_count: string | number | bigint;
}

interface AdminAnnouncementReadRow extends Record<string, unknown> {
  user_id: string;
  email: string | null;
  read_at: Date | string;
}

function mapAnnouncement(row: AdminAnnouncementRow): AdminAnnouncement {
  const createdAt = adminTimestamp(row.created_at);
  const updatedAt = adminTimestamp(row.updated_at);
  if (createdAt === null || updatedAt === null) throw new Error('An announcement must have created_at and updated_at.');
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    level: row.level,
    status: row.status,
    published_at: adminTimestamp(row.published_at),
    expires_at: adminTimestamp(row.expires_at),
    created_by: row.created_by,
    created_at: createdAt,
    updated_at: updatedAt,
    read_count: adminInteger(row.read_count),
  };
}

const ADMIN_ANNOUNCEMENT_SELECT = `SELECT a.id, a.title, a.body, a.level, a.status, a.published_at, a.expires_at,
  a.created_by, a.created_at, a.updated_at,
  (SELECT COUNT(*)::bigint FROM announcement_reads r WHERE r.announcement_id = a.id) AS read_count
  FROM announcements a`;

interface AdminAuditRow extends Record<string, unknown> {
  id: string;
  actor_user_id: string | null;
  target_user_id: string | null;
  action: string;
  target_type: string | null;
  metadata: string | null;
  ip_address: string | null;
  created_at: Date | string;
}

interface OAuthAuthCodeRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  client_id: string;
  client_name: string | null;
  redirect_uri: string;
  scopes: string;
  code_hash: string;
  code_challenge: string;
  expires_at: Date | string;
  consumed_at: Date | string | null;
}

interface OAuthAuthorizationRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  client_id: string;
  client_name: string | null;
  redirect_uri: string;
  scopes: string;
  access_token_hash: string;
  refresh_token_hash: string;
  expires_at: Date | string;
  refresh_expires_at: Date | string;
  revoked_at: Date | string | null;
  created_at: Date | string;
}

function oauthTimestamp(value: Date | string | null): Date | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Database returned an invalid OAuth timestamp.');
  return date;
}

function mapOAuthAuthCode(row: OAuthAuthCodeRow): OAuthAuthCodeRecord {
  const expiresAt = oauthTimestamp(row.expires_at);
  if (expiresAt === null) throw new Error('An OAuth authorization code must have expires_at.');
  return {
    id: row.id,
    userId: row.user_id,
    clientId: row.client_id,
    clientName: row.client_name,
    redirectUri: row.redirect_uri,
    scopes: row.scopes,
    codeHash: row.code_hash,
    codeChallenge: row.code_challenge,
    expiresAt,
    consumedAt: oauthTimestamp(row.consumed_at),
  };
}

function mapOAuthAuthorization(row: OAuthAuthorizationRow): OAuthAuthorizationRecord {
  const expiresAt = oauthTimestamp(row.expires_at);
  const refreshExpiresAt = oauthTimestamp(row.refresh_expires_at);
  const createdAt = oauthTimestamp(row.created_at);
  if (expiresAt === null || refreshExpiresAt === null || createdAt === null) {
    throw new Error('An OAuth authorization must have expires_at, refresh_expires_at and created_at.');
  }
  return {
    id: row.id,
    userId: row.user_id,
    clientId: row.client_id,
    clientName: row.client_name,
    redirectUri: row.redirect_uri,
    scopes: row.scopes,
    accessTokenHash: row.access_token_hash,
    refreshTokenHash: row.refresh_token_hash,
    expiresAt,
    refreshExpiresAt,
    revokedAt: oauthTimestamp(row.revoked_at),
    createdAt,
  };
}

interface McpConfirmationRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  authorization_id: string;
  item_id: string;
  client_id: string;
  client_name: string | null;
  authorization_revoked_at: Date | string | null;
  expires_at: Date | string;
  approved_at: Date | string | null;
  denied_at: Date | string | null;
  consumed_at: Date | string | null;
  created_at: Date | string;
}

function mapMcpConfirmation(row: McpConfirmationRow): McpConfirmationRecord {
  const expiresAt = oauthTimestamp(row.expires_at);
  const createdAt = oauthTimestamp(row.created_at);
  if (expiresAt === null || createdAt === null) {
    throw new Error('An MCP confirmation must have expires_at and created_at.');
  }
  return {
    id: row.id,
    userId: row.user_id,
    authorizationId: row.authorization_id,
    itemId: row.item_id,
    clientId: row.client_id,
    clientName: row.client_name,
    authorizationRevokedAt: oauthTimestamp(row.authorization_revoked_at),
    expiresAt,
    approvedAt: oauthTimestamp(row.approved_at),
    deniedAt: oauthTimestamp(row.denied_at),
    consumedAt: oauthTimestamp(row.consumed_at),
    createdAt,
  };
}

function adminTimestamp(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Database returned an invalid admin timestamp.');
  return date.toISOString();
}

function adminInteger(value: string | number | bigint): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('Database returned an admin count outside the supported JSON integer range.');
  }
  return parsed;
}

function mapDeviceListItem(row: DeviceListRow): DeviceListItem {
  if (Number.isNaN(Date.parse(row.created_at))) throw new Error('Database returned an invalid device timestamp.');
  return {
    id: row.id,
    device_name: row.device_name,
    device_type: row.device_type,
    created_at: row.created_at,
    revoked_at: adminTimestamp(row.revoked_at),
    last_active_at: adminTimestamp(row.last_active_at),
  };
}

const ADMIN_SETTING_KEY_SET = new Set<string>(ADMIN_SETTING_KEYS);
const AUDIT_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizedAuditMetadata(action: string, raw: string | null): AdminAuditMetadata {
  let parsed: unknown;
  try {
    parsed = raw === null ? {} : JSON.parse(raw) as unknown;
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const metadata = parsed as Record<string, unknown>;
  if (action === 'settings_update') {
    const keys = metadata['keys_changed'];
    const safeKeys = Array.isArray(keys)
      ? keys.filter((key): key is AdminSettingKey => typeof key === 'string' && ADMIN_SETTING_KEY_SET.has(key))
      : [];
    return { keys_changed: safeKeys };
  }
  if (action === 'device_revoke') {
    const deviceId = metadata['device_id'];
    return typeof deviceId === 'string' && AUDIT_UUID_PATTERN.test(deviceId)
      ? { device_id: deviceId }
      : {};
  }
  return {};
}

function mapAdminUser(row: AdminUserRow): AdminUserSummary {
  const createdAt = adminTimestamp(row.created_at);
  if (createdAt === null) throw new Error('A user must have created_at.');
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    avatar_url: row.avatar_url,
    created_at: createdAt,
    email_verified_at: adminTimestamp(row.email_verified_at),
    disabled_at: adminTimestamp(row.disabled_at),
    is_admin: row.is_admin,
    is_super_admin: row.is_super_admin,
    device_count: adminInteger(row.device_count),
    last_login_at: adminTimestamp(row.last_login_at),
    ciphertext_total_bytes: adminInteger(row.ciphertext_total_bytes),
  };
}

function mapAdminDeviceType(value: string): AdminDeviceType {
  if (value === 'app' || value === 'extension' || value === 'web') return value;
  throw new Error('Database returned an unknown device type.');
}

function mapAdminDevice(row: AdminDeviceRow): AdminDeviceSummary {
  const createdAt = adminTimestamp(row.created_at);
  if (createdAt === null) throw new Error('A device must have created_at.');
  return {
    id: row.id,
    device_name: row.device_name,
    device_type: mapAdminDeviceType(row.device_type),
    revoked_at: adminTimestamp(row.revoked_at),
    created_at: createdAt,
    last_login_at: adminTimestamp(row.last_login_at),
  };
}

function mapAuthCode(row: AuthCodeRow): AuthCodeRecord {
  return {
    id: row.id,
    email: row.email,
    codeHash: row.code_hash,
    purpose: row.purpose,
    expiresAt: row.expires_at,
    attempts: row.attempts,
    usedAt: row.used_at,
    createdAt: row.created_at,
  };
}

async function first<Row extends Record<string, unknown>>(
  connection: SqlConnection,
  text: string,
  values: readonly unknown[] = [],
): Promise<Row | null> {
  const result = await connection.query<Row>(text, values);
  return result.rows[0] ?? null;
}

class SqlAuthTransaction implements AuthTransaction {
  constructor(private readonly connection: SqlConnection) {}

  async getSetting(key: string): Promise<string | null> {
    const row = await first<{ value: string }>(this.connection,
      'SELECT value FROM server_settings WHERE key = $1', [key]);
    return row?.value ?? null;
  }

  async lockSettingsForUpdate(): Promise<void> {
    await this.connection.query('LOCK TABLE server_settings IN SHARE ROW EXCLUSIVE MODE');
  }

  async listSettings(): Promise<readonly { readonly key: string; readonly value: string }[]> {
    const result = await this.connection.query<{ key: string; value: string }>(
      'SELECT key, value FROM server_settings ORDER BY key',
    );
    return result.rows;
  }

  async setSetting(key: string, value: string): Promise<void> {
    await this.connection.query(
      `INSERT INTO server_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, value],
    );
  }

  async deleteSetting(key: string): Promise<void> {
    await this.connection.query('DELETE FROM server_settings WHERE key = $1', [key]);
  }

  async insertUser(email: string, passwordHash: string, emailVerifiedAt: Date | null, displayName: string): Promise<string | null> {
    const row = await first<{ id: string }>(this.connection,
      `INSERT INTO users (email, login_password_hash, email_verified_at, display_name)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING
       RETURNING id`, [email, passwordHash, emailVerifiedAt, displayName]);
    return row?.id ?? null;
  }

  async findUserByEmailForUpdate(email: string): Promise<AuthUser | null> {
    const row = await first<UserRow>(this.connection,
      `SELECT id, email, login_password_hash, disabled_at, email_verified_at
       FROM users WHERE email = $1 FOR UPDATE`, [email]);
    return row ? mapUser(row) : null;
  }

  async setEmailVerified(userId: string, verifiedAt: Date): Promise<void> {
    await this.connection.query(
      'UPDATE users SET email_verified_at = COALESCE(email_verified_at, $2) WHERE id = $1',
      [userId, verifiedAt],
    );
  }

  async insertAuthCode(input: {
    readonly email: string;
    readonly codeHash: string;
    readonly purpose: AuthCodePurpose;
    readonly expiresAt: Date;
    readonly createdAt: Date;
  }): Promise<void> {
    await this.connection.query(
      `INSERT INTO auth_codes (email, code_hash, purpose, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [input.email, input.codeHash, input.purpose, input.expiresAt, input.createdAt],
    );
  }

  async invalidateAuthCodes(email: string, purpose: AuthCodePurpose, invalidatedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE auth_codes SET used_at = $3
       WHERE email = $1 AND purpose = $2 AND used_at IS NULL`,
      [email, purpose, invalidatedAt],
    );
  }

  async findLatestAuthCodeForUpdate(email: string, purpose: AuthCodePurpose): Promise<AuthCodeRecord | null> {
    const row = await first<AuthCodeRow>(this.connection,
      `SELECT id, email, code_hash, purpose, expires_at, attempts, used_at, created_at
       FROM auth_codes WHERE email = $1 AND purpose = $2
       ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`, [email, purpose]);
    return row ? mapAuthCode(row) : null;
  }

  async recordAuthCodeFailure(authCodeId: string, attemptedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE auth_codes
       SET attempts = attempts + 1,
           used_at = CASE WHEN attempts + 1 >= 5 THEN $2 ELSE used_at END
       WHERE id = $1 AND used_at IS NULL`,
      [authCodeId, attemptedAt],
    );
  }

  async consumeAuthCode(authCodeId: string, consumedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE auth_codes SET used_at = $2
       WHERE id = $1 AND used_at IS NULL AND attempts < 5 AND expires_at > $2
       RETURNING id`, [authCodeId, consumedAt]);
    return row !== null;
  }

  async incrementRateLimit(window: RateLimitWindow): Promise<number> {
    const row = await first<{ count: number }>(this.connection,
      `INSERT INTO rate_limits (scope, key, count, window_start, expires_at)
       VALUES ($1, $2, 1, $3, $4)
       ON CONFLICT (scope, key, window_start)
       DO UPDATE SET count = rate_limits.count + 1, expires_at = EXCLUDED.expires_at
       RETURNING count`,
      [window.scope, window.key, window.windowStart, window.expiresAt],
    );
    if (!row) throw new Error('Rate-limit increment did not return a count.');
    return row.count;
  }

  async decrementRateLimit(window: RateLimitWindow): Promise<void> {
    await this.connection.query(
      `UPDATE rate_limits SET count = GREATEST(count - 1, 0)
       WHERE scope = $1 AND key = $2 AND window_start = $3`,
      [window.scope, window.key, window.windowStart],
    );
  }

  async findUserForUpdate(userId: string): Promise<AuthUser | null> {
    const row = await first<UserRow>(this.connection,
      `SELECT id, email, login_password_hash, disabled_at, email_verified_at
       FROM users WHERE id = $1 FOR UPDATE`, [userId]);
    return row ? mapUser(row) : null;
  }

  async findUsersForUpdate(userIds: readonly string[]): Promise<readonly AuthUser[]> {
    const uniqueIds = [...new Set(userIds)].sort();
    if (uniqueIds.length === 0) return [];
    const result = await this.connection.query<UserRow>(
      `SELECT id, email, login_password_hash, disabled_at, email_verified_at
       FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
      [uniqueIds],
    );
    return result.rows.map(mapUser);
  }

  async setUserDisabledAt(userId: string, disabledAt: Date | null): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      'UPDATE users SET disabled_at = $2 WHERE id = $1 RETURNING id', [userId, disabledAt]);
    return row !== null;
  }

  async grantAdminRole(userId: string, assignedBy: string, assignedAt: Date): Promise<boolean> {
    const role = await first<{ id: string }>(this.connection,
      "SELECT id FROM roles WHERE name = 'admin'");
    if (role === null) return false;
    await this.connection.query(
      `INSERT INTO user_roles (user_id, role_id, assigned_at, assigned_by)
       VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, role_id) DO NOTHING`,
      [userId, role.id, assignedAt, assignedBy],
    );
    return true;
  }

  async ensureDefaultRoles(): Promise<void> {
    await this.connection.query(
      `INSERT INTO roles (name) VALUES ('admin'), ('user'), ('super_admin')
       ON CONFLICT (name) DO NOTHING`,
    );
  }

  async ensureDefaultPermissions(): Promise<void> {
    await this.connection.query(
      `INSERT INTO permissions (key, module, description) VALUES
         ('overview:read', 'overview', '看控制台总览与用户趋势'),
         ('users:read', 'users', '看用户列表与详情'),
         ('users:disable', 'users', '停用/启用用户'),
         ('users:delete', 'users', '删除用户账号'),
         ('users:revoke_devices', 'users', '吊销用户设备（全部与单个）'),
         ('settings:read', 'settings', '看服务器设置'),
         ('settings:manage', 'settings', '改服务器设置'),
         ('audit:read', 'audit', '看审计日志'),
         ('roles:read', 'roles', '看角色与权限目录'),
         ('roles:create', 'roles', '新建角色'),
         ('roles:edit', 'roles', '编辑角色（改名与权限）'),
         ('roles:delete', 'roles', '删除角色'),
         ('roles:assign', 'roles', '指派/移除角色用户、指定/取消管理员'),
         ('announcements:read', 'announcements', '看公告列表与详情'),
         ('announcements:create', 'announcements', '新建公告'),
         ('announcements:edit', 'announcements', '编辑公告'),
         ('announcements:publish', 'announcements', '发布、下线、归档公告'),
         ('announcements:delete', 'announcements', '删除公告'),
         ('security:read', 'security', '看安全中心'),
         ('health:read', 'health', '看系统健康与任务'),
         ('errors:read', 'errors', '看错误日志'),
         ('errors:resolve', 'errors', '处理、重开错误日志'),
         ('billing:read', 'billing', '看计费订阅、支付记录、价格与赠礼码'),
         ('billing:manage', 'billing', '改价格、支付商密钥与赠礼码')
       ON CONFLICT (key) DO NOTHING`,
    );
    await this.connection.query(
      `INSERT INTO role_permissions (role_id, permission_id)
       SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.name = 'admin'
       ON CONFLICT (role_id, permission_id) DO NOTHING`,
    );
  }

  async findRoleForUpdate(roleId: string): Promise<{ readonly id: string; readonly name: string; readonly description: string | null } | null> {
    return first<{ id: string; name: string; description: string | null }>(this.connection,
      'SELECT id, name, description FROM roles WHERE id = $1 FOR UPDATE', [roleId]);
  }

  async findRoleByNameForUpdate(name: string): Promise<{ readonly id: string; readonly name: string; readonly description: string | null } | null> {
    return first<{ id: string; name: string; description: string | null }>(this.connection,
      'SELECT id, name, description FROM roles WHERE name = $1 FOR UPDATE', [name]);
  }

  async updateRoleDescription(roleId: string, description: string | null): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      'UPDATE roles SET description = $2 WHERE id = $1 RETURNING id', [roleId, description]);
    return row !== null;
  }

  async findUserPermissionsForUpdate(userId: string): Promise<readonly string[]> {
    const result = await this.connection.query<{ key: string }>(
      `SELECT p.key FROM permissions p
       WHERE EXISTS (
         SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1 AND r.name = 'super_admin'
       ) OR EXISTS (
         SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
         WHERE ur.user_id = $1 AND rp.permission_id = p.id
       )
       ORDER BY p.key`,
      [userId],
    );
    return result.rows.map((row) => row.key);
  }

  async insertRole(name: string, description: string | null): Promise<string> {
    const row = await first<{ id: string }>(this.connection,
      'INSERT INTO roles (name, description) VALUES ($1, $2) RETURNING id', [name, description]);
    if (row === null) throw new Error('Role insert did not return an id.');
    return row.id;
  }

  async setRolePermissions(roleId: string, permissionKeys: readonly string[], grantedBy: string): Promise<void> {
    await this.connection.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
    if (permissionKeys.length === 0) return;
    await this.connection.query(
      `INSERT INTO role_permissions (role_id, permission_id, granted_by)
       SELECT $1, p.id, $2 FROM permissions p WHERE p.key = ANY($3::text[])
       ON CONFLICT (role_id, permission_id) DO NOTHING`,
      [roleId, grantedBy, permissionKeys],
    );
  }

  async deleteRoleById(roleId: string): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      'DELETE FROM roles WHERE id = $1 RETURNING id', [roleId]);
    return row !== null;
  }

  async assignUserRole(userId: string, roleId: string, assignedBy: string, assignedAt: Date): Promise<boolean> {
    const row = await first<{ user_id: string }>(this.connection,
      `INSERT INTO user_roles (user_id, role_id, assigned_at, assigned_by)
       VALUES ($1, $2, $3, $4) ON CONFLICT (user_id, role_id) DO NOTHING RETURNING user_id`,
      [userId, roleId, assignedAt, assignedBy]);
    return row !== null;
  }

  async removeUserRole(userId: string, roleId: string): Promise<boolean> {
    const row = await first<{ user_id: string }>(this.connection,
      'DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2 RETURNING user_id', [userId, roleId]);
    return row !== null;
  }

  async grantRegistrationRoles(userId: string, assignedAt: Date): Promise<boolean> {
    // Backfill for databases created before schema.sql seeded roles: without
    // these rows the grants below would silently grant nothing.
    await this.ensureDefaultRoles();
    await this.ensureDefaultPermissions();
    // Serialize the first-user check. SHARE ROW EXCLUSIVE conflicts with
    // itself (the same lock lockSettingsForUpdate uses), so a concurrent
    // registration waits here until this transaction commits, and its count
    // then sees this user. Plain INSERTs are not blocked (ROW EXCLUSIVE
    // does not conflict), only the role decision waits.
    await this.connection.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const count = await first<{ total_count: string | number | bigint }>(this.connection,
      'SELECT COUNT(*)::bigint AS total_count FROM users');
    if (count === null) throw new Error('User count query returned no row.');
    const isFirstUser = adminInteger(count.total_count) === 1;
    const roleNames = isFirstUser ? ['super_admin', 'admin'] : ['user'];
    await this.connection.query(
      `INSERT INTO user_roles (user_id, role_id, assigned_at, assigned_by)
       SELECT $1, r.id, $2, NULL FROM roles r WHERE r.name = ANY($3::text[])
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [userId, assignedAt, roleNames],
    );
    return isFirstUser;
  }

  async removeAdminRole(userId: string): Promise<boolean> {
    const result = await this.connection.query<{ user_id: string }>(
      `DELETE FROM user_roles ur USING roles r
       WHERE ur.role_id = r.id AND ur.user_id = $1 AND r.name = 'admin'
       RETURNING ur.user_id`,
      [userId],
    );
    return result.rows.length > 0;
  }

  async revokeUserDevice(userId: string, deviceId: string, revokedAt: Date): Promise<boolean> {
    const device = await first<{ id: string }>(this.connection,
      'SELECT id FROM devices WHERE id = $1 AND user_id = $2 FOR UPDATE', [deviceId, userId]);
    if (device === null) return false;
    await this.connection.query(
      `UPDATE devices SET revoked_at = COALESCE(revoked_at, $3)
       WHERE id = $1 AND user_id = $2`,
      [deviceId, userId, revokedAt],
    );
    await this.connection.query(
      `UPDATE refresh_tokens SET revoked_at = $3, revoked_reason = 'device_revoked'
       WHERE user_id = $1 AND device_id = $2 AND revoked_at IS NULL`,
      [userId, deviceId, revokedAt],
    );
    return true;
  }

  async updatePasswordHash(userId: string, expectedHash: string, newHash: string): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE users SET login_password_hash = $3
       WHERE id = $1 AND login_password_hash = $2
       RETURNING id`, [userId, expectedHash, newHash]);
    return row !== null;
  }

  async findReusableDevice(userId: string, deviceId: string): Promise<AuthDevice | null> {
    const row = await first<DeviceRow>(this.connection,
      `SELECT id, device_name, device_type FROM devices
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
       FOR UPDATE`, [deviceId, userId]);
    return row ? { id: row.id, deviceName: row.device_name, deviceType: row.device_type } : null;
  }

  async updateDevice(deviceId: string, userId: string, deviceName: string, deviceType: DeviceType): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE devices SET device_name = $3, device_type = $4
       WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
       RETURNING id`, [deviceId, userId, deviceName, deviceType]);
    return row !== null;
  }

  async insertDevice(userId: string, deviceName: string, deviceType: DeviceType): Promise<string> {
    const row = await first<{ id: string }>(this.connection,
      `INSERT INTO devices (user_id, device_name, device_type)
       VALUES ($1, $2, $3)
       RETURNING id`, [userId, deviceName, deviceType]);
    if (!row) throw new Error('Device insert did not return an ID.');
    return row.id;
  }

  async insertRefreshToken(input: NewRefreshTokenInput): Promise<void> {
    if (!input.deviceId) throw new Error('Refresh tokens must bind a non-empty device ID.');
    await this.connection.query(
      `INSERT INTO refresh_tokens
       (user_id, device_id, token_hash, expires_at, absolute_expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [input.userId, input.deviceId, input.tokenHash, input.expiresAt, input.absoluteExpiresAt, input.createdAt],
    );
  }

  async findRefreshUserIdByHash(tokenHash: string): Promise<string | null> {
    const row = await first<{ user_id: string }>(this.connection,
      'SELECT user_id FROM refresh_tokens WHERE token_hash = $1', [tokenHash]);
    return row?.user_id ?? null;
  }

  async lockRefreshUser(userId: string): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      'SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
    return row !== null;
  }

  async findRefreshTokenForUpdate(tokenHash: string): Promise<RefreshTokenRecord | null> {
    const row = await first<RefreshRow>(this.connection,
      `SELECT id, user_id, device_id, token_hash, expires_at, absolute_expires_at,
              revoked_at, revoked_reason, reuse_alerted_at
       FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE`, [tokenHash]);
    return row ? mapRefresh(row) : null;
  }

  async findLatestRefreshTokenForDevice(userId: string, deviceId: string, now: Date): Promise<RefreshTokenRecord | null> {
    const row = await first<RefreshRow>(this.connection,
      `SELECT id, user_id, device_id, token_hash, expires_at, absolute_expires_at,
              revoked_at, revoked_reason, reuse_alerted_at
       FROM refresh_tokens
       WHERE user_id = $1 AND device_id = $2 AND revoked_at IS NULL
         AND expires_at > $3 AND absolute_expires_at > $3
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [userId, deviceId, now]);
    return row ? mapRefresh(row) : null;
  }

  async findRefreshOwnerStatus(userId: string, deviceId: string): Promise<RefreshOwnerStatus | null> {
    const row = await first<OwnerStatusRow>(this.connection,
      `SELECT u.email, u.disabled_at AS account_disabled_at, d.revoked_at AS device_revoked_at
       FROM users u
       JOIN devices d ON d.user_id = u.id
       WHERE u.id = $1 AND d.id = $2
       FOR UPDATE OF u, d`, [userId, deviceId]);
    return row ? {
      email: row.email,
      accountDisabledAt: row.account_disabled_at,
      deviceRevokedAt: row.device_revoked_at,
    } : null;
  }

  async claimRefreshReuseAlert(refreshTokenId: string, claimedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE refresh_tokens SET reuse_alerted_at = $2
       WHERE id = $1 AND reuse_alerted_at IS NULL
       RETURNING id`, [refreshTokenId, claimedAt]);
    return row !== null;
  }

  async revokeAllDevices(userId: string, revokedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE devices SET revoked_at = $2
       WHERE user_id = $1 AND revoked_at IS NULL`, [userId, revokedAt]);
  }

  async revokeAllDevicesAndCount(userId: string, revokedAt: Date): Promise<number> {
    const result = await this.connection.query<{ id: string }>(
      `UPDATE devices SET revoked_at = $2
       WHERE user_id = $1 AND revoked_at IS NULL
       RETURNING id`, [userId, revokedAt]);
    return result.rows.length;
  }

  async revokeAllUnrevokedRefreshTokens(userId: string, revokedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE refresh_tokens SET revoked_at = $2, revoked_reason = 'device_revoked'
       WHERE user_id = $1 AND revoked_at IS NULL`, [userId, revokedAt]);
  }

  async revokeAllRefreshTokensForAccountDisabled(userId: string, revokedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE refresh_tokens SET revoked_at = $2, revoked_reason = 'account_disabled'
       WHERE user_id = $1 AND revoked_at IS NULL`, [userId, revokedAt]);
  }

  async revokeAllPasswordResetRefreshTokens(userId: string, revokedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE refresh_tokens SET revoked_at = $2, revoked_reason = 'password_changed'
       WHERE user_id = $1 AND revoked_at IS NULL`, [userId, revokedAt]);
  }

  async revokeAllOAuthAuthorizations(userId: string, revokedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE oauth_authorizations SET revoked_at = $2
       WHERE user_id = $1 AND revoked_at IS NULL`, [userId, revokedAt]);
  }

  async insertOAuthAuthCode(input: OAuthAuthCodeInput): Promise<void> {
    await this.connection.query(
      `INSERT INTO oauth_auth_codes
         (user_id, client_id, client_name, redirect_uri, scopes, code_hash, code_challenge,
          code_challenge_method, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'S256', $8, $9)`,
      [input.userId, input.clientId, input.clientName, input.redirectUri, input.scopes, input.codeHash,
        input.codeChallenge, input.expiresAt, input.createdAt]);
  }

  async findOAuthAuthCodeForUpdate(codeHash: string): Promise<OAuthAuthCodeRecord | null> {
    const row = await first<OAuthAuthCodeRow>(this.connection,
      `SELECT id, user_id, client_id, client_name, redirect_uri, scopes, code_hash, code_challenge,
              expires_at, consumed_at
       FROM oauth_auth_codes WHERE code_hash = $1 FOR UPDATE`, [codeHash]);
    return row === null ? null : mapOAuthAuthCode(row);
  }

  async consumeOAuthAuthCode(codeHash: string, consumedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE oauth_auth_codes SET consumed_at = $2
       WHERE code_hash = $1 AND consumed_at IS NULL
       RETURNING id`, [codeHash, consumedAt]);
    return row !== null;
  }

  async deleteOAuthAuthorizationCode(codeHash: string): Promise<void> {
    await this.connection.query(
      'DELETE FROM oauth_auth_codes WHERE code_hash = $1',
      [codeHash],
    );
  }

  async insertMcpConfirmation(input: McpConfirmationInput): Promise<string> {
    const id = randomUUID();
    await this.connection.query(
      `INSERT INTO mcp_confirmations
         (id, user_id, authorization_id, item_id, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, input.userId, input.authorizationId, input.itemId, input.expiresAt, input.createdAt]);
    return id;
  }

  async findMcpConfirmationForUpdate(id: string): Promise<McpConfirmationRecord | null> {
    const row = await first<McpConfirmationRow>(this.connection,
      `SELECT mc.id, mc.user_id, mc.authorization_id, mc.item_id, oa.client_id, oa.client_name, oa.revoked_at AS authorization_revoked_at,
              mc.expires_at, mc.approved_at, mc.denied_at, mc.consumed_at, mc.created_at
       FROM mcp_confirmations mc
       JOIN oauth_authorizations oa ON oa.id = mc.authorization_id
       WHERE mc.id = $1
       FOR UPDATE OF mc`, [id]);
    return row === null ? null : mapMcpConfirmation(row);
  }

  async findPendingMcpConfirmationForUpdate(
    userId: string,
    authorizationId: string,
    itemId: string,
    now: Date,
  ): Promise<McpConfirmationRecord | null> {
    const row = await first<McpConfirmationRow>(this.connection,
      `SELECT mc.id, mc.user_id, mc.authorization_id, mc.item_id, oa.client_id, oa.client_name, oa.revoked_at AS authorization_revoked_at,
              mc.expires_at, mc.approved_at, mc.denied_at, mc.consumed_at, mc.created_at
       FROM mcp_confirmations mc
       JOIN oauth_authorizations oa ON oa.id = mc.authorization_id
       WHERE mc.user_id = $1 AND mc.authorization_id = $2 AND mc.item_id = $3
         AND mc.approved_at IS NULL AND mc.denied_at IS NULL AND mc.consumed_at IS NULL
         AND mc.expires_at > $4
       ORDER BY mc.created_at DESC
       LIMIT 1
       FOR UPDATE OF mc`, [userId, authorizationId, itemId, now]);
    return row === null ? null : mapMcpConfirmation(row);
  }

  async findApprovedMcpConfirmationForUpdate(
    userId: string,
    authorizationId: string,
    itemId: string,
    now: Date,
  ): Promise<McpConfirmationRecord | null> {
    const row = await first<McpConfirmationRow>(this.connection,
      `SELECT mc.id, mc.user_id, mc.authorization_id, mc.item_id, oa.client_id, oa.client_name, oa.revoked_at AS authorization_revoked_at,
              mc.expires_at, mc.approved_at, mc.denied_at, mc.consumed_at, mc.created_at
       FROM mcp_confirmations mc
       JOIN oauth_authorizations oa ON oa.id = mc.authorization_id
       WHERE mc.user_id = $1 AND mc.authorization_id = $2 AND mc.item_id = $3
         AND mc.approved_at IS NOT NULL AND mc.denied_at IS NULL AND mc.consumed_at IS NULL
         AND mc.expires_at > $4
       ORDER BY mc.created_at DESC
       LIMIT 1
       FOR UPDATE OF mc`, [userId, authorizationId, itemId, now]);
    return row === null ? null : mapMcpConfirmation(row);
  }

  async approveMcpConfirmation(id: string, approvedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE mcp_confirmations SET approved_at = $2
       WHERE id = $1 AND approved_at IS NULL AND denied_at IS NULL AND consumed_at IS NULL
         AND expires_at > $2
       RETURNING id`, [id, approvedAt]);
    return row !== null;
  }

  async denyMcpConfirmation(id: string, deniedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE mcp_confirmations SET denied_at = $2
       WHERE id = $1 AND approved_at IS NULL AND denied_at IS NULL AND consumed_at IS NULL
         AND expires_at > $2
       RETURNING id`, [id, deniedAt]);
    return row !== null;
  }

  async consumeMcpConfirmation(id: string, consumedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE mcp_confirmations SET consumed_at = $2
       WHERE id = $1 AND approved_at IS NOT NULL AND denied_at IS NULL AND consumed_at IS NULL
         AND expires_at > $2
       RETURNING id`, [id, consumedAt]);
    return row !== null;
  }

  async findVaultItemPayloadForUpdate(userId: string, itemId: string): Promise<VaultItemPayload | null> {
    const row = await first<VaultRow>(this.connection,
      `SELECT id, user_id, version, overview_ciphertext, overview_nonce,
              detail_ciphertext, detail_nonce, domain_hmac, updated_at, deleted_at,
              device_id, deleted_by_device_id
       FROM vault_items WHERE user_id = $1 AND id = $2 FOR UPDATE`, [userId, itemId]);
    return row === null ? null : mapVaultItemPayload(row);
  }

  async insertOAuthAuthorization(input: OAuthAuthorizationInput): Promise<string> {
    const row = await first<{ id: string }>(this.connection,
      `INSERT INTO oauth_authorizations
         (user_id, client_id, client_name, redirect_uri, scopes, access_token_hash,
          refresh_token_hash, expires_at, refresh_expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [input.userId, input.clientId, input.clientName, input.redirectUri, input.scopes,
        input.accessTokenHash, input.refreshTokenHash, input.expiresAt,
        input.refreshExpiresAt, input.createdAt]);
    if (row === null) throw new Error('The OAuth authorization insert did not return an id.');
    return row.id;
  }

  async findOAuthAuthorizationByRefreshTokenHashForUpdate(
    tokenHash: string,
  ): Promise<OAuthAuthorizationRecord | null> {
    const row = await first<OAuthAuthorizationRow>(this.connection,
      `SELECT id, user_id, client_id, client_name, redirect_uri, scopes, access_token_hash,
              refresh_token_hash, expires_at, refresh_expires_at, revoked_at, created_at
       FROM oauth_authorizations WHERE refresh_token_hash = $1 FOR UPDATE`, [tokenHash]);
    return row === null ? null : mapOAuthAuthorization(row);
  }

  async rotateOAuthAuthorization(id: string, rotation: OAuthAuthorizationRotation): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE oauth_authorizations
       SET access_token_hash = $2, refresh_token_hash = $3, expires_at = $4, refresh_expires_at = $5
       WHERE id = $1 AND revoked_at IS NULL
       RETURNING id`,
      [id, rotation.accessTokenHash, rotation.refreshTokenHash, rotation.expiresAt,
        rotation.refreshExpiresAt]);
    return row !== null;
  }

  async revokeOAuthAuthorizationByTokenHash(tokenHash: string, revokedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE oauth_authorizations SET revoked_at = $2
       WHERE (access_token_hash = $1 OR refresh_token_hash = $1) AND revoked_at IS NULL
       RETURNING id`, [tokenHash, revokedAt]);
    return row !== null;
  }

  async findUserRolesForUpdate(userId: string): Promise<readonly string[]> {
    const result = await this.connection.query<{ name: string }>(
      `SELECT r.name FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1
       ORDER BY r.name
       FOR UPDATE OF ur`, [userId]);
    return result.rows.map((row) => row.name);
  }

  async deleteAuthCodesForEmail(email: string): Promise<void> {
    await this.connection.query('DELETE FROM auth_codes WHERE email = $1', [email]);
  }

  async deleteEmailRateLimits(emailKey: string): Promise<void> {
    await this.connection.query(
      `DELETE FROM rate_limits
       WHERE key = $1 AND scope IN ('login_email', 'password_recovery_email')`,
      [emailKey],
    );
  }

  async deleteUser(userId: string): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      'DELETE FROM users WHERE id = $1 RETURNING id', [userId]);
    return row !== null;
  }

  async insertAuditLog(input: AuthAuditLogInput): Promise<void> {
    await this.connection.query(
      `INSERT INTO audit_logs
       (actor_user_id, target_user_id, action, target_type, metadata, ip_address, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [input.actorUserId, input.targetUserId, input.action, input.targetType,
        input.metadata, input.ipAddress, input.createdAt],
    );
  }

  async markRefreshTokenRotated(refreshTokenId: string, revokedAt: Date): Promise<boolean> {
    const row = await first<{ id: string }>(this.connection,
      `UPDATE refresh_tokens SET revoked_at = $2, revoked_reason = 'rotated'
       WHERE id = $1 AND revoked_at IS NULL
       RETURNING id`, [refreshTokenId, revokedAt]);
    return row !== null;
  }

  async revokeRefreshTokenForLogout(refreshTokenId: string, revokedAt: Date): Promise<void> {
    await this.connection.query(
      `UPDATE refresh_tokens SET revoked_at = $2, revoked_reason = 'logout'
       WHERE id = $1 AND revoked_at IS NULL`, [refreshTokenId, revokedAt]);
  }

  async insertLoginLog(input: LoginLogInput): Promise<void> {
    await this.connection.query(
      `INSERT INTO login_logs
       (user_id, device_id, device_name, ip_address, user_agent, result, failure_code, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [input.userId, input.deviceId, input.deviceName, input.ipAddress, input.userAgent,
        input.result, input.failureCode, input.createdAt],
    );
  }
}

interface VaultRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  version: string | number | bigint;
  overview_ciphertext: string | null;
  overview_nonce: string | null;
  detail_ciphertext: string | null;
  detail_nonce: string | null;
  domain_hmac: string | null;
  updated_at: Date | string | null;
  deleted_at: Date | string | null;
  device_id: string | null;
  deleted_by_device_id: string | null;
}

interface VaultWriteRow extends Record<string, unknown> {
  id: string;
  version: string | number | bigint;
  updated_at: Date | string | null;
  deleted_at?: Date | string | null;
}

function timestampIso(value: VaultTimestamp): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Database returned an invalid vault timestamp.');
  return date.toISOString();
}

function apiVersion(value: string | number | bigint): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error('Database returned a vault version outside the supported JSON integer range.');
  }
  return parsed;
}

function samePayload(row: VaultRow, input: VaultItemInput): boolean {
  return row.overview_ciphertext === input.overview_ciphertext &&
    row.overview_nonce === input.overview_nonce &&
    row.detail_ciphertext === input.detail_ciphertext &&
    row.detail_nonce === input.detail_nonce &&
    row.domain_hmac === input.domain_hmac;
}

function mapVaultItemResponse(row: VaultWriteRow): VaultItemResponse {
  const updatedAt = timestampIso(row.updated_at);
  if (updatedAt === null) throw new Error('An active vault item must have updated_at.');
  return { id: row.id, version: apiVersion(row.version), updated_at: updatedAt };
}

function mapVaultItemPayload(row: VaultRow): VaultItemPayload {
  if (row.overview_ciphertext === null || row.overview_nonce === null ||
      row.detail_ciphertext === null || row.detail_nonce === null) {
    throw new Error('A vault item must have overview and detail ciphertext.');
  }
  return {
    id: row.id,
    version: apiVersion(row.version),
    overview_ciphertext: row.overview_ciphertext,
    overview_nonce: row.overview_nonce,
    detail_ciphertext: row.detail_ciphertext,
    detail_nonce: row.detail_nonce,
    domain_hmac: row.domain_hmac,
    deletedAt: row.deleted_at,
  };
}

function existingPostOutcome(row: VaultRow, userId: string, input: VaultItemInput): VaultCreateOutcome {
  if (row.user_id !== userId) return { kind: 'item_id_conflict' };
  if (row.deleted_at !== null) return { kind: 'deleted' };
  if (samePayload(row, input)) {
    return { kind: 'ok', item: mapVaultItemResponse(row), replayed: true };
  }
  return { kind: 'payload_conflict' };
}

const ADMIN_USER_SUMMARY_SELECT = `
  SELECT u.id, u.email, u.display_name, u.avatar_url, u.created_at, u.email_verified_at, u.disabled_at,
         EXISTS (
           SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = u.id AND r.name IN ('admin', 'super_admin')
         ) AS is_admin,
         EXISTS (
           SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
           WHERE ur.user_id = u.id AND r.name = 'super_admin'
         ) AS is_super_admin,
         (SELECT COUNT(*)::bigint FROM devices d WHERE d.user_id = u.id) AS device_count,
         (SELECT MAX(ll.created_at) FROM login_logs ll
          WHERE ll.user_id = u.id AND ll.result = 'success') AS last_login_at,
         COALESCE((
           SELECT SUM(octet_length(v.overview_ciphertext) + octet_length(v.overview_nonce) +
                      octet_length(v.detail_ciphertext) + octet_length(v.detail_nonce))
           FROM vault_items v WHERE v.user_id = u.id AND v.deleted_at IS NULL
         ), 0)::bigint AS ciphertext_total_bytes
  FROM users u`;

export interface SqlAuthStoreOptions {
  /** Live pool size for `GET /v1/admin/overview`. Defaults to 1 (single connection). */
  readonly connectionCount?: () => number;
}

/** SQL implementation; the host supplies a transactional PostgreSQL-compatible driver. */

function billingDate(value: Date | string | null): Date {
  if (value === null) throw new Error('Database returned a null billing timestamp.');
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Database returned an invalid billing timestamp.');
  return date;
}

function billingNullableDate(value: Date | string | null): Date | null {
  if (value === null) return null;
  return billingDate(value);
}

function billingPlanCode(value: string): BillingPlan['code'] {
  if (value === 'free' || value === 'pro' || value === 'cloud') return value;
  throw new Error('Database returned an unknown plan code.');
}

interface BillingPlanRow extends Record<string, unknown> {
  code: string;
  name: string;
  storage_limit_bytes: string | number | bigint;
  mcp_monthly_limit: number | null;
  browser_extension: boolean;
  is_active: boolean;
  sort_order: number;
}

function mapBillingPlan(row: BillingPlanRow): BillingPlan {
  return {
    code: billingPlanCode(row.code),
    name: row.name,
    storageLimitBytes: adminInteger(row.storage_limit_bytes),
    mcpMonthlyLimit: row.mcp_monthly_limit,
    browserExtension: row.browser_extension,
    isActive: row.is_active,
    sortOrder: row.sort_order,
  };
}

interface BillingPlanPriceRow extends Record<string, unknown> {
  id: string;
  plan_code: string;
  provider: string;
  interval: string;
  provider_product_id: string | null;
  provider_price_id: string | null;
  amount_cents: number;
  currency: string;
  is_active: boolean;
}

function mapBillingPlanPrice(row: BillingPlanPriceRow): BillingPlanPrice {
  if (row.interval !== 'month' && row.interval !== 'year') {
    throw new Error('Database returned an unknown billing interval.');
  }
  return {
    id: row.id,
    planCode: billingPlanCode(row.plan_code),
    provider: row.provider,
    interval: row.interval,
    providerProductId: row.provider_product_id,
    providerPriceId: row.provider_price_id,
    amountCents: row.amount_cents,
    currency: row.currency,
    isActive: row.is_active,
  };
}

interface BillingProviderRowDb extends Record<string, unknown> {
  provider: string;
  mode: string;
  is_active: boolean;
  api_key_enc: string | null;
  webhook_secret_enc: string | null;
  webhook_secret_prev_enc: string | null;
  display_name: string | null;
}

function mapBillingProviderRow(row: BillingProviderRowDb): BillingProviderRow {
  if (row.mode !== 'test' && row.mode !== 'live') {
    throw new Error('Database returned an unknown billing provider mode.');
  }
  return {
    provider: row.provider,
    mode: row.mode,
    isActive: row.is_active,
    apiKeyEnc: row.api_key_enc,
    webhookSecretEnc: row.webhook_secret_enc,
    webhookSecretPrevEnc: row.webhook_secret_prev_enc,
    displayName: row.display_name,
  };
}

interface BillingSubscriptionRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  provider: string;
  provider_customer_id: string | null;
  provider_subscription_id: string;
  plan_code: string;
  status: string;
  current_period_start: Date | string;
  current_period_end: Date | string;
  cancel_at_period_end: boolean;
  source: string;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapBillingSubscription(row: BillingSubscriptionRow): BillingSubscription {
  if (
    row.status !== 'active' && row.status !== 'past_due' &&
    row.status !== 'expired' && row.status !== 'failed'
  ) {
    throw new Error('Database returned an unknown subscription status.');
  }
  if (row.source !== 'checkout' && row.source !== 'gift') {
    throw new Error('Database returned an unknown subscription source.');
  }
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider as BillingSubscription['provider'],
    providerCustomerId: row.provider_customer_id,
    providerSubscriptionId: row.provider_subscription_id,
    planCode: billingPlanCode(row.plan_code),
    status: row.status,
    currentPeriodStart: billingDate(row.current_period_start),
    currentPeriodEnd: billingDate(row.current_period_end),
    cancelAtPeriodEnd: row.cancel_at_period_end,
    source: row.source,
    createdAt: billingDate(row.created_at),
    updatedAt: billingDate(row.updated_at),
  };
}

const BILLING_SUBSCRIPTION_COLUMNS = `id, user_id, provider, provider_customer_id,
  provider_subscription_id, plan_code, status, current_period_start,
  current_period_end, cancel_at_period_end, source, created_at, updated_at`;

interface BillingPaymentRow extends Record<string, unknown> {
  id: string;
  subscription_id: string | null;
  provider: string;
  provider_payment_id: string;
  amount_cents: number;
  currency: string;
  status: string;
  charge_type: string;
  paid_at: Date | string | null;
}

function mapBillingPayment(row: BillingPaymentRow): BillingPayment {
  if (row.status !== 'succeeded' && row.status !== 'failed' && row.status !== 'refunded' && row.status !== 'processing') {
    throw new Error('Database returned an unknown payment status.');
  }
  if (row.charge_type !== 'new' && row.charge_type !== 'renewal' && row.charge_type !== 'plan_change') {
    throw new Error('Database returned an unknown payment charge type.');
  }
  return {
    id: row.id,
    subscriptionId: row.subscription_id,
    provider: row.provider,
    providerPaymentId: row.provider_payment_id,
    amountCents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    chargeType: row.charge_type,
    paidAt: billingNullableDate(row.paid_at),
  };
}

/** Admin billing list rows (SD §5.2): snake_case, as returned by the admin API. */

interface AdminBillingSubscriptionRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  user_email: string;
  provider: string;
  provider_subscription_id: string;
  plan_code: string;
  status: string;
  current_period_start: Date | string;
  current_period_end: Date | string;
  cancel_at_period_end: boolean;
  source: string;
  created_at: Date | string;
}

const ADMIN_BILLING_SUBSCRIPTION_COLUMNS = `s.id, s.user_id, u.email AS user_email, s.provider,
  s.provider_subscription_id, s.plan_code, s.status, s.current_period_start,
  s.current_period_end, s.cancel_at_period_end, s.source, s.created_at`;

function mapAdminBillingSubscription(row: AdminBillingSubscriptionRow): AdminBillingSubscription {
  return {
    id: row.id,
    user_id: row.user_id,
    user_email: row.user_email,
    provider: row.provider,
    provider_subscription_id: row.provider_subscription_id,
    plan_code: row.plan_code,
    status: row.status,
    current_period_start: timestampIso(row.current_period_start) ?? '',
    current_period_end: timestampIso(row.current_period_end) ?? '',
    cancel_at_period_end: row.cancel_at_period_end,
    source: row.source,
    created_at: timestampIso(row.created_at) ?? '',
  };
}

interface AdminBillingPaymentRow extends Record<string, unknown> {
  id: string;
  user_id: string;
  user_email: string;
  subscription_id: string | null;
  provider: string;
  provider_payment_id: string;
  amount_cents: number;
  currency: string;
  status: string;
  charge_type: string;
  paid_at: Date | string | null;
}

const ADMIN_BILLING_PAYMENT_COLUMNS = `p.id, p.user_id, u.email AS user_email, p.subscription_id,
  p.provider, p.provider_payment_id, p.amount_cents, p.currency, p.status,
  p.charge_type, p.paid_at`;

function mapAdminBillingPayment(row: AdminBillingPaymentRow): AdminBillingPayment {
  return {
    id: row.id,
    user_id: row.user_id,
    user_email: row.user_email,
    subscription_id: row.subscription_id,
    provider: row.provider,
    provider_payment_id: row.provider_payment_id,
    amount_cents: row.amount_cents,
    currency: row.currency,
    status: row.status,
    charge_type: row.charge_type,
    paid_at: timestampIso(row.paid_at),
  };
}

interface AdminBillingPlanPriceRow extends Record<string, unknown> {
  id: string;
  plan_code: string;
  provider: string;
  interval: string;
  provider_product_id: string | null;
  provider_price_id: string | null;
  amount_cents: number;
  currency: string;
  is_active: boolean;
}

function mapAdminBillingPlanPrice(row: AdminBillingPlanPriceRow): AdminBillingPlanPrice {
  return {
    id: row.id,
    plan_code: row.plan_code,
    provider: row.provider,
    interval: row.interval,
    provider_product_id: row.provider_product_id,
    provider_price_id: row.provider_price_id,
    amount_cents: row.amount_cents,
    currency: row.currency,
    is_active: row.is_active,
  };
}

interface AdminBillingProviderRow extends Record<string, unknown> {
  provider: string;
  mode: string;
  is_active: boolean;
  display_name: string | null;
  api_key_configured: boolean;
  webhook_secret_configured: boolean;
  webhook_secret_prev_configured: boolean;
}

const ADMIN_BILLING_PROVIDER_COLUMNS = `provider, mode, is_active, display_name,
  api_key_enc IS NOT NULL AS api_key_configured,
  webhook_secret_enc IS NOT NULL AS webhook_secret_configured,
  webhook_secret_prev_enc IS NOT NULL AS webhook_secret_prev_configured`;

function mapAdminBillingProvider(row: AdminBillingProviderRow): AdminBillingProvider {
  return {
    provider: row.provider,
    mode: row.mode,
    is_active: row.is_active,
    display_name: row.display_name,
    api_key_configured: row.api_key_configured,
    webhook_secret_configured: row.webhook_secret_configured,
    webhook_secret_prev_configured: row.webhook_secret_prev_configured,
  };
}

interface AdminBillingGiftCodeRow extends Record<string, unknown> {
  id: string;
  code: string;
  plan_code: string;
  interval: string;
  status: string;
  created_at: Date | string;
  expires_at: Date | string;
  redeemed_by: string | null;
  redeemed_by_email: string | null;
  redeemed_at: Date | string | null;
}

const ADMIN_BILLING_GIFT_CODE_COLUMNS = `g.id, g.code, g.plan_code, g.interval, g.status,
  g.created_at, g.expires_at, g.redeemed_by, u.email AS redeemed_by_email, g.redeemed_at`;

function mapAdminBillingGiftCode(row: AdminBillingGiftCodeRow): AdminBillingGiftCode {
  return {
    id: row.id,
    code: row.code,
    plan_code: row.plan_code,
    interval: row.interval,
    status: row.status,
    created_at: timestampIso(row.created_at) ?? '',
    expires_at: timestampIso(row.expires_at) ?? '',
    redeemed_by: row.redeemed_by,
    redeemed_by_email: row.redeemed_by_email,
    redeemed_at: timestampIso(row.redeemed_at),
  };
}

export class SqlAuthStore implements AuthStore, VaultStore, VaultKeyStore, DeviceRevocationStore, DeviceListStore,
  PrivacyConsentStore, AdminUserReadStore, AdminConsoleReadStore, AdminSecurityReadStore, AdminHealthReadStore, AdminErrorLogStore, AdminAnnouncementStore, AdminRoleStore, AdminBillingStore, OAuthStore, McpConfirmationStore, BillingStore {
  constructor(
    private readonly database: TransactionalSqlDatabase,
    private readonly options: SqlAuthStoreOptions = {},
  ) {}

  async findUserByEmail(email: string): Promise<AuthUser | null> {
    const row = await first<UserRow>(this.database,
      `SELECT id, email, login_password_hash, disabled_at, email_verified_at
       FROM users WHERE email = $1`, [email]);
    return row ? mapUser(row) : null;
  }

  async findUserById(userId: string): Promise<{ readonly id: string; readonly email: string; readonly display_name: string | null; readonly avatar_url: string | null } | null> {
    const row = await first<{ id: string; email: string; display_name: string | null; avatar_url: string | null }>(this.database,
      'SELECT id, email, display_name, avatar_url FROM users WHERE id = $1', [userId]);
    return row === null ? null : { id: row.id, email: row.email, display_name: row.display_name, avatar_url: row.avatar_url };
  }

  async getUserPreferences(userId: string): Promise<UserPreferences | null> {
    const row = await first<UserPreferences>(this.database,
      'SELECT auto_lock_minutes, notify_announcements, notify_info, notify_warning, notify_maintenance, notify_email FROM user_preferences WHERE user_id = $1', [userId]);
    return row === null ? null : {
      auto_lock_minutes: row.auto_lock_minutes,
      notify_announcements: row.notify_announcements,
      notify_info: row.notify_info,
      notify_warning: row.notify_warning,
      notify_maintenance: row.notify_maintenance,
      notify_email: row.notify_email,
    };
  }

  async upsertUserPreferences(userId: string, patch: UserPreferencesPatch): Promise<UserPreferences> {
    const current = await this.getUserPreferences(userId);
    const merged: UserPreferences = {
      auto_lock_minutes: patch.auto_lock_minutes ?? current?.auto_lock_minutes ?? 15,
      notify_announcements: patch.notify_announcements ?? current?.notify_announcements ?? true,
      notify_info: patch.notify_info ?? current?.notify_info ?? true,
      notify_warning: patch.notify_warning ?? current?.notify_warning ?? true,
      notify_maintenance: patch.notify_maintenance ?? current?.notify_maintenance ?? true,
      notify_email: patch.notify_email ?? current?.notify_email ?? false,
    };
    const row = await first<UserPreferences>(this.database,
      `INSERT INTO user_preferences (user_id, auto_lock_minutes, notify_announcements, notify_info, notify_warning, notify_maintenance, notify_email) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (user_id) DO UPDATE SET auto_lock_minutes = EXCLUDED.auto_lock_minutes, notify_announcements = EXCLUDED.notify_announcements, notify_info = EXCLUDED.notify_info, notify_warning = EXCLUDED.notify_warning, notify_maintenance = EXCLUDED.notify_maintenance, notify_email = EXCLUDED.notify_email
       RETURNING auto_lock_minutes, notify_announcements, notify_info, notify_warning, notify_maintenance, notify_email`,
      [userId, merged.auto_lock_minutes, merged.notify_announcements, merged.notify_info, merged.notify_warning, merged.notify_maintenance, merged.notify_email]);
    if (row === null) throw new Error('Failed to save user preferences.');
    return {
      auto_lock_minutes: row.auto_lock_minutes,
      notify_announcements: row.notify_announcements,
      notify_info: row.notify_info,
      notify_warning: row.notify_warning,
      notify_maintenance: row.notify_maintenance,
      notify_email: row.notify_email,
    };
  }

  /** Notification flags for the announcement bell; no row means all on. */
  async getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
    const preferences = await this.getUserPreferences(userId);
    return {
      notify_announcements: preferences?.notify_announcements ?? true,
      notify_info: preferences?.notify_info ?? true,
      notify_warning: preferences?.notify_warning ?? true,
      notify_maintenance: preferences?.notify_maintenance ?? true,
    };
  }

  /**
   * Email recipients for a published announcement. The level column is
   * picked from a fixed map (never from input), so the query stays safe.
   */
  async listAnnouncementEmailRecipients(level: AdminAnnouncementLevel): Promise<readonly string[]> {
    const levelColumn: Record<AdminAnnouncementLevel, string> = {
      info: 'notify_info',
      warning: 'notify_warning',
      maintenance: 'notify_maintenance',
    };
    const rows = await this.database.query<{ email: string }>(
      `SELECT u.email FROM users u
       JOIN user_preferences p ON p.user_id = u.id
       WHERE p.notify_email = TRUE AND p.notify_announcements = TRUE AND p.${levelColumn[level]} = TRUE`,
      []);
    return rows.rows.map((row) => row.email);
  }

  async updateUserProfile(userId: string, patch: { readonly displayName?: string | null; readonly avatarUrl?: string | null }): Promise<{ readonly id: string; readonly email: string; readonly display_name: string | null; readonly avatar_url: string | null } | null> {
    const sets: string[] = [];
    const values: unknown[] = [userId];
    if (patch.displayName !== undefined) {
      values.push(patch.displayName);
      sets.push(`display_name = $${values.length}`);
    }
    if (patch.avatarUrl !== undefined) {
      values.push(patch.avatarUrl);
      sets.push(`avatar_url = $${values.length}`);
    }
    if (sets.length === 0) return this.findUserById(userId);
    const row = await first<{ id: string; email: string; display_name: string | null; avatar_url: string | null }>(this.database,
      `UPDATE users SET ${sets.join(', ')} WHERE id = $1 RETURNING id, email, display_name, avatar_url`, values);
    return row === null ? null : { id: row.id, email: row.email, display_name: row.display_name, avatar_url: row.avatar_url };
  }

  async hasAdminRole(userId: string): Promise<boolean> {
    const row = await first<{ is_admin: boolean }>(this.database,
      `SELECT EXISTS (
         SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1 AND r.name IN ('admin', 'super_admin')
       ) AS is_admin`, [userId]);
    return row?.is_admin === true;
  }

  async hasPermission(userId: string, permissionKey: string): Promise<boolean> {
    const row = await first<{ has_permission: boolean }>(this.database,
      `SELECT EXISTS (
         SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1 AND (r.name = 'super_admin' OR EXISTS (
           SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
           WHERE rp.role_id = ur.role_id AND p.key = $2
         ))
       ) AS has_permission`, [userId, permissionKey]);
    return row?.has_permission === true;
  }

  async getUserPermissions(userId: string): Promise<readonly string[]> {
    const result = await this.database.query<{ key: string }>(
      `SELECT p.key FROM permissions p
       WHERE EXISTS (
         SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1 AND r.name = 'super_admin'
       ) OR EXISTS (
         SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id
         WHERE ur.user_id = $1 AND rp.permission_id = p.id
       )
       ORDER BY p.key`,
      [userId],
    );
    return result.rows.map((row) => row.key);
  }

  async listPermissions(): Promise<readonly AdminPermission[]> {
    const result = await this.database.query<{ key: string; module: string; description: string | null }>(
      'SELECT key, module, description FROM permissions ORDER BY module, key');
    return result.rows.map((row) => ({ key: row.key, module: row.module, description: row.description }));
  }

  async listRoles(): Promise<readonly AdminRole[]> {
    const result = await this.database.query<AdminRoleRow>(
      `SELECT r.id, r.name, r.description, r.created_at,
              (r.name IN ('admin', 'user', 'super_admin')) AS is_system,
              CASE WHEN r.name = 'super_admin'
                THEN (SELECT COALESCE(string_agg(key, ',' ORDER BY key), '') FROM permissions)
                ELSE COALESCE((SELECT string_agg(p.key, ',' ORDER BY p.key)
                               FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                               WHERE rp.role_id = r.id), '')
              END AS permission_keys,
              (SELECT COUNT(*)::bigint FROM user_roles ur WHERE ur.role_id = r.id) AS user_count
       FROM roles r
       ORDER BY CASE r.name WHEN 'super_admin' THEN 0 WHEN 'admin' THEN 1 WHEN 'user' THEN 2 ELSE 3 END,
                r.created_at ASC, r.name ASC`,
    );
    return result.rows.map(mapAdminRole);
  }

  async getRole(roleId: string): Promise<AdminRole | null> {
    const row = await first<AdminRoleRow>(this.database,
      `SELECT r.id, r.name, r.description, r.created_at,
              (r.name IN ('admin', 'user', 'super_admin')) AS is_system,
              CASE WHEN r.name = 'super_admin'
                THEN (SELECT COALESCE(string_agg(key, ',' ORDER BY key), '') FROM permissions)
                ELSE COALESCE((SELECT string_agg(p.key, ',' ORDER BY p.key)
                               FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                               WHERE rp.role_id = r.id), '')
              END AS permission_keys,
              (SELECT COUNT(*)::bigint FROM user_roles ur WHERE ur.role_id = r.id) AS user_count
       FROM roles r WHERE r.id = $1`, [roleId]);
    return row === null ? null : mapAdminRole(row);
  }

  async listRoleUsers(roleId: string, cursor: string | null, limit: number): Promise<AdminPage<AdminUserSummary> | null> {
    if (cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM users WHERE id = $1', [cursor]);
      if (cursorRow === null) return null;
    }
    const role = await first<{ id: string }>(this.database,
      'SELECT id FROM roles WHERE id = $1', [roleId]);
    if (role === null) return null;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM users u
       JOIN user_roles ur ON ur.user_id = u.id WHERE ur.role_id = $1`, [roleId]);
    if (count === null) throw new Error('Role user count query returned no row.');
    const result = await this.database.query<AdminUserRow>(
      `${ADMIN_USER_SUMMARY_SELECT}
       JOIN user_roles ur ON ur.user_id = u.id
       WHERE ur.role_id = $1
         AND ($2::uuid IS NULL OR (u.created_at, u.id) < (
           SELECT cursor_user.created_at, cursor_user.id FROM users cursor_user WHERE cursor_user.id = $2::uuid
         ))
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT $3`,
      [roleId, cursor, limit + 1],
    );
    const hasMore = result.rows.length > limit;
    const items = result.rows.slice(0, limit).map(mapAdminUser);
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async listAdminUsers(query: AdminUserListQuery): Promise<AdminPage<AdminUserSummary> | null> {
    if (query.cursor !== null) {
      const cursor = await first<{ id: string }>(this.database,
        'SELECT id FROM users WHERE id = $1', [query.cursor]);
      if (cursor === null) return null;
    }

    const filterSql = `
      WHERE ($1::text IS NULL OR position(lower($1) in lower(u.email)) > 0)
        AND ($2::text = 'all' OR ($2 = 'active' AND u.disabled_at IS NULL)
             OR ($2 = 'disabled' AND u.disabled_at IS NOT NULL))
        AND ($3::text = 'all' OR ($3 = 'verified' AND u.email_verified_at IS NOT NULL)
             OR ($3 = 'unverified' AND u.email_verified_at IS NULL))
        AND ($4::text = 'all'
             OR ($4 = 'admin' AND EXISTS (
               SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id AND r.name IN ('admin', 'super_admin')
             ))
             OR ($4 = 'super_admin' AND EXISTS (
               SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id AND r.name = 'super_admin'
             ))
             OR ($4 = 'user' AND NOT EXISTS (
               SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
               WHERE ur.user_id = u.id AND r.name IN ('admin', 'super_admin')
             )))`;
    const filterValues = [query.search, query.status, query.verified, query.role] as const;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM users u ${filterSql}`, filterValues);
    if (count === null) throw new Error('Admin user count query returned no row.');

    const result = await this.database.query<AdminUserRow>(
      `${ADMIN_USER_SUMMARY_SELECT}
       ${filterSql}
         AND ($5::uuid IS NULL OR (u.created_at, u.id) < (
           SELECT cursor_user.created_at, cursor_user.id FROM users cursor_user WHERE cursor_user.id = $5::uuid
         ))
       ORDER BY u.created_at DESC, u.id DESC
       LIMIT $6`,
      [...filterValues, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items = result.rows.slice(0, query.limit).map(mapAdminUser);
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async getAdminUser(userId: string): Promise<AdminUserDetailBase | null> {
    const user = await this.findAdminUserSummary(userId);
    if (user === null) return null;
    const result = await this.database.query<AdminDeviceRow>(
      `SELECT d.id, d.device_name, d.device_type, d.revoked_at, d.created_at,
              (SELECT MAX(ll.created_at) FROM login_logs ll
               WHERE ll.user_id = d.user_id AND ll.device_id = d.id AND ll.result = 'success') AS last_login_at
       FROM devices d WHERE d.user_id = $1 ORDER BY d.created_at ASC, d.id ASC`,
      [userId],
    );
    return { user, devices: result.rows.map(mapAdminDevice) };
  }

  async listAdminUserLoginHistory(
    userId: string,
    cursor: string | null,
    limit: number,
  ): Promise<AdminPage<AdminLoginHistoryEntry> | null> {
    if (cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM login_logs WHERE id = $1 AND user_id = $2', [cursor, userId]);
      if (cursorRow === null) return null;
    }
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      'SELECT COUNT(*)::bigint AS total_count FROM login_logs WHERE user_id = $1', [userId]);
    if (count === null) throw new Error('Admin login history count query returned no row.');
    const result = await this.database.query<AdminLoginHistoryRow>(
      `SELECT ll.id, ll.device_id, ll.device_name, ll.ip_address, ll.user_agent,
              ll.result, ll.failure_code, ll.created_at
       FROM login_logs ll
       WHERE ll.user_id = $1
         AND ($2::uuid IS NULL OR (ll.created_at, ll.id) < (
           SELECT cursor_log.created_at, cursor_log.id FROM login_logs cursor_log
           WHERE cursor_log.id = $2::uuid AND cursor_log.user_id = $1
         ))
       ORDER BY ll.created_at DESC, ll.id DESC
       LIMIT $3`,
      [userId, cursor, limit + 1],
    );
    const hasMore = result.rows.length > limit;
    const items: AdminLoginHistoryEntry[] = result.rows.slice(0, limit).map((row) => {
      const createdAt = adminTimestamp(row.created_at);
      if (createdAt === null) throw new Error('A login history entry must have created_at.');
      return {
        id: row.id,
        device_id: row.device_id,
        device_name: row.device_name,
        ip_address: row.ip_address,
        user_agent: row.user_agent,
        result: row.result,
        failure_code: row.failure_code,
        created_at: createdAt,
      };
    });
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async findAdminDeviceOwner(deviceId: string): Promise<string | null> {
    const row = await first<{ user_id: string }>(this.database,
      'SELECT user_id FROM devices WHERE id = $1', [deviceId]);
    return row?.user_id ?? null;
  }

  async listAdminSettings(): Promise<Readonly<Record<string, string>>> {
    const result = await this.database.query<{ key: string; value: string }>(
      'SELECT key, value FROM server_settings ORDER BY key',
    );
    return Object.fromEntries(result.rows.map((row) => [row.key, row.value]));
  }

  async listAdminAuditLogs(query: AdminAuditQuery): Promise<AdminPage<AdminAuditEntry> | null> {
    if (query.cursor !== null) {
      const cursor = await first<{ id: string }>(this.database,
        'SELECT id FROM audit_logs WHERE id = $1', [query.cursor]);
      if (cursor === null) return null;
    }
    const filterSql = `
      WHERE ($1::uuid IS NULL OR actor_user_id = $1::uuid)
        AND ($2::uuid IS NULL OR target_user_id = $2::uuid)
        AND ($3::text IS NULL OR action = $3)
        AND ($4::timestamptz IS NULL OR created_at >= $4::timestamptz)
        AND ($5::timestamptz IS NULL OR created_at <= $5::timestamptz)`;
    const filters = [query.actorUserId, query.targetUserId, query.action, query.from, query.to] as const;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM audit_logs ${filterSql}`, filters);
    if (count === null) throw new Error('Admin audit count query returned no row.');
    const result = await this.database.query<AdminAuditRow>(
      `SELECT id, actor_user_id, target_user_id, action, target_type, metadata, ip_address, created_at
       FROM audit_logs
       ${filterSql}
         AND ($6::uuid IS NULL OR (created_at, id) < (
           SELECT cursor_log.created_at, cursor_log.id FROM audit_logs cursor_log WHERE cursor_log.id = $6::uuid
         ))
       ORDER BY created_at DESC, id DESC
       LIMIT $7`,
      [...filters, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items: AdminAuditEntry[] = result.rows.slice(0, query.limit).map((row) => {
      const createdAt = adminTimestamp(row.created_at);
      if (createdAt === null) throw new Error('An audit log entry must have created_at.');
      return {
        id: row.id,
        actor_user_id: row.actor_user_id,
        target_user_id: row.target_user_id,
        action: row.action,
        target_type: row.target_type,
        metadata: sanitizedAuditMetadata(row.action, row.metadata),
        ip_address: row.ip_address,
        created_at: createdAt,
      };
    });
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async getAdminOverview(now: Date): Promise<AdminOverview> {
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const row = await first<{
      total_users: string | number | bigint;
      today_new_users: string | number | bigint;
      today_active_users: string | number | bigint;
    }>(this.database,
      `SELECT
         (SELECT COUNT(*)::bigint FROM users) AS total_users,
         (SELECT COUNT(*)::bigint FROM users WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz) AS today_new_users,
         (SELECT COUNT(DISTINCT user_id)::bigint FROM login_logs
          WHERE result = 'success' AND user_id IS NOT NULL
            AND created_at >= $1::timestamptz AND created_at < $2::timestamptz) AS today_active_users`,
      [dayStart, dayEnd]);
    if (row === null) throw new Error('Admin overview query returned no row.');
    // Cleanup runs are recorded in server_settings by the maintenance
    // endpoint (System Design §7.4, §8); until the first run, both stay null.
    const cleanupRows = await this.database.query<{ key: string; value: string }>(
      `SELECT key, value FROM server_settings
       WHERE key IN ('tombstone_last_cleanup_at', 'tombstone_last_cleanup_status')`,
    );
    const cleanupByKey = new Map(cleanupRows.rows.map((entry) => [entry.key, entry.value]));
    const lastCleanupAt = cleanupByKey.get('tombstone_last_cleanup_at') ?? null;
    const lastCleanupStatusRaw = cleanupByKey.get('tombstone_last_cleanup_status') ?? null;
    const lastCleanupStatus =
      lastCleanupStatusRaw === 'success' || lastCleanupStatusRaw === 'failed'
        ? lastCleanupStatusRaw
        : null;
    return {
      total_users: adminInteger(row.total_users),
      today_new_users: adminInteger(row.today_new_users),
      today_active_users: adminInteger(row.today_active_users),
      tombstone_cleanup: { last_cleanup_at: lastCleanupAt, last_cleanup_status: lastCleanupStatus },
    };
  }

  async getAdminOverviewTrend(now: Date, days: number): Promise<AdminOverviewTrend> {
    const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const rangeStart = new Date(todayStart.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    const rangeEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
    const newUsers = await this.database.query<{ day: string; count: string | number | bigint }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS count
       FROM users
       WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
       GROUP BY DATE_TRUNC('day', created_at AT TIME ZONE 'UTC')`,
      [rangeStart, rangeEnd],
    );
    const activeUsers = await this.database.query<{ day: string; count: string | number | bigint }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, COUNT(DISTINCT user_id)::bigint AS count
       FROM login_logs
       WHERE result = 'success' AND user_id IS NOT NULL
         AND created_at >= $1::timestamptz AND created_at < $2::timestamptz
       GROUP BY DATE_TRUNC('day', created_at AT TIME ZONE 'UTC')`,
      [rangeStart, rangeEnd],
    );
    const newByDay = new Map(newUsers.rows.map((row) => [row.day, adminInteger(row.count)]));
    const activeByDay = new Map(activeUsers.rows.map((row) => [row.day, adminInteger(row.count)]));
    const result: AdminOverviewTrendDay[] = [];
    for (let offset = 0; offset < days; offset += 1) {
      const date = new Date(rangeStart.getTime() + offset * 24 * 60 * 60 * 1000);
      const day = date.toISOString().slice(0, 10);
      result.push({ date: day, new_users: newByDay.get(day) ?? 0, active_users: activeByDay.get(day) ?? 0 });
    }
    return { days: result };
  }

  async getSecurityOverview(now: Date): Promise<AdminSecurityOverview> {
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const row = await first<{
      reuse_alerts_total: string | number | bigint;
      reuse_alerts_today: string | number | bigint;
      failed_logins_today: string | number | bigint;
      active_devices: string | number | bigint;
    }>(this.database,
      `SELECT
         (SELECT COUNT(*)::bigint FROM refresh_tokens WHERE reuse_alerted_at IS NOT NULL) AS reuse_alerts_total,
         (SELECT COUNT(*)::bigint FROM refresh_tokens
          WHERE reuse_alerted_at >= $1::timestamptz AND reuse_alerted_at < $2::timestamptz) AS reuse_alerts_today,
         (SELECT COUNT(*)::bigint FROM login_logs
          WHERE result = 'failed' AND created_at >= $1::timestamptz AND created_at < $2::timestamptz) AS failed_logins_today,
         (SELECT COUNT(*)::bigint FROM devices WHERE revoked_at IS NULL) AS active_devices`,
      [dayStart, dayEnd]);
    if (row === null) throw new Error('Admin security overview query returned no row.');
    return {
      reuse_alerts_total: adminInteger(row.reuse_alerts_total),
      reuse_alerts_today: adminInteger(row.reuse_alerts_today),
      failed_logins_today: adminInteger(row.failed_logins_today),
      active_devices: adminInteger(row.active_devices),
    };
  }

  async getSecurityTrend(now: Date, days: number): Promise<AdminSecurityTrend> {
    const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const rangeStart = new Date(todayStart.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    const rangeEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
    const failed = await this.database.query<{ day: string; count: string | number | bigint }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS count
       FROM login_logs
       WHERE result = 'failed'
         AND created_at >= $1::timestamptz AND created_at < $2::timestamptz
       GROUP BY DATE_TRUNC('day', created_at AT TIME ZONE 'UTC')`,
      [rangeStart, rangeEnd],
    );
    const reuse = await this.database.query<{ day: string; count: string | number | bigint }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', reuse_alerted_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS count
       FROM refresh_tokens
       WHERE reuse_alerted_at IS NOT NULL
         AND reuse_alerted_at >= $1::timestamptz AND reuse_alerted_at < $2::timestamptz
       GROUP BY DATE_TRUNC('day', reuse_alerted_at AT TIME ZONE 'UTC')`,
      [rangeStart, rangeEnd],
    );
    const failedByDay = new Map(failed.rows.map((row) => [row.day, adminInteger(row.count)]));
    const reuseByDay = new Map(reuse.rows.map((row) => [row.day, adminInteger(row.count)]));
    const result: AdminSecurityTrendDay[] = [];
    for (let offset = 0; offset < days; offset += 1) {
      const date = new Date(rangeStart.getTime() + offset * 24 * 60 * 60 * 1000);
      const day = date.toISOString().slice(0, 10);
      result.push({ date: day, failed_logins: failedByDay.get(day) ?? 0, reuse_alerts: reuseByDay.get(day) ?? 0 });
    }
    return { days: result };
  }

  async listReuseAlerts(query: AdminSecurityAlertQuery): Promise<AdminPage<AdminSecurityAlert> | null> {
    if (query.cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM refresh_tokens WHERE id = $1 AND reuse_alerted_at IS NOT NULL', [query.cursor]);
      if (cursorRow === null) return null;
    }
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      'SELECT COUNT(*)::bigint AS total_count FROM refresh_tokens WHERE reuse_alerted_at IS NOT NULL');
    if (count === null) throw new Error('Admin reuse alert count query returned no row.');
    const result = await this.database.query<AdminReuseAlertRow>(
      `SELECT rt.id, rt.user_id, u.email AS user_email, u.display_name AS user_display_name,
              rt.device_id, d.device_name, rt.reuse_alerted_at
       FROM refresh_tokens rt
       JOIN users u ON u.id = rt.user_id
       LEFT JOIN devices d ON d.id = rt.device_id
       WHERE rt.reuse_alerted_at IS NOT NULL
         AND ($1::uuid IS NULL OR (rt.reuse_alerted_at, rt.id) < (
           SELECT c.reuse_alerted_at, c.id FROM refresh_tokens c WHERE c.id = $1::uuid
         ))
       ORDER BY rt.reuse_alerted_at DESC, rt.id DESC
       LIMIT $2`,
      [query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items: AdminSecurityAlert[] = result.rows.slice(0, query.limit).map((row) => {
      const reuseAlertedAt = adminTimestamp(row.reuse_alerted_at);
      if (reuseAlertedAt === null) throw new Error('A reuse alert must have reuse_alerted_at.');
      return {
        id: row.id,
        type: 'refresh_reuse',
        user_id: row.user_id,
        user_email: row.user_email,
        user_display_name: row.user_display_name,
        device_id: row.device_id,
        device_name: row.device_name,
        reuse_alerted_at: reuseAlertedAt,
      };
    });
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async listSecurityLogins(query: AdminSecurityLoginQuery): Promise<AdminPage<AdminSecurityLoginRow> | null> {
    if (query.cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM login_logs WHERE id = $1', [query.cursor]);
      if (cursorRow === null) return null;
    }
    const resultFilter = query.result === 'all' ? null : query.result;
    const searchFilter = query.search === null || query.search.trim() === '' ? null : `%${query.search.trim()}%`;
    const filterSql = `
      WHERE ($1::text IS NULL OR ll.result = $1)
        AND ($2::text IS NULL OR u.email ILIKE $2 OR ll.ip_address ILIKE $2)
        AND ($3::timestamptz IS NULL OR ll.created_at >= $3::timestamptz)
        AND ($4::timestamptz IS NULL OR ll.created_at <= $4::timestamptz)`;
    const filters = [resultFilter, searchFilter, query.from, query.to] as const;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM login_logs ll LEFT JOIN users u ON u.id = ll.user_id ${filterSql}`, filters);
    if (count === null) throw new Error('Admin security login count query returned no row.');
    const result = await this.database.query<AdminSecurityLoginDbRow>(
      `SELECT ll.id, ll.user_id, u.email AS user_email, ll.device_name, ll.ip_address, ll.user_agent,
              ll.result, ll.failure_code, ll.created_at
       FROM login_logs ll
       LEFT JOIN users u ON u.id = ll.user_id
       ${filterSql}
         AND ($5::uuid IS NULL OR (ll.created_at, ll.id) < (
           SELECT c.created_at, c.id FROM login_logs c WHERE c.id = $5::uuid
         ))
       ORDER BY ll.created_at DESC, ll.id DESC
       LIMIT $6`,
      [...filters, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items: AdminSecurityLoginRow[] = result.rows.slice(0, query.limit).map((row) => {
      const createdAt = adminTimestamp(row.created_at);
      if (createdAt === null) throw new Error('A security login entry must have created_at.');
      return {
        id: row.id,
        user_id: row.user_id,
        user_email: row.user_email,
        device_name: row.device_name,
        ip_address: row.ip_address,
        user_agent: row.user_agent,
        result: row.result,
        failure_code: row.failure_code,
        created_at: createdAt,
      };
    });
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async listSecurityDevices(query: AdminSecurityDeviceQuery): Promise<AdminPage<AdminSecurityDeviceRow> | null> {
    if (query.cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM devices WHERE id = $1', [query.cursor]);
      if (cursorRow === null) return null;
    }
    const searchFilter = query.search === null || query.search.trim() === '' ? null : `%${query.search.trim()}%`;
    const filterSql = `
      WHERE d.revoked_at IS NULL
        AND ($1::text IS NULL OR u.email ILIKE $1 OR d.device_name ILIKE $1)`;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM devices d JOIN users u ON u.id = d.user_id ${filterSql}`, [searchFilter]);
    if (count === null) throw new Error('Admin security device count query returned no row.');
    const result = await this.database.query<AdminSecurityDeviceDbRow>(
      `SELECT d.id, d.user_id, u.email AS user_email, d.device_name, d.device_type,
              to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              GREATEST(login.last_successful_login_at, vault.last_vault_write_at) AS last_active_at
       FROM devices d
       JOIN users u ON u.id = d.user_id
       LEFT JOIN LATERAL (
         SELECT MAX(ll.created_at) AS last_successful_login_at
         FROM login_logs ll
         WHERE ll.user_id = d.user_id AND ll.device_id = d.id AND ll.result = 'success'
       ) login ON TRUE
       LEFT JOIN LATERAL (
         SELECT MAX(GREATEST(v.updated_at, v.deleted_at)) AS last_vault_write_at
         FROM vault_items v
         WHERE v.user_id = d.user_id AND (v.device_id = d.id OR v.deleted_by_device_id = d.id::text)
       ) vault ON TRUE
       ${filterSql}
         AND ($2::uuid IS NULL OR (d.created_at, d.id) < (
           SELECT c.created_at, c.id FROM devices c WHERE c.id = $2::uuid
         ))
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT $3`,
      [searchFilter, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items: AdminSecurityDeviceRow[] = result.rows.slice(0, query.limit).map((row) => {
      const deviceType = row.device_type;
      if (deviceType !== 'app' && deviceType !== 'extension' && deviceType !== 'web') {
        throw new Error('A security device has an unknown device_type.');
      }
      return {
        id: row.id,
        user_id: row.user_id,
        user_email: row.user_email,
        device_name: row.device_name,
        device_type: deviceType,
        created_at: row.created_at,
        last_active_at: adminTimestamp(row.last_active_at),
      };
    });
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  /**
   * System health snapshot (SD §5.2). Probes are light: one SELECT 1 with
   * latency, plus best-effort detail queries (table count, DB size) that
   * degrade the database component instead of failing the whole snapshot.
   * The API component is ok whenever this handler runs at all.
   */
  async getAdminHealth(now: Date): Promise<AdminHealth> {
    const dbStart = Date.now();
    let dbLatencyMs: number | null = null;
    let dbDown = false;
    try {
      await this.database.query('SELECT 1');
      dbLatencyMs = Date.now() - dbStart;
    } catch {
      dbDown = true;
    }
    let tableCount: number | null = null;
    let dbSizeBytes: number | null = null;
    if (!dbDown) {
      try {
        const tables = await first<{ count: string | number | bigint }>(this.database,
          `SELECT COUNT(*)::bigint AS count FROM information_schema.tables WHERE table_schema = 'public'`);
        tableCount = tables === null ? null : adminInteger(tables.count);
      } catch { /* detail only; the probe already passed */ }
      try {
        const size = await first<{ size: string | number | bigint }>(this.database,
          'SELECT pg_database_size(current_database())::bigint AS size');
        dbSizeBytes = size === null ? null : adminInteger(size.size);
      } catch { /* detail only; the probe already passed */ }
    }
    const settings = await this.listAdminSettings();
    const smtpPass = settings['smtp_pass'];
    const smtpConfigured = typeof smtpPass === 'string' && smtpPass.trim() !== '';
    const connections = this.options.connectionCount?.() ?? 1;
    const formatBytes = (bytes: number): string => {
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    };
    const dbDetail = dbDown
      ? 'SELECT 1 失败'
      : [
          tableCount === null ? null : `${tableCount} 张表`,
          `${connections} 个连接`,
          dbSizeBytes === null ? null : formatBytes(dbSizeBytes),
          dbLatencyMs === null ? null : `${dbLatencyMs} ms`,
        ].filter((part): part is string => part !== null).join(' · ') || null;
    const components: AdminHealth['components'] = [
      { name: 'api', status: 'ok', latency_ms: null, detail: '服务正常响应' },
      {
        name: 'database',
        status: dbDown ? 'down' : tableCount === null || dbSizeBytes === null ? 'degraded' : 'ok',
        latency_ms: dbLatencyMs,
        detail: dbDetail,
      },
      {
        name: 'email',
        status: smtpConfigured ? 'ok' : 'degraded',
        latency_ms: null,
        detail: smtpConfigured ? 'SMTP 已配置' : 'SMTP 密码未配置',
      },
      {
        name: 'storage',
        status: dbSizeBytes === null ? 'degraded' : 'ok',
        latency_ms: null,
        detail: dbSizeBytes === null ? '无法读取数据库大小' : `数据库 ${formatBytes(dbSizeBytes)}`,
      },
    ];
    const worst = components.some((c) => c.status === 'down') ? 'down'
      : components.some((c) => c.status === 'degraded') ? 'degraded' : 'ok';
    return { status: worst, checked_at: now.toISOString(), components };
  }

  /** The job registry lives in code; only runs are stored (job_runs). */
  async listJobs(): Promise<readonly AdminJob[]> {
    const lastRun = await first<AdminJobRunRow>(this.database,
      `SELECT id, job_name, status,
              to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at,
              to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS finished_at,
              rows_affected, error, triggered_by
       FROM job_runs WHERE job_name = $1 ORDER BY started_at DESC, id DESC LIMIT 1`,
      ['tombstone_cleanup']);
    return [{
      name: 'tombstone_cleanup',
      description: '墓碑清理与过期授权码删除',
      schedule: '每天 03:00 UTC',
      last_run: lastRun === null ? null : mapJobRun(lastRun),
    }];
  }

  async listJobRuns(jobName: string, query: AdminJobRunQuery): Promise<AdminPage<AdminJobRun> | null> {
    if (query.cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM job_runs WHERE id = $1', [query.cursor]);
      if (cursorRow === null) return null;
    }
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      'SELECT COUNT(*)::bigint AS total_count FROM job_runs WHERE job_name = $1', [jobName]);
    if (count === null) throw new Error('Admin job run count query returned no row.');
    const result = await this.database.query<AdminJobRunRow>(
      `SELECT id, job_name, status,
              to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at,
              to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS finished_at,
              rows_affected, error, triggered_by
       FROM job_runs
       WHERE job_name = $1
         AND ($2::uuid IS NULL OR (started_at, id) < (
           SELECT r.started_at, r.id FROM job_runs r WHERE r.id = $2::uuid
         ))
       ORDER BY started_at DESC, id DESC
       LIMIT $3`,
      [jobName, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items = result.rows.slice(0, query.limit).map((row) => mapJobRun(row));
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async insertJobRun(run: {
    readonly job_name: string;
    readonly status: 'success' | 'failed';
    readonly started_at: Date;
    readonly finished_at: Date;
    readonly rows_affected: number | null;
    readonly error: string | null;
    readonly triggered_by: 'cron' | 'manual';
  }): Promise<void> {
    await this.database.query(
      `INSERT INTO job_runs (job_name, status, started_at, finished_at, rows_affected, error, triggered_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [run.job_name, run.status, run.started_at, run.finished_at, run.rows_affected, run.error, run.triggered_by],
    );
  }

  async checkErrorReportRateLimit(ipAddress: string, now: Date): Promise<{ limited: boolean; retryAfterSeconds: number }> {
    const window = rateLimitWindow('error_report_ip', rateLimitKey(ipAddress), now, ERROR_REPORT_RATE_WINDOW_MS);
    const count = await this.transaction(async (transaction) => transaction.incrementRateLimit(window));
    return { limited: count > ERROR_REPORT_IP_LIMIT, retryAfterSeconds: retryAfterSeconds(window, now) };
  }

  async reportError(input: AdminErrorReportInput, now: Date): Promise<AdminErrorReportResult> {
    const row = await first<{ id: string; count: string | number | bigint }>(this.database,
      `INSERT INTO error_logs (fingerprint, level, message, stack, endpoint, user_id, metadata,
         count, first_seen_at, last_seen_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 1, $8, $8, 'open')
       ON CONFLICT (fingerprint) DO UPDATE
         SET count = error_logs.count + 1, last_seen_at = EXCLUDED.last_seen_at
       RETURNING id, count`,
      [input.fingerprint, input.level, input.message, input.stack, input.endpoint, input.user_id,
        input.metadata === null ? null : JSON.stringify(input.metadata), now]);
    if (row === null) throw new Error('Admin error report upsert returned no row.');
    return { id: row.id, fingerprint: input.fingerprint, count: adminInteger(row.count) };
  }

  async listErrorLogs(query: AdminErrorLogQuery): Promise<AdminPage<AdminErrorLog> | null> {
    if (query.cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM error_logs WHERE id = $1', [query.cursor]);
      if (cursorRow === null) return null;
    }
    const statusFilter = query.status === 'all' ? null : query.status;
    const levelFilter = query.level === 'all' ? null : query.level;
    const searchFilter = query.search === null || query.search.trim() === '' ? null : `%${query.search.trim()}%`;
    const filterSql = `
      WHERE ($1::text IS NULL OR status = $1)
        AND ($2::text IS NULL OR level = $2)
        AND ($3::text IS NULL OR message ILIKE $3)`;
    const filters = [statusFilter, levelFilter, searchFilter] as const;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM error_logs ${filterSql}`, filters);
    if (count === null) throw new Error('Admin error log count query returned no row.');
    const result = await this.database.query<AdminErrorLogRow>(
      `${ADMIN_ERROR_LOG_SELECT} ${filterSql}
         AND ($4::uuid IS NULL OR (last_seen_at, id) < (
           SELECT e.last_seen_at, e.id FROM error_logs e WHERE e.id = $4::uuid
         ))
       ORDER BY last_seen_at DESC, id DESC
       LIMIT $5`,
      [...filters, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items = result.rows.slice(0, query.limit).map((row) => mapErrorLog(row));
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async getErrorLog(id: string): Promise<AdminErrorLogDetail | null> {
    const row = await first<AdminErrorLogRow>(this.database,
      `${ADMIN_ERROR_LOG_SELECT} WHERE id = $1`, [id]);
    return row === null ? null : mapErrorLogDetail(row);
  }

  async resolveErrorLog(id: string, adminId: string, now: Date): Promise<AdminErrorLogDetail | null> {
    const row = await first<AdminErrorLogRow>(this.database,
      `UPDATE error_logs SET status = 'resolved', resolved_by = $2, resolved_at = $3
       WHERE id = $1
       RETURNING id, fingerprint, level, message, stack, endpoint, user_id, metadata,
         count, first_seen_at, last_seen_at, status, resolved_by, resolved_at`,
      [id, adminId, now]);
    return row === null ? null : mapErrorLogDetail(row);
  }

  async reopenErrorLog(id: string): Promise<AdminErrorLogDetail | null> {
    const row = await first<AdminErrorLogRow>(this.database,
      `UPDATE error_logs SET status = 'open', resolved_by = NULL, resolved_at = NULL
       WHERE id = $1
       RETURNING id, fingerprint, level, message, stack, endpoint, user_id, metadata,
         count, first_seen_at, last_seen_at, status, resolved_by, resolved_at`,
      [id]);
    return row === null ? null : mapErrorLogDetail(row);
  }

  async deleteOldErrorLogs(before: Date): Promise<number> {
    const result = await this.database.query<{ count: string | number | bigint }>(
      `DELETE FROM error_logs WHERE last_seen_at < $1 RETURNING 1`,
      [before]);
    return result.rows.length;
  }

  async listAnnouncements(query: AdminAnnouncementQuery): Promise<AdminPage<AdminAnnouncement> | null> {
    if (query.cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM announcements WHERE id = $1', [query.cursor]);
      if (cursorRow === null) return null;
    }
    const statusFilter = query.status === 'all' ? null : query.status;
    const filterSql = 'WHERE ($1::text IS NULL OR a.status = $1)';
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM announcements a ${filterSql}`, [statusFilter]);
    if (count === null) throw new Error('Admin announcement count query returned no row.');
    const result = await this.database.query<AdminAnnouncementRow>(
      `${ADMIN_ANNOUNCEMENT_SELECT} ${filterSql}
         AND ($2::uuid IS NULL OR (a.created_at, a.id) < (
           SELECT a2.created_at, a2.id FROM announcements a2 WHERE a2.id = $2::uuid
         ))
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $3`,
      [statusFilter, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items = result.rows.slice(0, query.limit).map((row) => mapAnnouncement(row));
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async getAnnouncement(id: string): Promise<AdminAnnouncementDetail | null> {
    const row = await first<AdminAnnouncementRow>(this.database,
      `${ADMIN_ANNOUNCEMENT_SELECT} WHERE a.id = $1`, [id]);
    if (row === null) return null;
    const reads = await this.database.query<AdminAnnouncementReadRow>(
      `SELECT r.user_id, u.email, r.read_at FROM announcement_reads r
       LEFT JOIN users u ON u.id = r.user_id
       WHERE r.announcement_id = $1
       ORDER BY r.read_at DESC LIMIT 100`,
      [id]);
    return {
      ...mapAnnouncement(row),
      reads: reads.rows.map((read) => {
        const readAt = adminTimestamp(read.read_at);
        if (readAt === null) throw new Error('An announcement read must have read_at.');
        return { user_id: read.user_id, email: read.email, read_at: readAt };
      }),
    };
  }

  async createAnnouncement(input: AdminAnnouncementCreateInput, adminId: string, now: Date): Promise<AdminAnnouncement> {
    const row = await first<AdminAnnouncementRow>(this.database,
      `INSERT INTO announcements (title, body, level, status, expires_at, created_by, created_at, updated_at)
       VALUES ($1, $2, $3, 'draft', $4, $5, $6, $6)
       RETURNING id, title, body, level, status, published_at, expires_at, created_by, created_at, updated_at,
         0::bigint AS read_count`,
      [input.title, input.body, input.level, input.expires_at, adminId, now]);
    if (row === null) throw new Error('Announcement insert returned no row.');
    return mapAnnouncement(row);
  }

  async updateAnnouncement(id: string, input: AdminAnnouncementUpdateInput, now: Date): Promise<AdminAnnouncementTransitionResult> {
    const sets: string[] = ['updated_at = $2'];
    const values: unknown[] = [id, now];
    let nextParam = 3;
    if (input.title !== undefined) { sets.push(`title = $${nextParam}`); values.push(input.title); nextParam += 1; }
    if (input.body !== undefined) { sets.push(`body = $${nextParam}`); values.push(input.body); nextParam += 1; }
    if (input.level !== undefined) { sets.push(`level = $${nextParam}`); values.push(input.level); nextParam += 1; }
    if (input.expires_at !== undefined) { sets.push(`expires_at = $${nextParam}`); values.push(input.expires_at); nextParam += 1; }
    const row = await first<AdminAnnouncementRow & { status: AdminAnnouncementStatus }>(this.database,
      `UPDATE announcements SET ${sets.join(', ')}
       WHERE id = $1 AND status <> 'archived'
       RETURNING id, title, body, level, status, published_at, expires_at, created_by, created_at, updated_at,
         (SELECT COUNT(*)::bigint FROM announcement_reads r WHERE r.announcement_id = announcements.id) AS read_count`,
      values);
    if (row !== null) return { outcome: 'success', announcement: mapAnnouncement(row) };
    const existing = await first<{ status: AdminAnnouncementStatus }>(this.database,
      'SELECT status FROM announcements WHERE id = $1', [id]);
    if (existing === null) return { outcome: 'not_found' };
    return { outcome: 'archived' };
  }

  async publishAnnouncement(id: string, now: Date): Promise<AdminAnnouncementTransitionResult> {
    const row = await first<AdminAnnouncementRow>(this.database,
      `UPDATE announcements SET status = 'published', published_at = $2, updated_at = $2
       WHERE id = $1 AND status <> 'archived'
       RETURNING id, title, body, level, status, published_at, expires_at, created_by, created_at, updated_at,
         (SELECT COUNT(*)::bigint FROM announcement_reads r WHERE r.announcement_id = announcements.id) AS read_count`,
      [id, now]);
    if (row !== null) return { outcome: 'success', announcement: mapAnnouncement(row) };
    const existing = await first<{ status: AdminAnnouncementStatus }>(this.database,
      'SELECT status FROM announcements WHERE id = $1', [id]);
    if (existing === null) return { outcome: 'not_found' };
    return { outcome: 'archived' };
  }

  async unpublishAnnouncement(id: string): Promise<AdminAnnouncementTransitionResult> {
    const row = await first<AdminAnnouncementRow>(this.database,
      `UPDATE announcements SET status = 'draft', published_at = NULL, updated_at = now()
       WHERE id = $1 AND status <> 'archived'
       RETURNING id, title, body, level, status, published_at, expires_at, created_by, created_at, updated_at,
         (SELECT COUNT(*)::bigint FROM announcement_reads r WHERE r.announcement_id = announcements.id) AS read_count`,
      [id]);
    if (row !== null) return { outcome: 'success', announcement: mapAnnouncement(row) };
    const existing = await first<{ status: AdminAnnouncementStatus }>(this.database,
      'SELECT status FROM announcements WHERE id = $1', [id]);
    if (existing === null) return { outcome: 'not_found' };
    return { outcome: 'archived' };
  }

  async archiveAnnouncement(id: string): Promise<AdminAnnouncementTransitionResult> {
    const row = await first<AdminAnnouncementRow>(this.database,
      `UPDATE announcements SET status = 'archived', updated_at = now()
       WHERE id = $1
       RETURNING id, title, body, level, status, published_at, expires_at, created_by, created_at, updated_at,
         (SELECT COUNT(*)::bigint FROM announcement_reads r WHERE r.announcement_id = announcements.id) AS read_count`,
      [id]);
    if (row !== null) return { outcome: 'success', announcement: mapAnnouncement(row) };
    return { outcome: 'not_found' };
  }

  async listUnreadAnnouncements(userId: string, now: Date): Promise<readonly UserAnnouncement[]> {
    return this.listUserAnnouncements(userId, now, false);
  }

  async listReadAnnouncements(userId: string, now: Date): Promise<readonly UserAnnouncement[]> {
    return this.listUserAnnouncements(userId, now, true);
  }

  private async listUserAnnouncements(userId: string, now: Date, read: boolean): Promise<readonly UserAnnouncement[]> {
    const result = await this.database.query<AdminAnnouncementRow>(
      `SELECT a.id, a.title, a.body, a.level, a.status, a.published_at, a.expires_at,
         a.created_by, a.created_at, a.updated_at, 0::bigint AS read_count
       FROM announcements a
       WHERE a.status = 'published'
         AND a.published_at IS NOT NULL AND a.published_at <= $2
         AND (a.expires_at IS NULL OR a.expires_at > $2)
         AND ${read ? '' : 'NOT '}EXISTS (SELECT 1 FROM announcement_reads r WHERE r.announcement_id = a.id AND r.user_id = $1)
       ORDER BY a.published_at DESC, a.id DESC`,
      [userId, now]);
    return result.rows.map((row) => {
      const publishedAt = adminTimestamp(row.published_at);
      if (publishedAt === null) throw new Error('A published announcement must have published_at.');
      return {
        id: row.id,
        title: row.title,
        body: row.body,
        level: row.level,
        published_at: publishedAt,
        expires_at: adminTimestamp(row.expires_at),
      };
    });
  }

  async markAnnouncementRead(announcementId: string, userId: string, now: Date): Promise<{ announcement_id: string; read_at: string } | null> {
    const published = await first<{ id: string }>(this.database,
      `SELECT id FROM announcements
       WHERE id = $1 AND status = 'published'
         AND published_at IS NOT NULL AND published_at <= $2
         AND (expires_at IS NULL OR expires_at > $2)`,
      [announcementId, now]);
    if (published === null) return null;
    const row = await first<{ read_at: Date | string }>(this.database,
      `INSERT INTO announcement_reads (announcement_id, user_id, read_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (announcement_id, user_id) DO NOTHING
       RETURNING read_at`,
      [announcementId, userId, now]);
    if (row !== null) {
      const readAt = adminTimestamp(row.read_at);
      if (readAt === null) throw new Error('An announcement read must have read_at.');
      return { announcement_id: announcementId, read_at: readAt };
    }
    const existing = await first<{ read_at: Date | string }>(this.database,
      'SELECT read_at FROM announcement_reads WHERE announcement_id = $1 AND user_id = $2',
      [announcementId, userId]);
    if (existing === null) return null;
    const readAt = adminTimestamp(existing.read_at);
    if (readAt === null) throw new Error('An announcement read must have read_at.');
    return { announcement_id: announcementId, read_at: readAt };
  }

  private async findAdminUserSummary(userId: string): Promise<AdminUserSummary | null> {
    const row = await first<AdminUserRow>(this.database,
      `${ADMIN_USER_SUMMARY_SELECT} WHERE u.id = $1`, [userId]);
    return row === null ? null : mapAdminUser(row);
  }

  async getAccessOwnerStatus(userId: string, deviceId: string): Promise<AccessOwnerStatus | null> {
    const row = await first<OwnerStatusRow>(this.database,
      `SELECT u.email, u.disabled_at AS account_disabled_at, d.revoked_at AS device_revoked_at
       FROM users u
       JOIN devices d ON d.user_id = u.id
       WHERE u.id = $1 AND d.id = $2`, [userId, deviceId]);
    return row ? {
      accountDisabledAt: row.account_disabled_at,
      deviceRevokedAt: row.device_revoked_at,
    } : null;
  }

  async findOAuthAuthorizationByAccessTokenHash(
    tokenHash: string,
  ): Promise<OAuthAuthorizationAccess | null> {
    const row = await first<OAuthAuthorizationRow & { user_disabled_at: Date | string | null }>(
      this.database,
      `SELECT oa.id, oa.user_id, oa.client_id, oa.client_name, oa.redirect_uri, oa.scopes,
              oa.access_token_hash, oa.refresh_token_hash, oa.expires_at, oa.refresh_expires_at,
              oa.revoked_at, oa.created_at, u.disabled_at AS user_disabled_at
       FROM oauth_authorizations oa
       JOIN users u ON u.id = oa.user_id
       WHERE oa.access_token_hash = $1`, [tokenHash]);
    if (row === null) return null;
    return { ...mapOAuthAuthorization(row), userDisabledAt: oauthTimestamp(row.user_disabled_at) };
  }

  async listMcpConfirmations(
    userId: string,
    now: Date,
    limit: number,
  ): Promise<readonly McpConfirmationRecord[]> {
    const result = await this.database.query<McpConfirmationRow>(
      `SELECT mc.id, mc.user_id, mc.authorization_id, mc.item_id, oa.client_id, oa.client_name, oa.revoked_at AS authorization_revoked_at,
              mc.expires_at, mc.approved_at, mc.denied_at, mc.consumed_at, mc.created_at
       FROM mcp_confirmations mc
       JOIN oauth_authorizations oa ON oa.id = mc.authorization_id
       WHERE mc.user_id = $1
         AND mc.denied_at IS NULL AND mc.consumed_at IS NULL
         AND mc.expires_at > $2
         AND oa.revoked_at IS NULL
         AND EXISTS (
           SELECT 1 FROM vault_items vi
           WHERE vi.id = mc.item_id AND vi.user_id = mc.user_id AND vi.deleted_at IS NULL
         )
       ORDER BY mc.created_at DESC
       LIMIT $3`, [userId, now, limit]);
    return result.rows.map(mapMcpConfirmation);
  }

  async touchOAuthAuthorizationLastUsed(id: string, usedAt: Date): Promise<void> {
    await this.database.query(
      'UPDATE oauth_authorizations SET last_used_at = $2 WHERE id = $1', [id, usedAt]);
  }

  async transaction<T>(callback: (transaction: AuthTransaction) => Promise<T>): Promise<T> {
    return this.database.transaction((connection) => callback(new SqlAuthTransaction(connection)));
  }

  async revokeDevice(userId: string, deviceId: string, revokedAt: Date): Promise<boolean> {
    return this.database.transaction(async (connection) => {
      // Match login and refresh transaction ordering so no token is issued after revocation commits.
      const user = await first<{ id: string }>(connection,
        'SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      if (user === null) return false;

      const device = await first<{ id: string }>(connection,
        'SELECT id FROM devices WHERE id = $1 AND user_id = $2 FOR UPDATE', [deviceId, userId]);
      if (device === null) return false;

      await connection.query(
        `UPDATE devices SET revoked_at = $3
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
        [deviceId, userId, revokedAt],
      );
      await connection.query(
        `UPDATE refresh_tokens
         SET revoked_at = $3, revoked_reason = 'device_revoked'
         WHERE user_id = $1 AND device_id = $2 AND revoked_at IS NULL`,
        [userId, deviceId, revokedAt],
      );
      await connection.query(
        `UPDATE oauth_authorizations SET revoked_at = $2
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId, revokedAt],
      );
      return true;
    });
  }

  async listDevices(
    userId: string,
    cursor: DeviceListCursor | null,
    limit: number,
  ): Promise<{ readonly devices: readonly DeviceListItem[]; readonly total_count: number }> {
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      'SELECT COUNT(*)::bigint AS total_count FROM devices WHERE user_id = $1', [userId]);
    if (count === null) throw new Error('Device count query returned no row.');

    const result = await this.database.query<DeviceListRow>(
      `SELECT d.id, d.device_name, d.device_type,
              to_char(d.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
              d.revoked_at,
              GREATEST(login.last_successful_login_at, vault.last_vault_write_at) AS last_active_at
       FROM devices d
       LEFT JOIN LATERAL (
         SELECT MAX(ll.created_at) AS last_successful_login_at
         FROM login_logs ll
         WHERE ll.user_id = d.user_id AND ll.device_id = d.id AND ll.result = 'success'
       ) login ON TRUE
       LEFT JOIN LATERAL (
         SELECT MAX(GREATEST(v.updated_at, v.deleted_at)) AS last_vault_write_at
         FROM vault_items v
         WHERE v.user_id = d.user_id AND (v.device_id = d.id OR v.deleted_by_device_id = d.id::text)
       ) vault ON TRUE
       WHERE d.user_id = $1
         AND ($2::timestamptz IS NULL OR d.created_at < $2::timestamptz
              OR (d.created_at = $2::timestamptz AND d.id < $3::uuid))
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT $4`,
      [userId, cursor?.createdAt ?? null, cursor?.id ?? null, limit + 1],
    );
    return {
      devices: result.rows.map(mapDeviceListItem),
      total_count: adminInteger(count.total_count),
    };
  }

  async getVaultAccessStatus(userId: string, policyVersion: string): Promise<VaultAccessStatus | null> {
    const row = await first<{
      email_verified_at: Date | string | null;
      require_email_verification: string | null;
      has_current_privacy_consent: boolean;
    }>(this.database,
      `SELECT u.email_verified_at, s.value AS require_email_verification,
              EXISTS (
                SELECT 1 FROM user_consents uc
                WHERE uc.user_id = u.id AND uc.policy_type = 'privacy' AND uc.policy_version = $2
              ) AS has_current_privacy_consent
       FROM users u
       LEFT JOIN server_settings s ON s.key = 'require_email_verification'
       WHERE u.id = $1`, [userId, policyVersion]);
    if (row === null) return null;
    return {
      emailVerifiedAt: row.email_verified_at,
      requireEmailVerification: row.require_email_verification !== 'false',
      hasCurrentPrivacyConsent: row.has_current_privacy_consent,
    };
  }

  async recordPrivacyConsent(
    userId: string,
    policyVersion: string,
    ipAddress: string | null,
    consentedAt: Date,
  ): Promise<string> {
    return this.database.transaction(async (connection) => {
      await connection.query(
        `INSERT INTO user_consents (user_id, policy_type, policy_version, consented_at, ip_address)
         VALUES ($1, 'privacy', $2, $3, $4)
         ON CONFLICT (user_id, policy_type, policy_version) DO NOTHING`,
        [userId, policyVersion, consentedAt, ipAddress],
      );
      const row = await first<{ consented_at: Date | string }>(connection,
        `SELECT consented_at FROM user_consents
         WHERE user_id = $1 AND policy_type = 'privacy' AND policy_version = $2`,
        [userId, policyVersion],
      );
      if (row === null) throw new Error('Privacy consent was not persisted.');
      const timestamp = adminTimestamp(row.consented_at);
      if (timestamp === null) throw new Error('Privacy consent must include a timestamp.');
      return timestamp;
    });
  }

  async getVaultKey(userId: string): Promise<VaultKeyRecord | null> {
    const row = await first<VaultKeyRow>(this.database,
      `SELECT wrapped_dek, nonce, kdf_salt, kdf_params, dek_version, master_password_version
       FROM dek_wrappings WHERE user_id = $1`, [userId]);
    return row === null ? null : mapVaultKey(row);
  }

  async saveVaultKey(userId: string, input: VaultKeyWriteInput): Promise<VaultKeyWriteOutcome> {
    const targetTier = kdfTierIndex(input.kdf_params);
    // System Design v1.46 requires a global P3 gate but does not define its setting key in §3.1 or §5.2.
    // Until that contract is resolved, all P3 uploads fail closed.
    if (
      targetTier === null || targetTier === 3 ||
      !Number.isSafeInteger(input.dek_version) || input.dek_version < 1 ||
      !Number.isSafeInteger(input.master_password_version) || input.master_password_version < 1
    ) {
      return { kind: 'conflict' };
    }

    return this.database.transaction(async (connection) => {
      const row = await first<VaultKeyRow>(connection,
        `SELECT wrapped_dek, nonce, kdf_salt, kdf_params, dek_version, master_password_version
         FROM dek_wrappings WHERE user_id = $1 FOR UPDATE`, [userId]);

      if (row === null) {
        if (input.expected_wrapping_state_hash !== null) return { kind: 'conflict' };
        const inserted = await first<VaultKeyRow>(connection,
          `INSERT INTO dek_wrappings
             (user_id, wrapped_dek, nonce, kdf_salt, kdf_params, dek_version, master_password_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id) DO NOTHING
           RETURNING wrapped_dek, nonce, kdf_salt, kdf_params, dek_version, master_password_version`,
          [userId, input.wrapped_dek, input.nonce, input.kdf_salt, input.kdf_params,
            input.dek_version, input.master_password_version]);
        return inserted === null
          ? { kind: 'conflict' }
          : { kind: 'ok', record: mapVaultKey(inserted) };
      }

      const current = mapVaultKey(row);
      if (input.expected_wrapping_state_hash !== computeWrappingStateHash(userId, current)) {
        return { kind: 'conflict' };
      }
      const currentTier = kdfTierIndex(current.kdf_params);
      if (
        currentTier === null ||
        input.dek_version < current.dek_version ||
        input.master_password_version < current.master_password_version ||
        targetTier < currentTier
      ) {
        return { kind: 'conflict' };
      }

      const versionAdvanced = input.dek_version > current.dek_version ||
        input.master_password_version > current.master_password_version;
      if (!versionAdvanced && targetTier <= currentTier) return { kind: 'conflict' };

      const updated = await first<VaultKeyRow>(connection,
        `UPDATE dek_wrappings
         SET wrapped_dek = $2, nonce = $3, kdf_salt = $4, kdf_params = $5,
             dek_version = $6, master_password_version = $7
         WHERE user_id = $1
         RETURNING wrapped_dek, nonce, kdf_salt, kdf_params, dek_version, master_password_version`,
        [userId, input.wrapped_dek, input.nonce, input.kdf_salt, input.kdf_params,
          input.dek_version, input.master_password_version]);
      return updated === null
        ? { kind: 'conflict' }
        : { kind: 'ok', record: mapVaultKey(updated) };
    });
  }

  async findVaultItemsByDomainHmac(
    userId: string,
    domainHmac: string,
    limit: number,
  ): Promise<readonly VaultDomainMatch[]> {
    const result = await this.database.query<{
      id: string;
      overview_ciphertext: string | null;
      overview_nonce: string | null;
    }>(
      `SELECT id, overview_ciphertext, overview_nonce
       FROM vault_items
       WHERE user_id = $1 AND domain_hmac = $2 AND deleted_at IS NULL
       ORDER BY id ASC
       LIMIT $3`,
      [userId, domainHmac, limit],
    );
    return result.rows.map((row) => {
      if (row.overview_ciphertext === null || row.overview_nonce === null) {
        throw new Error('An active vault item is missing its overview ciphertext.');
      }
      return {
        id: row.id,
        overview_ciphertext: row.overview_ciphertext,
        overview_nonce: row.overview_nonce,
      };
    });
  }

  async listVaultPage(
    userId: string,
    cursor: string | null,
    limit: number,
    serverTime: Date,
  ): Promise<VaultPage | null> {
    if (cursor !== null) {
      const cursorRow = await first<{ id: string }>(this.database,
        'SELECT id FROM vault_items WHERE id = $1 AND user_id = $2', [cursor, userId]);
      if (cursorRow === null) return null;
    }

    const metadata = await first<{
      master_password_version: string | number | bigint | null;
      dek_version: string | number | bigint | null;
    }>(this.database,
      `SELECT d.master_password_version, d.dek_version
       FROM users u
       LEFT JOIN dek_wrappings d ON d.user_id = u.id
       WHERE u.id = $1`, [userId]);
    if (metadata === null) return null;

    const result = await this.database.query<VaultRow>(
      `SELECT id, user_id, version, overview_ciphertext, overview_nonce,
              detail_ciphertext, detail_nonce, domain_hmac, updated_at, deleted_at,
              device_id, deleted_by_device_id
       FROM vault_items
       WHERE user_id = $1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR id > $2::uuid)
       ORDER BY id ASC
       LIMIT $3`,
      [userId, cursor, limit + 1],
    );
    const hasMore = result.rows.length > limit;
    const pageRows = result.rows.slice(0, limit);
    const items: VaultListItem[] = pageRows.map((row) => {
      if (
        row.overview_ciphertext === null || row.overview_nonce === null ||
        row.detail_ciphertext === null || row.detail_nonce === null
      ) {
        throw new Error('An active vault item is missing an encrypted field.');
      }
      const updatedAt = timestampIso(row.updated_at);
      if (updatedAt === null) throw new Error('An active vault item must have updated_at.');
      return {
        id: row.id,
        version: apiVersion(row.version),
        overview_ciphertext: row.overview_ciphertext,
        overview_nonce: row.overview_nonce,
        detail_ciphertext: row.detail_ciphertext,
        detail_nonce: row.detail_nonce,
        domain_hmac: row.domain_hmac,
        updated_at: updatedAt,
        device_id: row.device_id,
      };
    });
    const masterPasswordVersion = metadata.master_password_version;
    const dekVersion = metadata.dek_version;
    return {
      items,
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
      server_time: serverTime.toISOString(),
      master_password_version: masterPasswordVersion === null ? 0 : apiVersion(masterPasswordVersion),
      dek_version: dekVersion === null ? 0 : apiVersion(dekVersion),
    };
  }

  async getVaultItemStatus(userId: string, itemId: string): Promise<VaultItemStatus | null> {
    const row = await first<VaultRow>(this.database,
      `SELECT id, user_id, version, device_id, deleted_by_device_id, deleted_at
       FROM vault_items WHERE id = $1 AND user_id = $2`, [itemId, userId]);
    if (row === null) return null;
    const deletedAt = timestampIso(row.deleted_at);
    if (deletedAt !== null) {
      return {
        id: row.id,
        status: 'deleted',
        version: apiVersion(row.version),
        device_id: row.deleted_by_device_id,
        deleted_at: deletedAt,
      };
    }
    return {
      id: row.id,
      status: 'active',
      version: apiVersion(row.version),
      device_id: row.device_id,
    };
  }

  async createVaultItem(userId: string, deviceId: string | null, input: VaultItemInput): Promise<VaultCreateOutcome> {
    return this.database.transaction(async (connection) => {
      const existing = await first<VaultRow>(connection,
        `SELECT id, user_id, version, overview_ciphertext, overview_nonce,
                detail_ciphertext, detail_nonce, domain_hmac, updated_at, deleted_at,
                device_id, deleted_by_device_id
         FROM vault_items WHERE id = $1 FOR UPDATE`, [input.id]);
      if (existing !== null) return existingPostOutcome(existing, userId, input);

      const inserted = await first<VaultWriteRow>(connection,
        `INSERT INTO vault_items
           (id, user_id, overview_ciphertext, overview_nonce, detail_ciphertext, detail_nonce,
            domain_hmac, version, device_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, version, updated_at`,
        [input.id, userId, input.overview_ciphertext, input.overview_nonce,
          input.detail_ciphertext, input.detail_nonce, input.domain_hmac, deviceId]);
      if (inserted !== null) {
        return { kind: 'ok', item: mapVaultItemResponse(inserted), replayed: false };
      }

      // A concurrent POST may have inserted this primary key after the initial read.
      const raced = await first<VaultRow>(connection,
        `SELECT id, user_id, version, overview_ciphertext, overview_nonce,
                detail_ciphertext, detail_nonce, domain_hmac, updated_at, deleted_at,
                device_id, deleted_by_device_id
         FROM vault_items WHERE id = $1 FOR UPDATE`, [input.id]);
      if (raced === null) throw new Error('A conflicting vault insert disappeared before it could be read.');
      return existingPostOutcome(raced, userId, input);
    });
  }

  async updateVaultItem(
    userId: string,
    deviceId: string,
    itemId: string,
    baseVersion: number,
    input: VaultItemInput,
  ): Promise<VaultUpdateOutcome> {
    return this.database.transaction(async (connection) => {
      const row = await first<VaultRow>(connection,
        `SELECT id, user_id, version, overview_ciphertext, overview_nonce,
                detail_ciphertext, detail_nonce, domain_hmac, updated_at, deleted_at,
                device_id, deleted_by_device_id
         FROM vault_items WHERE id = $1 FOR UPDATE`, [itemId]);
      if (row === null || row.user_id !== userId) return { kind: 'not_found' };
      if (row.deleted_at !== null) return { kind: 'deleted' };

      const currentVersion = BigInt(row.version);
      const base = BigInt(baseVersion);
      const clientVersion = BigInt(input.version);
      if (clientVersion <= base) return { kind: 'version_conflict' };

      if (currentVersion === clientVersion && row.device_id === deviceId) {
        if (samePayload(row, input)) {
          return { kind: 'ok', item: mapVaultItemResponse(row), replayed: true };
        }
        return { kind: 'already_applied_payload_mismatch' };
      }
      if (base > currentVersion) return { kind: 'server_behind' };
      if (base < currentVersion) return { kind: 'version_conflict' };

      const updated = await first<VaultWriteRow>(connection,
        `UPDATE vault_items
         SET overview_ciphertext = $3, overview_nonce = $4,
             detail_ciphertext = $5, detail_nonce = $6, domain_hmac = $7,
             version = $8, device_id = $9
         WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
         RETURNING id, version, updated_at`,
        [itemId, userId, input.overview_ciphertext, input.overview_nonce,
          input.detail_ciphertext, input.detail_nonce, input.domain_hmac, input.version, deviceId]);
      if (updated === null) return { kind: 'not_found' };
      return { kind: 'ok', item: mapVaultItemResponse(updated), replayed: false };
    });
  }

  async deleteVaultItem(
    userId: string,
    deviceId: string,
    itemId: string,
    baseVersion: number,
  ): Promise<VaultDeleteOutcome> {
    return this.database.transaction(async (connection) => {
      const row = await first<VaultRow>(connection,
        `SELECT id, user_id, version, overview_ciphertext, overview_nonce,
                detail_ciphertext, detail_nonce, domain_hmac, updated_at, deleted_at,
                device_id, deleted_by_device_id
         FROM vault_items WHERE id = $1 FOR UPDATE`, [itemId]);
      if (row === null || row.user_id !== userId) return { kind: 'not_found' };

      const base = BigInt(baseVersion);
      const currentVersion = BigInt(row.version);
      if (row.deleted_at !== null) {
        if (currentVersion === base + 1n && row.deleted_by_device_id === deviceId) {
          const deletedAt = timestampIso(row.deleted_at);
          if (deletedAt === null) throw new Error('A deleted vault item must have deleted_at.');
          return {
            kind: 'ok',
            item: { id: row.id, version: apiVersion(row.version), deleted_at: deletedAt },
            replayed: true,
          };
        }
        return { kind: 'version_conflict' };
      }
      if (currentVersion !== base || base >= BigInt(Number.MAX_SAFE_INTEGER)) {
        return { kind: 'version_conflict' };
      }

      const newVersion = base + 1n;
      const deleted = await first<VaultWriteRow>(connection,
        `UPDATE vault_items
         SET deleted_at = now(), deleted_by_device_id = $3, version = $4
         WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
         RETURNING id, version, deleted_at`,
        [itemId, userId, deviceId, newVersion.toString()]);
      if (deleted === null) return { kind: 'version_conflict' };
      const deletedAt = timestampIso(deleted.deleted_at ?? null);
      if (deletedAt === null) throw new Error('The delete operation did not set deleted_at.');
      return {
        kind: 'ok',
        item: { id: deleted.id, version: apiVersion(deleted.version), deleted_at: deletedAt },
        replayed: false,
      };
    });
  }

  async cleanupExpiredTombstones(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    return this.database.transaction(async (connection) => {
      const result = await connection.query<{ id: string }>(
        `UPDATE vault_items
         SET overview_ciphertext = NULL,
             overview_nonce = NULL,
             detail_ciphertext = NULL,
             detail_nonce = NULL,
             domain_hmac = NULL,
             device_id = NULL,
             updated_at = NULL
         WHERE deleted_at IS NOT NULL
           AND deleted_at <= $1
           AND overview_ciphertext IS NOT NULL
         RETURNING id`,
        [cutoff],
      );
      return result.rows.length;
    });
  }

  // ---- Billing (System Design v1.55 §3.1) ----

  async getActiveBillingProvider(): Promise<BillingProviderRow | null> {
    const row = await first<BillingProviderRowDb>(this.database,
      `SELECT provider, mode, is_active, api_key_enc, webhook_secret_enc,
              webhook_secret_prev_enc, display_name
       FROM billing_providers WHERE is_active ORDER BY provider, mode LIMIT 1`);
    return row === null ? null : mapBillingProviderRow(row);
  }

  async getBillingPlan(code: string): Promise<BillingPlan | null> {
    const row = await first<BillingPlanRow>(this.database,
      `SELECT code, name, storage_limit_bytes, mcp_monthly_limit,
              browser_extension, is_active, sort_order
       FROM plans WHERE code = $1`, [code]);
    return row === null ? null : mapBillingPlan(row);
  }

  async listBillingPlans(): Promise<readonly BillingPlan[]> {
    const result = await this.database.query<BillingPlanRow>(
      `SELECT code, name, storage_limit_bytes, mcp_monthly_limit,
              browser_extension, is_active, sort_order
       FROM plans ORDER BY sort_order`);
    return result.rows.map(mapBillingPlan);
  }

  async listActiveBillingPlanPrices(): Promise<readonly BillingPlanPrice[]> {
    const result = await this.database.query<BillingPlanPriceRow>(
      `SELECT id, plan_code, provider, interval, provider_product_id,
              provider_price_id, amount_cents, currency, is_active
       FROM plan_prices WHERE is_active ORDER BY plan_code, interval`);
    return result.rows.map(mapBillingPlanPrice);
  }

  async getBillingPlanPrice(
    planCode: string,
    provider: string,
    interval: string,
  ): Promise<BillingPlanPrice | null> {
    const row = await first<BillingPlanPriceRow>(this.database,
      `SELECT id, plan_code, provider, interval, provider_product_id,
              provider_price_id, amount_cents, currency, is_active
       FROM plan_prices
       WHERE plan_code = $1 AND provider = $2 AND interval = $3`, [planCode, provider, interval]);
    return row === null ? null : mapBillingPlanPrice(row);
  }

  async findBillingPlanPriceByProductId(
    provider: string,
    providerProductId: string,
  ): Promise<BillingPlanPrice | null> {
    const row = await first<BillingPlanPriceRow>(this.database,
      `SELECT id, plan_code, provider, interval, provider_product_id,
              provider_price_id, amount_cents, currency, is_active
       FROM plan_prices
       WHERE provider = $1 AND provider_product_id = $2 AND is_active
       ORDER BY plan_code LIMIT 1`, [provider, providerProductId]);
    return row === null ? null : mapBillingPlanPrice(row);
  }

  async getActiveBillingSubscription(userId: string, now: Date): Promise<BillingSubscription | null> {
    const row = await first<BillingSubscriptionRow>(this.database,
      `SELECT ${BILLING_SUBSCRIPTION_COLUMNS} FROM subscriptions
       WHERE user_id = $1 AND status IN ('active', 'past_due')
         AND (provider <> 'gift' OR current_period_end > $2)
       ORDER BY updated_at DESC LIMIT 1`, [userId, now]);
    return row === null ? null : mapBillingSubscription(row);
  }

  async getBillingSubscriptionByProviderId(
    provider: string,
    providerSubscriptionId: string,
  ): Promise<BillingSubscription | null> {
    const row = await first<BillingSubscriptionRow>(this.database,
      `SELECT ${BILLING_SUBSCRIPTION_COLUMNS} FROM subscriptions
       WHERE provider = $1 AND provider_subscription_id = $2`, [provider, providerSubscriptionId]);
    return row === null ? null : mapBillingSubscription(row);
  }

  async upsertBillingSubscription(input: BillingSubscriptionUpsert): Promise<BillingSubscription> {
    // Positional values: $1 user, $2 provider, $3 customer, $4 provider sub id,
    // $5 plan, $6 status, $7 period start, $8 period end, $9 cancel flag, $10 source.
    // The expiry CTE only runs when the incoming row is effective
    // (active/past_due): a late event for an old subscription must not
    // expire the user's current one.
    const row = await first<BillingSubscriptionRow>(this.database,
      `WITH expired AS (
         UPDATE subscriptions SET status = 'expired'
         WHERE user_id = $1 AND status IN ('active', 'past_due')
           AND NOT (provider = $2 AND provider_subscription_id = $4)
           AND $6 IN ('active', 'past_due')
         RETURNING id
       )
       INSERT INTO subscriptions
         (user_id, provider, provider_customer_id, provider_subscription_id,
          plan_code, status, current_period_start, current_period_end,
          cancel_at_period_end, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (provider, provider_subscription_id) DO UPDATE SET
         provider_customer_id = COALESCE(EXCLUDED.provider_customer_id, subscriptions.provider_customer_id),
         plan_code = EXCLUDED.plan_code,
         status = EXCLUDED.status,
         current_period_start = EXCLUDED.current_period_start,
         current_period_end = EXCLUDED.current_period_end,
         cancel_at_period_end = EXCLUDED.cancel_at_period_end
       RETURNING ${BILLING_SUBSCRIPTION_COLUMNS}`,
      [
        input.userId,
        input.provider,
        input.providerCustomerId,
        input.providerSubscriptionId,
        input.planCode,
        input.status,
        input.currentPeriodStart,
        input.currentPeriodEnd,
        input.cancelAtPeriodEnd,
        input.source,
      ]);
    if (row === null) throw new Error('The billing subscription upsert returned no row.');
    return mapBillingSubscription(row);
  }

  async updateBillingSubscription(
    provider: string,
    providerSubscriptionId: string,
    patch: {
      readonly planCode?: BillingPlan['code'];
      readonly status?: BillingSubscription['status'];
      readonly currentPeriodStart?: Date;
      readonly currentPeriodEnd?: Date;
      readonly cancelAtPeriodEnd?: boolean;
    },
  ): Promise<BillingSubscription | null> {
    const sets: string[] = [];
    const values: unknown[] = [provider, providerSubscriptionId];
    const push = (clause: string, value: unknown): void => {
      values.push(value);
      sets.push(`${clause} = $${values.length}`);
    };
    if (patch.planCode !== undefined) push('plan_code', patch.planCode);
    if (patch.status !== undefined) push('status', patch.status);
    if (patch.currentPeriodStart !== undefined) push('current_period_start', patch.currentPeriodStart);
    if (patch.currentPeriodEnd !== undefined) push('current_period_end', patch.currentPeriodEnd);
    if (patch.cancelAtPeriodEnd !== undefined) push('cancel_at_period_end', patch.cancelAtPeriodEnd);
    if (sets.length === 0) {
      return this.getBillingSubscriptionByProviderId(provider, providerSubscriptionId);
    }
    const row = await first<BillingSubscriptionRow>(this.database,
      `UPDATE subscriptions SET ${sets.join(', ')}
       WHERE provider = $1 AND provider_subscription_id = $2
       RETURNING ${BILLING_SUBSCRIPTION_COLUMNS}`, values);
    return row === null ? null : mapBillingSubscription(row);
  }

  async insertBillingPayment(input: {
    readonly userId: string;
    readonly subscriptionId: string | null;
    readonly provider: string;
    readonly providerPaymentId: string;
    readonly amountCents: number;
    readonly currency: string;
    readonly status: 'succeeded' | 'failed' | 'refunded' | 'processing';
    readonly chargeType: 'new' | 'renewal' | 'plan_change';
    readonly paidAt: Date | null;
  }): Promise<BillingPayment | null> {
    const row = await first<BillingPaymentRow>(this.database,
      `INSERT INTO payments
         (user_id, subscription_id, provider, provider_payment_id,
          amount_cents, currency, status, charge_type, paid_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (provider, provider_payment_id) DO NOTHING
       RETURNING id, subscription_id, provider, provider_payment_id,
         amount_cents, currency, status, charge_type, paid_at`,
      [
        input.userId,
        input.subscriptionId,
        input.provider,
        input.providerPaymentId,
        input.amountCents,
        input.currency,
        input.status,
        input.chargeType,
        input.paidAt,
      ]);
    return row === null ? null : mapBillingPayment(row);
  }

  async listBillingPayments(
    userId: string,
    limit: number,
    cursor: BillingPaymentCursor | null,
  ): Promise<BillingPaymentPage> {
    const fetchLimit = limit + 1;
    let rows: readonly BillingPaymentRow[];
    if (cursor === null) {
      const result = await this.database.query<BillingPaymentRow>(
        `SELECT id, subscription_id, provider, provider_payment_id,
                amount_cents, currency, status, charge_type, paid_at
         FROM payments WHERE user_id = $1
         ORDER BY paid_at DESC NULLS LAST, id DESC
         LIMIT $2`,
        [userId, fetchLimit],
      );
      rows = result.rows;
    } else if (cursor.paidAt === null) {
      const result = await this.database.query<BillingPaymentRow>(
        `SELECT id, subscription_id, provider, provider_payment_id,
                amount_cents, currency, status, charge_type, paid_at
         FROM payments WHERE user_id = $1 AND paid_at IS NULL AND id < $2
         ORDER BY paid_at DESC NULLS LAST, id DESC
         LIMIT $3`,
        [userId, cursor.id, fetchLimit],
      );
      rows = result.rows;
    } else {
      const result = await this.database.query<BillingPaymentRow>(
        `SELECT id, subscription_id, provider, provider_payment_id,
                amount_cents, currency, status, charge_type, paid_at
         FROM payments WHERE user_id = $1
           AND (paid_at < $2 OR (paid_at = $2 AND id < $3) OR paid_at IS NULL)
         ORDER BY paid_at DESC NULLS LAST, id DESC
         LIMIT $4`,
        [userId, cursor.paidAt, cursor.id, fetchLimit],
      );
      rows = result.rows;
    }
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page.at(-1);
    return {
      payments: page.map(mapBillingPayment),
      hasMore,
      nextCursor: hasMore && last !== undefined
        ? {
            paidAt: last.paid_at === null
              ? null
              : billingDate(last.paid_at).toISOString(),
            id: last.id,
          }
        : null,
    };
  }

  async insertBillingWebhookEvent(
    provider: string,
    webhookId: string,
    eventType: string,
    payload: string,
    receivedAt: Date,
  ): Promise<string | null> {
    const row = await first<{ id: string }>(this.database,
      `INSERT INTO webhook_events (provider, webhook_id, event_type, payload, status, received_at)
       VALUES ($1, $2, $3, $4, 'received', $5)
       ON CONFLICT (provider, webhook_id) DO NOTHING
       RETURNING id`,
      [provider, webhookId, eventType, payload, receivedAt]);
    return row === null ? null : row.id;
  }

  async getBillingWebhookEvent(
    provider: string,
    webhookId: string,
  ): Promise<{ readonly id: string; readonly status: 'received' | 'processed' | 'failed' } | null> {
    const row = await first<{ id: string; status: string }>(this.database,
      `SELECT id, status FROM webhook_events WHERE provider = $1 AND webhook_id = $2`,
      [provider, webhookId]);
    if (row === null) return null;
    if (row.status !== 'received' && row.status !== 'processed' && row.status !== 'failed') {
      throw new Error('Database returned an unknown webhook event status.');
    }
    return { id: row.id, status: row.status };
  }

  async markBillingWebhookEvent(
    id: string,
    status: 'processed' | 'failed',
    error: string | null,
    processedAt: Date,
  ): Promise<void> {
    await this.database.query(
      `UPDATE webhook_events SET status = $2, error = $3, processed_at = $4 WHERE id = $1`,
      [id, status, error, processedAt],
    );
  }

  async getMcpMonthlyUsage(userId: string, month: string): Promise<number> {
    const row = await first<{ calls: number }>(this.database,
      `SELECT calls FROM mcp_monthly_usage WHERE user_id = $1 AND month = $2`,
      [userId, month]);
    return row === null ? 0 : row.calls;
  }

  async incrementMcpMonthlyUsage(userId: string, month: string): Promise<number> {
    const row = await first<{ calls: number }>(this.database,
      `INSERT INTO mcp_monthly_usage (user_id, month, calls)
       VALUES ($1, $2, 1)
       ON CONFLICT (user_id, month) DO UPDATE SET calls = mcp_monthly_usage.calls + 1
       RETURNING calls`,
      [userId, month]);
    if (row === null) throw new Error('The MCP usage increment returned no row.');
    return row.calls;
  }

  async getStorageUsageBytes(userId: string): Promise<number> {
    const row = await first<{ total: string | number | bigint }>(this.database,
      `SELECT COALESCE((
         SELECT SUM(octet_length(v.overview_ciphertext) + octet_length(v.overview_nonce) +
                    octet_length(v.detail_ciphertext) + octet_length(v.detail_nonce))
         FROM vault_items v WHERE v.user_id = $1 AND v.deleted_at IS NULL
       ), 0)::bigint AS total`,
      [userId]);
    if (row === null) throw new Error('The storage usage query returned no row.');
    return adminInteger(row.total);
  }

  async findGiftCode(code: string): Promise<{
    readonly id: string;
    readonly code: string;
    readonly planCode: BillingPlan['code'];
    readonly interval: 'month' | 'year';
    readonly status: 'unused' | 'redeemed' | 'expired' | 'revoked';
    readonly expiresAt: Date;
    readonly redeemedBy: string | null;
  } | null> {
    const row = await first<{
      id: string;
      code: string;
      plan_code: string;
      interval: string;
      status: string;
      expires_at: Date | string;
      redeemed_by: string | null;
    }>(this.database,
      `SELECT id, code, plan_code, interval, status, expires_at, redeemed_by
       FROM gift_codes WHERE code = $1`, [code]);
    if (row === null) return null;
    if (row.interval !== 'month' && row.interval !== 'year') {
      throw new Error('Database returned an unknown gift code interval.');
    }
    if (
      row.status !== 'unused' && row.status !== 'redeemed' &&
      row.status !== 'expired' && row.status !== 'revoked'
    ) {
      throw new Error('Database returned an unknown gift code status.');
    }
    return {
      id: row.id,
      code: row.code,
      planCode: billingPlanCode(row.plan_code),
      interval: row.interval,
      status: row.status,
      expiresAt: billingDate(row.expires_at),
      redeemedBy: row.redeemed_by,
    };
  }

  async redeemGiftCode(input: {
    readonly code: string;
    readonly userId: string;
    readonly planCode: BillingPlan['code'];
    readonly now: Date;
    readonly periodEnd: Date;
  }): Promise<BillingGiftRedeemOutcome> {
    let result: { subscription_id: string | null; claimed_count: string | number | bigint } | null;
    try {
      result = await first(this.database,
        `WITH claimed AS (
           UPDATE gift_codes
           SET status = 'redeemed', redeemed_by = $2, redeemed_at = $4
           WHERE code = $1 AND status = 'unused' AND expires_at > $4
           RETURNING id
         ),
         expired AS (
           UPDATE subscriptions SET status = 'expired'
           WHERE user_id = $2 AND status IN ('active', 'past_due')
             AND EXISTS (SELECT 1 FROM claimed)
           RETURNING id
         ),
         sub AS (
           INSERT INTO subscriptions
             (user_id, provider, provider_customer_id, provider_subscription_id,
              plan_code, status, current_period_start, current_period_end,
              cancel_at_period_end, source)
           SELECT $2, 'gift', NULL, $1, $3, 'active', $4, $5, FALSE, 'gift'
           WHERE EXISTS (SELECT 1 FROM claimed)
           RETURNING id
         ),
         linked AS (
           UPDATE gift_codes SET subscription_id = (SELECT id FROM sub)
           WHERE id IN (SELECT id FROM claimed)
           RETURNING id
         )
         SELECT (SELECT id FROM sub) AS subscription_id,
                (SELECT COUNT(*) FROM claimed) AS claimed_count`,
        [input.code, input.userId, input.planCode, input.now, input.periodEnd]);
    } catch (error) {
      // A concurrent redemption won the one-active-subscription rule.
      if (error instanceof Error && 'code' in error && (error as { code: unknown }).code === '23505') {
        return { kind: 'already_subscribed' };
      }
      throw error;
    }
    if (result === null) throw new Error('The gift redemption returned no row.');
    if (Number(result.claimed_count) === 0 || result.subscription_id === null) {
      return { kind: 'invalid' };
    }
    const subscription = await this.getBillingSubscriptionByProviderId('gift', input.code);
    if (subscription === null) throw new Error('The redeemed gift subscription was not found.');
    return { kind: 'redeemed', subscription };
  }

  /**
   * Stored ciphertext bytes of one vault item (same four-column measure as
   * getStorageUsageBytes). Null when the item does not exist for this user.
   * Used by the storage-quota check on PUT /v1/vault/items/:id to size the
   * delta instead of the whole new payload.
   */
  async getVaultItemByteLength(userId: string, itemId: string): Promise<number | null> {
    const row = await first<{ total: string | number | bigint }>(this.database,
      `SELECT (octet_length(overview_ciphertext) + octet_length(overview_nonce) +
                octet_length(detail_ciphertext) + octet_length(detail_nonce))::bigint AS total
       FROM vault_items WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`,
      [itemId, userId]);
    if (row === null) return null;
    return adminInteger(row.total);
  }

  // --- Admin billing (SD §5.2) ---

  async listBillingSubscriptions(
    query: AdminBillingSubscriptionQuery,
  ): Promise<AdminPage<AdminBillingSubscription> | null> {
    if (query.cursor !== null) {
      const cursor = await first<{ id: string }>(this.database,
        'SELECT id FROM subscriptions WHERE id = $1', [query.cursor]);
      if (cursor === null) return null;
    }
    const filterSql = `
      WHERE ($1::text = 'all' OR s.status = $1)
        AND ($2::text = 'all' OR s.plan_code = $2)
        AND ($3::text = 'all' OR s.provider = $3)`;
    const filterValues = [query.status, query.plan, query.provider] as const;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM subscriptions s ${filterSql}`, filterValues);
    if (count === null) throw new Error('Admin billing subscription count query returned no row.');
    const result = await this.database.query<AdminBillingSubscriptionRow>(
      `SELECT ${ADMIN_BILLING_SUBSCRIPTION_COLUMNS}
       FROM subscriptions s JOIN users u ON u.id = s.user_id
       ${filterSql}
         AND ($4::uuid IS NULL OR (s.created_at, s.id) < (
           SELECT cursor_sub.created_at, cursor_sub.id FROM subscriptions cursor_sub WHERE cursor_sub.id = $4::uuid
         ))
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT $5`,
      [...filterValues, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items = result.rows.slice(0, query.limit).map(mapAdminBillingSubscription);
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async listAdminBillingPayments(
    query: AdminBillingPaymentQuery,
  ): Promise<AdminPage<AdminBillingPayment> | null> {
    let cursorPaidAt: string | null = null;
    let cursorId: string | null = null;
    if (query.cursor !== null) {
      const cursor = await first<{ id: string; paid_at: Date | string | null }>(this.database,
        'SELECT id, paid_at FROM payments WHERE id = $1', [query.cursor]);
      if (cursor === null) return null;
      cursorId = cursor.id;
      cursorPaidAt = cursor.paid_at === null ? null : billingDate(cursor.paid_at).toISOString();
    }
    const filterSql = `
      WHERE ($1::text = 'all' OR p.status = $1)
        AND ($2::text = 'all' OR p.charge_type = $2)`;
    const filterValues = [query.status, query.chargeType] as const;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM payments p ${filterSql}`, filterValues);
    if (count === null) throw new Error('Admin billing payment count query returned no row.');
    // Keyset on (paid_at DESC NULLS LAST, id DESC), mirroring
    // listBillingPayments: a NULL paid_at cursor continues within the
    // NULL block; otherwise NULL rows sort after every dated row.
    let keysetSql: string;
    let keysetValues: unknown[];
    if (cursorId === null) {
      keysetSql = '';
      keysetValues = [];
    } else if (cursorPaidAt === null) {
      keysetSql = 'AND p.paid_at IS NULL AND p.id < $3';
      keysetValues = [cursorId];
    } else {
      keysetSql = `AND (p.paid_at < $3 OR (p.paid_at = $3 AND p.id < $4) OR p.paid_at IS NULL)`;
      keysetValues = [cursorPaidAt, cursorId];
    }
    const limitParam = `$${3 + keysetValues.length}`;
    const result = await this.database.query<AdminBillingPaymentRow>(
      `SELECT ${ADMIN_BILLING_PAYMENT_COLUMNS}
       FROM payments p JOIN users u ON u.id = p.user_id
       ${filterSql}
       ${keysetSql}
       ORDER BY p.paid_at DESC NULLS LAST, p.id DESC
       LIMIT ${limitParam}`,
      [...filterValues, ...keysetValues, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items = result.rows.slice(0, query.limit).map(mapAdminBillingPayment);
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async listBillingPlanPrices(): Promise<readonly AdminBillingPlanPrice[]> {
    const result = await this.database.query<AdminBillingPlanPriceRow>(
      `SELECT id, plan_code, provider, interval, provider_product_id,
              provider_price_id, amount_cents, currency, is_active
       FROM plan_prices ORDER BY plan_code, interval`);
    return result.rows.map(mapAdminBillingPlanPrice);
  }

  async getAdminBillingPlanPrice(id: string): Promise<AdminBillingPlanPrice | null> {
    const row = await first<AdminBillingPlanPriceRow>(this.database,
      `SELECT id, plan_code, provider, interval, provider_product_id,
              provider_price_id, amount_cents, currency, is_active
       FROM plan_prices WHERE id = $1`, [id]);
    return row === null ? null : mapAdminBillingPlanPrice(row);
  }

  async insertBillingPlanPrice(input: {
    readonly planCode: string;
    readonly provider: string;
    readonly interval: string;
    readonly providerProductId: string | null;
    readonly amountCents: number;
    readonly currency: string;
  }): Promise<AdminBillingPlanPrice | null> {
    const row = await first<AdminBillingPlanPriceRow>(this.database,
      `INSERT INTO plan_prices
         (plan_code, provider, interval, provider_product_id, amount_cents, currency)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (plan_code, provider, interval) DO NOTHING
       RETURNING id, plan_code, provider, interval, provider_product_id,
         provider_price_id, amount_cents, currency, is_active`,
      [input.planCode, input.provider, input.interval, input.providerProductId, input.amountCents, input.currency]);
    return row === null ? null : mapAdminBillingPlanPrice(row);
  }

  async updateBillingPlanPrice(
    id: string,
    patch: { readonly providerProductId?: string; readonly amountCents?: number },
  ): Promise<AdminBillingPlanPrice | null> {
    const sets: string[] = [];
    const values: unknown[] = [id];
    const push = (clause: string, value: unknown): void => {
      values.push(value);
      sets.push(`${clause} = $${values.length}`);
    };
    if (patch.providerProductId !== undefined) push('provider_product_id', patch.providerProductId);
    if (patch.amountCents !== undefined) push('amount_cents', patch.amountCents);
    if (sets.length === 0) return this.getAdminBillingPlanPrice(id);
    const row = await first<AdminBillingPlanPriceRow>(this.database,
      `UPDATE plan_prices SET ${sets.join(', ')}
       WHERE id = $1
       RETURNING id, plan_code, provider, interval, provider_product_id,
         provider_price_id, amount_cents, currency, is_active`, values);
    return row === null ? null : mapAdminBillingPlanPrice(row);
  }

  async listBillingProviders(): Promise<readonly AdminBillingProvider[]> {
    const result = await this.database.query<AdminBillingProviderRow>(
      `SELECT ${ADMIN_BILLING_PROVIDER_COLUMNS}
       FROM billing_providers ORDER BY provider, mode`);
    return result.rows.map(mapAdminBillingProvider);
  }

  async getBillingProvider(provider: string, mode: string): Promise<AdminBillingProvider | null> {
    const row = await first<AdminBillingProviderRow>(this.database,
      `SELECT ${ADMIN_BILLING_PROVIDER_COLUMNS}
       FROM billing_providers WHERE provider = $1 AND mode = $2`, [provider, mode]);
    return row === null ? null : mapAdminBillingProvider(row);
  }

  async updateBillingProvider(
    provider: string,
    mode: string,
    patch: {
      readonly apiKeyEnc?: string;
      readonly webhookSecretEnc?: string;
      readonly webhookSecretPrevEnc?: string;
      readonly isActive?: boolean;
    },
  ): Promise<AdminBillingProvider | null> {
    if (patch.isActive === true) {
      // Exactly one active row: clear the others first. The partial
      // unique index rejects a concurrent activation that would leave two.
      await this.database.query(
        `UPDATE billing_providers SET is_active = false
         WHERE is_active AND NOT (provider = $1 AND mode = $2)`,
        [provider, mode],
      );
    }
    const sets: string[] = [];
    const values: unknown[] = [provider, mode];
    const push = (clause: string, value: unknown): void => {
      values.push(value);
      sets.push(`${clause} = $${values.length}`);
    };
    // Only provided values are overwritten: the service passes a value
    // only when the admin typed a new secret (blank means no change).
    if (patch.apiKeyEnc !== undefined) push('api_key_enc', patch.apiKeyEnc);
    if (patch.webhookSecretEnc !== undefined) push('webhook_secret_enc', patch.webhookSecretEnc);
    if (patch.webhookSecretPrevEnc !== undefined) push('webhook_secret_prev_enc', patch.webhookSecretPrevEnc);
    if (patch.isActive !== undefined) push('is_active', patch.isActive);
    if (sets.length === 0) return this.getBillingProvider(provider, mode);
    const row = await first<AdminBillingProviderRow>(this.database,
      `UPDATE billing_providers SET ${sets.join(', ')}
       WHERE provider = $1 AND mode = $2
       RETURNING ${ADMIN_BILLING_PROVIDER_COLUMNS}`, values);
    return row === null ? null : mapAdminBillingProvider(row);
  }

  async createBillingProvider(input: {
    provider: string;
    mode: string;
    displayName: string;
    apiKeyEnc?: string;
    webhookSecretEnc?: string;
    webhookSecretPrevEnc?: string;
    isActive?: boolean;
  }): Promise<AdminBillingProvider | null> {
    if (input.isActive === true) {
      // Exactly one active row: clear the others first, same as the
      // update path. The partial unique index rejects a concurrent
      // activation that would leave two.
      await this.database.query(
        `UPDATE billing_providers SET is_active = false WHERE is_active`,
      );
    }
    const row = await first<AdminBillingProviderRow>(this.database,
      `INSERT INTO billing_providers
         (provider, mode, is_active, display_name, api_key_enc, webhook_secret_enc, webhook_secret_prev_enc)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (provider, mode) DO NOTHING
       RETURNING ${ADMIN_BILLING_PROVIDER_COLUMNS}`,
      [
        input.provider,
        input.mode,
        input.isActive === true,
        input.displayName,
        input.apiKeyEnc ?? null,
        input.webhookSecretEnc ?? null,
        input.webhookSecretPrevEnc ?? null,
      ]);
    return row === null ? null : mapAdminBillingProvider(row);
  }

  async deleteBillingProvider(provider: string, mode: string): Promise<boolean> {
    const row = await first<{ provider: string }>(this.database,
      `DELETE FROM billing_providers WHERE provider = $1 AND mode = $2 RETURNING provider`,
      [provider, mode]);
    return row !== null;
  }

  async hasActiveBillingSubscriptions(provider: string): Promise<boolean> {
    const result = await this.database.query<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM subscriptions
         WHERE provider = $1 AND status IN ('active', 'past_due')
       ) AS exists`,
      [provider],
    );
    return result.rows[0]?.exists === true;
  }

  async listBillingGiftCodes(
    query: AdminBillingGiftCodeQuery,
  ): Promise<AdminPage<AdminBillingGiftCode> | null> {
    if (query.cursor !== null) {
      const cursor = await first<{ id: string }>(this.database,
        'SELECT id FROM gift_codes WHERE id = $1', [query.cursor]);
      if (cursor === null) return null;
    }
    const filterSql = `WHERE ($1::text = 'all' OR g.status = $1)`;
    const count = await first<{ total_count: string | number | bigint }>(this.database,
      `SELECT COUNT(*)::bigint AS total_count FROM gift_codes g ${filterSql}`, [query.status]);
    if (count === null) throw new Error('Admin billing gift code count query returned no row.');
    const result = await this.database.query<AdminBillingGiftCodeRow>(
      `SELECT ${ADMIN_BILLING_GIFT_CODE_COLUMNS}
       FROM gift_codes g LEFT JOIN users u ON u.id = g.redeemed_by
       ${filterSql}
         AND ($2::uuid IS NULL OR (g.created_at, g.id) < (
           SELECT cursor_code.created_at, cursor_code.id FROM gift_codes cursor_code WHERE cursor_code.id = $2::uuid
         ))
       ORDER BY g.created_at DESC, g.id DESC
       LIMIT $3`,
      [query.status, query.cursor, query.limit + 1],
    );
    const hasMore = result.rows.length > query.limit;
    const items = result.rows.slice(0, query.limit).map(mapAdminBillingGiftCode);
    return {
      items,
      total_count: adminInteger(count.total_count),
      has_more: hasMore,
      next_cursor: hasMore ? (items.at(-1)?.id ?? null) : null,
    };
  }

  async getBillingGiftCode(id: string): Promise<AdminBillingGiftCode | null> {
    const row = await first<AdminBillingGiftCodeRow>(this.database,
      `SELECT ${ADMIN_BILLING_GIFT_CODE_COLUMNS}
       FROM gift_codes g LEFT JOIN users u ON u.id = g.redeemed_by
       WHERE g.id = $1`, [id]);
    return row === null ? null : mapAdminBillingGiftCode(row);
  }

  async insertBillingGiftCodes(codes: readonly {
    readonly code: string;
    readonly planCode: string;
    readonly interval: string;
    readonly createdBy: string;
    readonly expiresAt: Date;
  }[]): Promise<readonly AdminBillingGiftCode[]> {
    if (codes.length === 0) return [];
    const placeholders: string[] = [];
    const values: unknown[] = [];
    codes.forEach((entry, index) => {
      const base = index * 5;
      placeholders.push(`($${base + 1}, $${base + 2}, $${base + 3}, 'unused', $${base + 4}, $${base + 5})`);
      values.push(entry.code, entry.planCode, entry.interval, entry.createdBy, entry.expiresAt);
    });
    const result = await this.database.query<{ id: string }>(
      `INSERT INTO gift_codes (code, plan_code, interval, status, created_by, expires_at)
       VALUES ${placeholders.join(', ')}
       ON CONFLICT (code) DO NOTHING
       RETURNING id`,
      values);
    if (result.rows.length === 0) return [];
    const ids = result.rows.map((row) => row.id);
    const selected = await this.database.query<AdminBillingGiftCodeRow>(
      `SELECT ${ADMIN_BILLING_GIFT_CODE_COLUMNS}
       FROM gift_codes g LEFT JOIN users u ON u.id = g.redeemed_by
       WHERE g.id = ANY($1::uuid[])
       ORDER BY g.created_at DESC, g.id DESC`,
      [ids]);
    return selected.rows.map(mapAdminBillingGiftCode);
  }

  async revokeBillingGiftCode(id: string): Promise<AdminBillingGiftCode | null> {
    const row = await first<{ id: string }>(this.database,
      `UPDATE gift_codes SET status = 'revoked'
       WHERE id = $1 AND status = 'unused'
       RETURNING id`, [id]);
    if (row === null) return null;
    return this.getBillingGiftCode(row.id);
  }
}
