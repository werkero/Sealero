import type {
  AdminSecurityAlertQuery,
  AdminSecurityDeviceQuery,
  AdminSecurityLoginQuery,
  AdminSecurityReadStore,
} from './types.js';

/**
 * Admin security center (System Design §5.2). Phase 1 is read-only and
 * derives everything from existing tables: refresh-token reuse alerts from
 * `refresh_tokens.reuse_alerted_at`, login activity from `login_logs`, and
 * active devices from `devices`. Disposal reuses the existing user/device
 * endpoints (disable user, revoke device); no new table or permission.
 */
export class AdminSecurityService {
  constructor(
    private readonly store: AdminSecurityReadStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  getOverview() {
    return this.store.getSecurityOverview(this.now());
  }

  getTrend(days: number) {
    return this.store.getSecurityTrend(this.now(), days);
  }

  listAlerts(query: AdminSecurityAlertQuery) {
    return this.store.listReuseAlerts(query);
  }

  listLogins(query: AdminSecurityLoginQuery) {
    return this.store.listSecurityLogins(query);
  }

  listDevices(query: AdminSecurityDeviceQuery) {
    return this.store.listSecurityDevices(query);
  }
}
