import { useMutation, useQuery, useQueryClient, type QueryClient, type UseQueryOptions } from '@tanstack/react-query'
import type {
  AdminAnnouncementListQuery,
  AdminAuditListQuery,
  AdminBillingGiftCodeListQuery,
  AdminBillingGiftCodesCreateInput,
  AdminBillingPaymentListQuery,
  AdminBillingPlanPriceCreateInput,
  AdminBillingProviderCreateInput,
  AdminBillingProviderUpdateInput,
  AdminBillingSubscriptionListQuery,
  AdminClient,
  AdminErrorLogListQuery,
  AdminJobRunListQuery,
  AdminSecurityAlertListQuery,
  AdminSecurityDeviceListQuery,
  AdminSecurityLoginListQuery,
  AdminUserListQuery,
} from '../../client/admin'
import type {
  AdminAnnouncementCreateInput,
  AdminAnnouncementUpdateInput,
  AdminRoleCreateInput,
  AdminRoleUpdateInput,
  AdminSettingsUpdate,
} from './contract'

/**
 * React Query layer for the admin console (System Design §5.2).
 *
 * Why this file exists: every admin section used to fetch in `useEffect` on
 * mount and show a loading spinner, so navigating away and back always
 * re-fetched. These hooks cache by query key instead: a revisit renders the
 * cached data immediately and refetches in the background (see
 * `src/query-client.ts` for staleTime/gcTime).
 *
 * Rules:
 * - Server data lives ONLY here (in the query cache). Do not copy it into
 *   useState or Zustand; components read `data` straight from the hook.
 * - Query keys are the cache identity: same key = same cached entry. List
 *   queries include their filter/cursor so each page/filter is cached
 *   separately.
 * - Mutations invalidate by key prefix (e.g. `['admin', 'users']` covers
 *   the user list and every user detail), so the next render refetches.
 * - The `signal` React Query passes to queryFn is forwarded to the
 *   adminClient call, so unmounting aborts the in-flight request.
 * - `prefetchAdminSection` warms the cache before a section is opened
 *   (sidebar hover, and an idle warm-up of the common sections after the
 *   console mounts), so a first open renders from the cache instead of
 *   showing a loading state. A cold first open still fetches — the
 *   skeletons in `./skeletons` cover that wait.
 */

