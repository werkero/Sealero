import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query'
import type {
  AdminAnnouncementListQuery,
  AdminAuditListQuery,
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
}

type QueryOptions<T> = Omit<UseQueryOptions<T, Error>, 'queryKey' | 'queryFn'>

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
