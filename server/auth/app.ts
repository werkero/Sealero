import { Hono } from 'hono';
import type { Logger } from '../app.js';
import { createApp } from '../app.js';
import type { AppConfig } from '../config.js';
import { createHealthRoutes } from '../routes/health.js';
import { createAuthRoutes } from '../routes/auth.js';
import { AuthService } from './auth-service.js';
import type { AuthServiceOptions } from './auth-service.js';
import type { AuthNotification, AuthStore } from './types.js';
import type { JwtKeySet } from './jwt.js';
import { loadJwtKeySet } from './keyring.js';
import type { JwtKeyEnvironment } from './keyring.js';
import { requireAccessToken } from '../middleware/authentication.js';
import type { AuthenticatedEnvironment } from '../middleware/authentication.js';
import { createSensitiveAuthRoutes } from '../routes/auth-security.js';
import { createUserPreferencesRoutes } from '../routes/user-preferences.js';
import { createUserProfileRoutes } from '../routes/user-profile.js';
import { createVaultRoutes } from '../routes/vault.js';
import { createVaultKeyRoutes } from '../routes/vault-key.js';
import type { VaultKeyStore, VaultStore } from '../vault/types.js';
import { createDeviceRoutes } from '../routes/devices.js';
import type { DeviceRevocationStore } from '../devices/types.js';
import { AdminUserService } from '../admin/admin-user-service.js';
import type { AdminUserReadStore } from '../admin/types.js';
import { createAdminUserRoutes } from '../admin/users.js';
import { AdminConsoleService } from '../admin/console-service.js';
import type { AdminConsoleReadStore } from '../admin/types.js';
import type { AdminHealthReadStore } from '../admin/types.js';
import type { AdminErrorLogStore } from '../admin/types.js';
import type { AdminSecurityReadStore } from '../admin/types.js';
import { AdminHealthService } from '../admin/health-service.js';
import { createAdminHealthRoutes } from '../admin/health.js';
import { AdminErrorService } from '../admin/error-service.js';
import { createAdminErrorRoutes, createErrorReportRoutes } from '../admin/errors.js';
import { AdminAnnouncementService } from '../admin/announcement-service.js';
import { createAdminAnnouncementRoutes, createUserAnnouncementRoutes } from '../admin/announcements.js';
import type { AdminAnnouncementStore, AdminBillingStore, AnnouncementNotifier } from '../admin/types.js';
import { AdminBillingService } from '../admin/billing-service.js';
import { createAdminBillingRoutes } from '../admin/billing.js';
import { AdminSecurityService } from '../admin/security-service.js';
import { createAdminSecurityRoutes } from '../admin/security.js';
import type { AdminRoleStore } from '../admin/types.js';
import { createAdminConsoleRoutes } from '../admin/console.js';
import { AdminRoleService } from '../admin/admin-role-service.js';
import { createAdminRoleRoutes } from '../admin/roles.js';
import { createConsentRoutes } from '../routes/consent.js';
import type { PrivacyConsentStore } from './consent-types.js';
import type { DeviceListStore } from '../devices/types.js';
import { isValidPolicyVersion, loadReleaseManifest } from '../release-manifest.js';
import { OAuthService } from '../oauth/oauth-service.js';
import type { McpConfirmationStore, OAuthStore } from '../oauth/types.js';
import { createOAuthRoutes } from '../routes/oauth.js';
import { createMcpRoutes } from '../routes/mcp.js';
import { createMcpConfirmationRoutes } from '../routes/mcp-confirmations.js';
import { createBillingRoutes, createBillingPublicRoutes, createBillingWebhookRoutes } from '../routes/billing.js';
import { BillingService } from '../billing/service.js';
import { createMcpQuotaGate } from '../billing/entitlements.js';
import type { BillingStore } from '../billing/types.js';