export const adminKeys = {
  all: ['admin'] as const,
  myPermissions: () => [...adminKeys.all, 'me', 'permissions'] as const,
  overview: () => [...adminKeys.all, 'overview'] as const,
  overviewTrend: (days: number) => [...adminKeys.all, 'overview', 'trend', days] as const,
  users: () => [...adminKeys.all, 'users'] as const,
  userList: (query: AdminUserListQuery) => [...adminKeys.users(), 'list', query] as const,
  userDetail: (userId: string, loginCursor: string | null = null, loginLimit = 10) =>
    [...adminKeys.users(), 'detail', userId, loginCursor, loginLimit] as const,
  roles: () => [...adminKeys.all, 'roles'] as const,
  permissions: () => [...adminKeys.all, 'permissions'] as const,
  roleUsers: (roleId: string, cursor: string | null = null, limit = 100) =>
    [...adminKeys.roles(), roleId, 'users', cursor, limit] as const,
  settings: () => [...adminKeys.all, 'settings'] as const,
  audit: () => [...adminKeys.all, 'audit'] as const,
  auditList: (query: AdminAuditListQuery) => [...adminKeys.audit(), 'list', query] as const,
  security: () => [...adminKeys.all, 'security'] as const,
  securityOverview: () => [...adminKeys.security(), 'overview'] as const,
  securityTrend: (days: number) => [...adminKeys.security(), 'trend', days] as const,
  securityAlerts: (query: AdminSecurityAlertListQuery) => [...adminKeys.security(), 'alerts', query] as const,
  securityLogins: (query: AdminSecurityLoginListQuery) => [...adminKeys.security(), 'logins', query] as const,
  securityDevices: (query: AdminSecurityDeviceListQuery) => [...adminKeys.security(), 'devices', query] as const,
  health: () => [...adminKeys.all, 'health'] as const,
  jobs: () => [...adminKeys.all, 'jobs'] as const,
  jobRuns: (jobName: string, query: AdminJobRunListQuery) => [...adminKeys.jobs(), jobName, 'runs', query] as const,
  errors: () => [...adminKeys.all, 'errors'] as const,
  errorList: (query: AdminErrorLogListQuery) => [...adminKeys.errors(), 'list', query] as const,
  errorDetail: (id: string) => [...adminKeys.errors(), 'detail', id] as const,
  announcements: () => [...adminKeys.all, 'announcements'] as const,
  announcementList: (query: AdminAnnouncementListQuery) => [...adminKeys.announcements(), 'list', query] as const,
  announcementDetail: (id: string) => [...adminKeys.announcements(), 'detail', id] as const,
  billing: () => [...adminKeys.all, 'billing'] as const,
  billingSubscriptions: (query: AdminBillingSubscriptionListQuery) => [...adminKeys.billing(), 'subscriptions', 'list', query] as const,
  billingPayments: (query: AdminBillingPaymentListQuery) => [...adminKeys.billing(), 'payments', 'list', query] as const,
  billingPlanPrices: () => [...adminKeys.billing(), 'plan-prices'] as const,
  billingProviders: () => [...adminKeys.billing(), 'providers'] as const,
  billingDodoProducts: () => [...adminKeys.billing(), 'dodo-products'] as const,
  billingGiftCodes: (query: AdminBillingGiftCodeListQuery) => [...adminKeys.billing(), 'gift-codes', 'list', query] as const,
}

type QueryOptions<T> = Omit<UseQueryOptions<T, Error>, 'queryKey' | 'queryFn'>

export type AdminSection =
  | 'overview'
  | 'users'
  | 'roles'
  | 'settings'
  | 'audit'
  | 'security'
  | 'health'
  | 'errors'
  | 'announcements'
  | 'billing'

/**
 * Prefetch the queries a section reads on its first mount, so opening it
 * renders from the cache instead of showing a loading state.
 *
 * The query objects below must match the components' default (first-mount)
 * queries exactly — same key = same cache entry. `prefetchQuery` is a
 * no-op when the entry is fresh (30s staleTime), so repeated hovers and
 * the mount warm-up never refetch. A failed prefetch is swallowed: it
 * leaves no data, and the section fetches normally when opened.
 */
export function prefetchAdminSection(
  queryClient: QueryClient,
  adminClient: AdminClient,
  section: AdminSection,
): void {
  const prefetch = <T>(queryKey: readonly unknown[], queryFn: (signal?: AbortSignal) => Promise<T>) => {
    void queryClient.prefetchQuery({ queryKey, queryFn: ({ signal }) => queryFn(signal) }).catch(() => undefined)
  }
  switch (section) {
    case 'overview':
      prefetch(adminKeys.overview(), (signal) => adminClient.getOverview(signal))
      prefetch(adminKeys.overviewTrend(14), (signal) => adminClient.getOverviewTrend(14, signal))
      break
    case 'users': {
      const query: AdminUserListQuery = {
        search: undefined,
        status: 'all',
        verified: 'all',
        role: 'all',
        cursor: null,
        limit: 100,
      }
      prefetch(adminKeys.userList(query), (signal) => adminClient.listUsers(query, signal))
      break
    }
    case 'roles':
      prefetch(adminKeys.roles(), (signal) => adminClient.listRoles(signal))
      prefetch(adminKeys.permissions(), (signal) => adminClient.listPermissions(signal))
      break
    case 'settings':
      prefetch(adminKeys.settings(), (signal) => adminClient.getSettings(signal))
      break
    case 'audit': {
      const query: AdminAuditListQuery = {
        actorUserId: undefined,
        targetUserId: undefined,
        action: undefined,
        from: undefined,
        to: undefined,
        cursor: null,
        limit: 100,
      }
      prefetch(adminKeys.auditList(query), (signal) => adminClient.listAudit(query, signal))
      break
    }
    case 'security': {
      prefetch(adminKeys.securityOverview(), (signal) => adminClient.getSecurityOverview(signal))
      prefetch(adminKeys.securityTrend(14), (signal) => adminClient.getSecurityTrend(14, signal))
      const alertsQuery: AdminSecurityAlertListQuery = { cursor: null, limit: 100 }
      prefetch(adminKeys.securityAlerts(alertsQuery), (signal) => adminClient.listSecurityAlerts(alertsQuery, signal))
      const loginsQuery: AdminSecurityLoginListQuery = {
        search: undefined,
        result: 'all',
        from: undefined,
        to: undefined,
        cursor: null,
        limit: 100,
      }
      prefetch(adminKeys.securityLogins(loginsQuery), (signal) => adminClient.listSecurityLogins(loginsQuery, signal))
      const devicesQuery: AdminSecurityDeviceListQuery = { search: undefined, cursor: null, limit: 100 }
      prefetch(adminKeys.securityDevices(devicesQuery), (signal) =>
        adminClient.listSecurityDevices(devicesQuery, signal),
      )
      break
    }
    case 'health':
      prefetch(adminKeys.health(), (signal) => adminClient.getHealth(signal))
      prefetch(adminKeys.jobs(), (signal) => adminClient.listJobs(signal))
      break
    case 'errors': {
      const query: AdminErrorLogListQuery = { status: 'all', level: 'all', search: null, cursor: null, limit: 100 }
      prefetch(adminKeys.errorList(query), (signal) => adminClient.listErrorLogs(query, signal))
      break
    }
    case 'announcements': {
      const query: AdminAnnouncementListQuery = { status: 'all', cursor: null, limit: 100 }
      prefetch(adminKeys.announcementList(query), (signal) => adminClient.listAnnouncements(query, signal))
      break
    }
    case 'billing': {
      const query: AdminBillingSubscriptionListQuery = { status: 'all', plan: 'all', provider: 'all', cursor: null, limit: 100 }
      prefetch(adminKeys.billingSubscriptions(query), (signal) => adminClient.listBillingSubscriptions(query, signal))
      break
    }
  }
}

export function useMyPermissions(adminClient: AdminClient, options?: QueryOptions<{ permissions: readonly string[] }>) {
  return useQuery({
    queryKey: adminKeys.myPermissions(),
    queryFn: ({ signal }) => adminClient.getMyPermissions(signal),
    ...options,
  })
}

export function useOverview(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['getOverview']>>>) {
  return useQuery({
    queryKey: adminKeys.overview(),
    queryFn: ({ signal }) => adminClient.getOverview(signal),
    ...options,
  })
}

export function useOverviewTrend(adminClient: AdminClient, days: number, options?: QueryOptions<Awaited<ReturnType<AdminClient['getOverviewTrend']>>>) {
  return useQuery({
    queryKey: adminKeys.overviewTrend(days),
    queryFn: ({ signal }) => adminClient.getOverviewTrend(days, signal),
    ...options,
  })
}

export function useUserList(adminClient: AdminClient, query: AdminUserListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listUsers']>>>) {
  return useQuery({
    queryKey: adminKeys.userList(query),
    queryFn: ({ signal }) => adminClient.listUsers(query, signal),
    ...options,
  })
}

export function useUserDetail(
  adminClient: AdminClient,
  userId: string | null,
  loginCursor: string | null = null,
  loginLimit = 10,
  options?: QueryOptions<Awaited<ReturnType<AdminClient['getUserDetail']>>>,
) {
  return useQuery({
    queryKey: adminKeys.userDetail(userId ?? '', loginCursor, loginLimit),
    queryFn: ({ signal }) => adminClient.getUserDetail(userId as string, loginCursor, loginLimit, signal),
    enabled: userId !== null,
    ...options,
  })
}