export interface AuthenticatedAppDependencies {
  readonly store: AuthStore & VaultStore & VaultKeyStore & DeviceRevocationStore & DeviceListStore &
    PrivacyConsentStore & AdminUserReadStore & AdminConsoleReadStore & AdminSecurityReadStore & AdminHealthReadStore & AdminErrorLogStore & AdminAnnouncementStore & AdminBillingStore & AdminRoleStore & OAuthStore & McpConfirmationStore & BillingStore;
  readonly jwtKeys: JwtKeySet;
  readonly notifications: AuthNotification;
  /**
   * Sends published announcements by email. Optional: when absent (local
   * dev, tests without mail), publishing still works and skips email.
   * Deployment passes the same SmtpNotifications instance as `notifications`.
   */
  readonly announcementNotifier?: AnnouncementNotifier;
  readonly authCodeHmacSecret: string;
  /** Explicit only for local/test app construction; deployment loads this from release.json. */
  readonly policyVersion?: string;
  readonly serviceOptions?: Omit<AuthServiceOptions, 'authCodeHmacSecret'>;
  /** Defaults to the validated JWT issuer; only local dev may configure a separate loopback origin. */
  readonly siteOrigin?: string;
  /** Must be used only by a server bound to loopback and never enabled in deployment. */
  readonly allowInsecureHttp?: boolean;
  /** Business routes mounted behind the per-request account/device status check. */
  readonly protectedRoutes?: Hono<AuthenticatedEnvironment>;
}

export type ConfiguredAuthenticatedAppDependencies = Omit<
  AuthenticatedAppDependencies,
  'jwtKeys' | 'authCodeHmacSecret' | 'policyVersion'
>;

/** Loads and validates the deployment keyring before exposing any authenticated routes. */
export function createConfiguredAuthenticatedApp(
  config: AppConfig,
  dependencies: ConfiguredAuthenticatedAppDependencies,
  env: JwtKeyEnvironment = process.env,
  logger?: Logger,
): Hono {
  const jwtKeys = loadJwtKeySet(env);
  const authCodeHmacSecret = env.AUTH_CODE_HMAC_SECRET;
  if (typeof authCodeHmacSecret !== 'string' || Buffer.byteLength(authCodeHmacSecret, 'utf8') < 32) {
    throw new Error('AUTH_CODE_HMAC_SECRET must contain at least 32 UTF-8 bytes for authentication startup.');
  }
  const policyVersion = loadReleaseManifest().policy_version;
  return createAuthenticatedApp(config, { ...dependencies, jwtKeys, authCodeHmacSecret, policyVersion }, logger);
}