export function useRoles(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['listRoles']>>>) {
  return useQuery({
    queryKey: adminKeys.roles(),
    queryFn: ({ signal }) => adminClient.listRoles(signal),
    ...options,
  })
}

export function usePermissions(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['listPermissions']>>>) {
  return useQuery({
    queryKey: adminKeys.permissions(),
    queryFn: ({ signal }) => adminClient.listPermissions(signal),
    ...options,
  })
}

export function useRoleUsers(
  adminClient: AdminClient,
  roleId: string | null,
  cursor: string | null = null,
  limit = 100,
  options?: QueryOptions<Awaited<ReturnType<AdminClient['listRoleUsers']>>>,
) {
  return useQuery({
    queryKey: adminKeys.roleUsers(roleId ?? '', cursor, limit),
    queryFn: ({ signal }) => adminClient.listRoleUsers(roleId as string, cursor, limit, signal),
    enabled: roleId !== null,
    ...options,
  })
}

export function useSettings(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['getSettings']>>>) {
  return useQuery({
    queryKey: adminKeys.settings(),
    queryFn: ({ signal }) => adminClient.getSettings(signal),
    ...options,
  })
}

export function useAuditList(adminClient: AdminClient, query: AdminAuditListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listAudit']>>>) {
  return useQuery({
    queryKey: adminKeys.auditList(query),
    queryFn: ({ signal }) => adminClient.listAudit(query, signal),
    ...options,
  })
}

export function useSecurityOverview(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['getSecurityOverview']>>>) {
  return useQuery({
    queryKey: adminKeys.securityOverview(),
    queryFn: ({ signal }) => adminClient.getSecurityOverview(signal),
    ...options,
  })
}

export function useSecurityTrend(adminClient: AdminClient, days: number, options?: QueryOptions<Awaited<ReturnType<AdminClient['getSecurityTrend']>>>) {
  return useQuery({
    queryKey: adminKeys.securityTrend(days),
    queryFn: ({ signal }) => adminClient.getSecurityTrend(days, signal),
    ...options,
  })
}

export function useSecurityAlerts(adminClient: AdminClient, query: AdminSecurityAlertListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listSecurityAlerts']>>>) {
  return useQuery({
    queryKey: adminKeys.securityAlerts(query),
    queryFn: ({ signal }) => adminClient.listSecurityAlerts(query, signal),
    ...options,
  })
}

export function useSecurityLogins(adminClient: AdminClient, query: AdminSecurityLoginListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listSecurityLogins']>>>) {
  return useQuery({
    queryKey: adminKeys.securityLogins(query),
    queryFn: ({ signal }) => adminClient.listSecurityLogins(query, signal),
    ...options,
  })
}

export function useSecurityDevices(adminClient: AdminClient, query: AdminSecurityDeviceListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listSecurityDevices']>>>) {
  return useQuery({
    queryKey: adminKeys.securityDevices(query),
    queryFn: ({ signal }) => adminClient.listSecurityDevices(query, signal),
    ...options,
  })
}

export function useHealth(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['getHealth']>>>) {
  return useQuery({
    queryKey: adminKeys.health(),
    queryFn: ({ signal }) => adminClient.getHealth(signal),
    ...options,
  })
}

export function useJobs(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['listJobs']>>>) {
  return useQuery({
    queryKey: adminKeys.jobs(),
    queryFn: ({ signal }) => adminClient.listJobs(signal),
    ...options,
  })
}

export function useJobRuns(adminClient: AdminClient, jobName: string | null, query: AdminJobRunListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listJobRuns']>>>) {
  return useQuery({
    queryKey: adminKeys.jobRuns(jobName ?? '', query),
    queryFn: ({ signal }) => adminClient.listJobRuns(jobName as string, query, signal),
    enabled: jobName !== null,
    ...options,
  })
}

export function useErrorList(adminClient: AdminClient, query: AdminErrorLogListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listErrorLogs']>>>) {
  return useQuery({
    queryKey: adminKeys.errorList(query),
    queryFn: ({ signal }) => adminClient.listErrorLogs(query, signal),
    ...options,
  })
}

export function useErrorDetail(adminClient: AdminClient, id: string | null, options?: QueryOptions<Awaited<ReturnType<AdminClient['getErrorLog']>>>) {
  return useQuery({
    queryKey: adminKeys.errorDetail(id ?? ''),
    queryFn: ({ signal }) => adminClient.getErrorLog(id as string, signal),
    enabled: id !== null,
    ...options,
  })
}

export function useAnnouncementList(adminClient: AdminClient, query: AdminAnnouncementListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listAnnouncements']>>>) {
  return useQuery({
    queryKey: adminKeys.announcementList(query),
    queryFn: ({ signal }) => adminClient.listAnnouncements(query, signal),
    ...options,
  })
}

export function useAnnouncementDetail(adminClient: AdminClient, id: string | null, options?: QueryOptions<Awaited<ReturnType<AdminClient['getAnnouncement']>>>) {
  return useQuery({
    queryKey: adminKeys.announcementDetail(id ?? ''),
    queryFn: ({ signal }) => adminClient.getAnnouncement(id as string, signal),
    enabled: id !== null,
    ...options,
  })
}

export function useBillingSubscriptions(adminClient: AdminClient, query: AdminBillingSubscriptionListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listBillingSubscriptions']>>>) {
  return useQuery({
    queryKey: adminKeys.billingSubscriptions(query),
    queryFn: ({ signal }) => adminClient.listBillingSubscriptions(query, signal),
    ...options,
  })
}

export function useBillingPayments(adminClient: AdminClient, query: AdminBillingPaymentListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listBillingPayments']>>>) {
  return useQuery({
    queryKey: adminKeys.billingPayments(query),
    queryFn: ({ signal }) => adminClient.listBillingPayments(query, signal),
    ...options,
  })
}

export function useBillingPlanPrices(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['listBillingPlanPrices']>>>) {
  return useQuery({
    queryKey: adminKeys.billingPlanPrices(),
    queryFn: ({ signal }) => adminClient.listBillingPlanPrices(signal),
    ...options,
  })
}

export function useBillingProviders(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['listBillingProviders']>>>) {
  return useQuery({
    queryKey: adminKeys.billingProviders(),
    queryFn: ({ signal }) => adminClient.listBillingProviders(signal),
    ...options,
  })
}

export function useBillingDodoProducts(adminClient: AdminClient, options?: QueryOptions<Awaited<ReturnType<AdminClient['listBillingDodoProducts']>>>) {
  return useQuery({
    queryKey: adminKeys.billingDodoProducts(),
    queryFn: ({ signal }) => adminClient.listBillingDodoProducts(signal),
    ...options,
  })
}

export function useBillingGiftCodes(adminClient: AdminClient, query: AdminBillingGiftCodeListQuery, options?: QueryOptions<Awaited<ReturnType<AdminClient['listBillingGiftCodes']>>>) {
  return useQuery({
    queryKey: adminKeys.billingGiftCodes(query),
    queryFn: ({ signal }) => adminClient.listBillingGiftCodes(query, signal),
    ...options,
  })
}

/** Invalidate every cached admin query (used after a mutation that can affect several sections). */
export function useInvalidateAdmin() {
  const queryClient = useQueryClient()
  return (prefix: readonly unknown[]) => queryClient.invalidateQueries({ queryKey: prefix })
}

/** --- Mutations (each invalidates the cache its write affects) --- */

export function useUpdateSettings(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (updates: AdminSettingsUpdate) => adminClient.updateSettings(updates),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.settings() })
    },
  })
}

export function useCreateRole(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: AdminRoleCreateInput) => adminClient.createRole(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
    },
  })
}

export function useUpdateRole(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ roleId, input }: { roleId: string; input: AdminRoleUpdateInput }) =>
      adminClient.updateRole(roleId, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
    },
  })
}