/** Builds the auth-enabled app; key loading/validation must finish before this factory is called. */
export function createAuthenticatedApp(
  config: AppConfig,
  dependencies: AuthenticatedAppDependencies,
  logger?: Logger,
): Hono {
  if (!dependencies.jwtKeys.publicKeys.has(dependencies.jwtKeys.activeKid)) {
    throw new Error('The active JWT key is missing from the configured JWKS.');
  }
  const policyVersion = dependencies.policyVersion ?? 'local-development';
  if (!isValidPolicyVersion(policyVersion)) {
    throw new Error('A valid privacy policy version is required before authenticated routes can start.');
  }
  const service = new AuthService(
    dependencies.store,
    dependencies.jwtKeys,
    dependencies.notifications,
    {
      authCodeHmacSecret: dependencies.authCodeHmacSecret,
      ...dependencies.serviceOptions,
    },
  );
  const adminConsoleService = new AdminConsoleService(dependencies.store, config, dependencies.serviceOptions?.now);
  const routes = createHealthRoutes(config, () => adminConsoleService.getHealthSettings(), policyVersion);
  routes.route('/auth', createAuthRoutes(service, {
    siteOrigin: dependencies.siteOrigin ?? dependencies.jwtKeys.issuer,
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  const adminErrorService = new AdminErrorService(dependencies.store, dependencies.serviceOptions?.now);
  routes.route('/errors', createErrorReportRoutes(adminErrorService, dependencies.store, dependencies.jwtKeys, dependencies.serviceOptions?.now));
  const securedRoutes = new Hono<AuthenticatedEnvironment>();
  securedRoutes.use('*', requireAccessToken(dependencies.jwtKeys, dependencies.store, dependencies.serviceOptions?.now));
  securedRoutes.route('/auth', createSensitiveAuthRoutes(service, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  securedRoutes.route('/user', createUserPreferencesRoutes(service, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  securedRoutes.route('/user', createUserProfileRoutes(service, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  const adminUserService = new AdminUserService(dependencies.store, service, dependencies.serviceOptions?.now);
  securedRoutes.route('/admin', createAdminUserRoutes(adminUserService, dependencies.store, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  securedRoutes.route('/admin', createAdminConsoleRoutes(adminConsoleService, dependencies.store, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  const adminSecurityService = new AdminSecurityService(dependencies.store, dependencies.serviceOptions?.now);
  securedRoutes.route('/admin', createAdminSecurityRoutes(adminSecurityService, dependencies.store));
  const adminHealthService = new AdminHealthService(dependencies.store, dependencies.serviceOptions?.now);
  securedRoutes.route('/admin', createAdminHealthRoutes(adminHealthService, dependencies.store, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  securedRoutes.route('/admin', createAdminErrorRoutes(adminErrorService, dependencies.store, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  const adminAnnouncementService = new AdminAnnouncementService(dependencies.store, dependencies.serviceOptions?.now, dependencies.announcementNotifier);
  securedRoutes.route('/admin', createAdminAnnouncementRoutes(adminAnnouncementService, dependencies.store, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  securedRoutes.route('/announcements', createUserAnnouncementRoutes(adminAnnouncementService, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  const adminRoleService = new AdminRoleService(dependencies.store);
  securedRoutes.route('/admin', createAdminRoleRoutes(adminRoleService, dependencies.store, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  securedRoutes.route('/auth', createConsentRoutes(dependencies.store, policyVersion, dependencies.serviceOptions?.now));
  securedRoutes.route('/', createVaultRoutes(dependencies.store, policyVersion, dependencies.serviceOptions?.now));
  securedRoutes.route('/', createMcpConfirmationRoutes(dependencies.store, policyVersion, dependencies.serviceOptions?.now));
  securedRoutes.route('/', createVaultKeyRoutes(dependencies.store, policyVersion));
  securedRoutes.route('/', createDeviceRoutes(dependencies.store, dependencies.serviceOptions?.now));
  // Billing: user routes behind JWT; the webhook route mounts on the
  // public root below, before securedRoutes, so Dodo's signature check —
  // not a user session — is the only credential.
  const billingService = new BillingService({
    store: dependencies.store,
    config,
    siteOrigin: dependencies.siteOrigin ?? dependencies.jwtKeys.issuer,
    now: dependencies.serviceOptions?.now,
  });
  securedRoutes.route('/billing', createBillingRoutes(billingService));
  const adminBillingService = new AdminBillingService(
    dependencies.store,
    billingService,
    config.appKey,
    dependencies.serviceOptions?.now,
  );
  securedRoutes.route('/admin', createAdminBillingRoutes(adminBillingService, dependencies.store, {
    allowInsecureHttp: dependencies.allowInsecureHttp ?? false,
  }));
  if (dependencies.protectedRoutes !== undefined) {
    securedRoutes.route('/', dependencies.protectedRoutes);
  }
  routes.route('/billing', createBillingWebhookRoutes(billingService));
  routes.route('/billing', createBillingPublicRoutes(billingService));
  routes.route('/', securedRoutes);

  const app = logger === undefined
    ? createApp(config, undefined, routes)
    : createApp(config, logger, routes);
  app.get('/.well-known/jwks.json', () => {
    return new Response(JSON.stringify(dependencies.jwtKeys.jwks), {
      headers: {
        'cache-control': 'public, max-age=300',
        'content-type': 'application/jwk-set+json; charset=utf-8',
      },
    });
  });
  const oauthService = new OAuthService(
    dependencies.store,
    dependencies.jwtKeys,
    dependencies.serviceOptions?.now,
  );
  app.route('/', createOAuthRoutes(oauthService, {
    issuer: dependencies.jwtKeys.issuer,
    jwtKeys: dependencies.jwtKeys,
    store: dependencies.store,
    now: dependencies.serviceOptions?.now,
  }));
  app.route('/', createMcpRoutes(
    dependencies.store,
    policyVersion,
    dependencies.jwtKeys,
    dependencies.serviceOptions?.now,
    createMcpQuotaGate(dependencies.store, dependencies.serviceOptions?.now),
  ));
  return app;
}