export function useDeleteRole(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (roleId: string) => adminClient.deleteRole(roleId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
    },
  })
}

export function useAssignRole(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ roleId, userId }: { roleId: string; userId: string }) => adminClient.assignRole(roleId, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
    },
  })
}

export function useRemoveRole(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ roleId, userId }: { roleId: string; userId: string }) => adminClient.removeRole(roleId, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
    },
  })
}

export function useDisableUser(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => adminClient.disableUser(userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.overview() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
    },
  })
}

export function useEnableUser(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => adminClient.enableUser(userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.overview() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
    },
  })
}

export function useDeleteUser(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, loginPassword }: { userId: string; loginPassword: string }) =>
      adminClient.deleteUser(userId, loginPassword),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.overview() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
    },
  })
}

export function useRevokeAllDevices(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, loginPassword }: { userId: string; loginPassword: string }) =>
      adminClient.revokeAllDevices(userId, loginPassword),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
    },
  })
}

export function useMakeAdmin(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => adminClient.makeAdmin(userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
    },
  })
}

export function useRemoveAdmin(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => adminClient.removeAdmin(userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.roles() })
    },
  })
}

export function useRevokeDevice(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (deviceId: string) => adminClient.revokeDevice(deviceId),
    onSuccess: () => {
      // A device revoke shows up in the user's detail (users) and in the
      // security devices list + overview (security), so both are invalidated.
      void queryClient.invalidateQueries({ queryKey: adminKeys.users() })
      void queryClient.invalidateQueries({ queryKey: adminKeys.security() })
    },
  })
}

export function useCreateAnnouncement(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: AdminAnnouncementCreateInput) => adminClient.createAnnouncement(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.announcements() })
    },
  })
}

export function useUpdateAnnouncement(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: AdminAnnouncementUpdateInput }) =>
      adminClient.updateAnnouncement(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.announcements() })
    },
  })
}

export function usePublishAnnouncement(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => adminClient.publishAnnouncement(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.announcements() })
    },
  })
}

export function useUnpublishAnnouncement(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => adminClient.unpublishAnnouncement(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.announcements() })
    },
  })
}

export function useArchiveAnnouncement(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => adminClient.archiveAnnouncement(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.announcements() })
    },
  })
}

export function useResolveErrorLog(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => adminClient.resolveErrorLog(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.errors() })
    },
  })
}

export function useReopenErrorLog(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => adminClient.reopenErrorLog(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.errors() })
    },
  })
}

export function useCreateBillingPlanPrice(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: AdminBillingPlanPriceCreateInput) => adminClient.createBillingPlanPrice(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.billingPlanPrices() })
    },
  })
}

export function useUpdateBillingPlanPrice(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { amount_cents: number } }) =>
      adminClient.updateBillingPlanPrice(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.billingPlanPrices() })
    },
  })
}

export function useUpdateBillingProvider(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ provider, mode, input }: { provider: string; mode: 'test' | 'live'; input: AdminBillingProviderUpdateInput }) =>
      adminClient.updateBillingProvider(provider, mode, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.billingProviders() })
    },
  })
}

export function useCreateBillingProvider(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: AdminBillingProviderCreateInput) => adminClient.createBillingProvider(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.billingProviders() })
    },
  })
}

export function useDeleteBillingProvider(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ provider, mode }: { provider: string; mode: 'test' | 'live' }) =>
      adminClient.deleteBillingProvider(provider, mode),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.billingProviders() })
    },
  })
}

export function useCreateBillingGiftCodes(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: AdminBillingGiftCodesCreateInput) => adminClient.createBillingGiftCodes(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...adminKeys.billing(), 'gift-codes'] })
    },
  })
}

export function useRevokeBillingGiftCode(adminClient: AdminClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => adminClient.revokeBillingGiftCode(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [...adminKeys.billing(), 'gift-codes'] })
    },
  })
}
