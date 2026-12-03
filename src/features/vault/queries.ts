import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query'
import type { VaultClient } from '../../client/contracts'
import type { NotificationPreferencesInput } from '../../client/types'
import type { McpConfirmationClient } from '../../client/mcp-confirmations'

/**
 * React Query layer for the vault (user-facing) sub-pages.
 *
 * Scope: only the sub-pages that fetch on every mount (devices, notification
 * preferences, announcements, MCP confirmations). The vault item list and
 * the opened item detail are NOT here: the list lives in the session hook
 * (`useVaultSession`, loaded once on unlock) and the detail decrypts from
 * the client's in-memory DTO cache, so both are already effectively cached.
 *
 * Cache boundary (security): these queries cache only account metadata
 * (devices, preferences, announcement lists, confirmation metadata) — none
 * of it is vault content. Vault items (ciphertext or plaintext), the DEK
 * and the KEK NEVER enter this cache; they stay in the session hook and
 * the client's in-memory stores.
 *
 * Rules (same as the admin queries layer):
 * - Server data lives ONLY here (in the query cache). Do not copy it into
 *   useState; components read `data` straight from the hook.
 * - Mutations invalidate by key prefix, so the next render refetches.
 * - The `signal` React Query passes to queryFn is forwarded to the client
 *   call, so unmounting aborts the in-flight request.
 */

export const vaultKeys = {
  all: ['vault'] as const,
  preferences: () => [...vaultKeys.all, 'preferences'] as const,
  devices: () => [...vaultKeys.all, 'devices'] as const,
  announcements: () => [...vaultKeys.all, 'announcements'] as const,
  unreadAnnouncements: () => [...vaultKeys.announcements(), 'unread'] as const,
  readAnnouncements: () => [...vaultKeys.announcements(), 'read'] as const,
  mcpConfirmations: () => [...vaultKeys.all, 'mcp', 'confirmations'] as const,
}

type QueryOptions<T> = Omit<UseQueryOptions<T, Error>, 'queryKey' | 'queryFn'>

export function useUserPreferences(vaultClient: VaultClient, options?: QueryOptions<Awaited<ReturnType<VaultClient['getUserPreferences']>>>) {
  return useQuery({
    queryKey: vaultKeys.preferences(),
    queryFn: ({ signal }) => vaultClient.getUserPreferences(signal),
    ...options,
  })
}

export function useDevices(vaultClient: VaultClient, options?: QueryOptions<Awaited<ReturnType<VaultClient['listDevices']>>>) {
  return useQuery({
    queryKey: vaultKeys.devices(),
    queryFn: ({ signal }) => vaultClient.listDevices(signal),
    ...options,
  })
}

export function useUnreadAnnouncements(vaultClient: VaultClient, options?: QueryOptions<Awaited<ReturnType<VaultClient['listUnreadAnnouncements']>>>) {
  return useQuery({
    queryKey: vaultKeys.unreadAnnouncements(),
    queryFn: ({ signal }) => vaultClient.listUnreadAnnouncements(signal),
    ...options,
  })
}

export function useReadAnnouncements(vaultClient: VaultClient, options?: QueryOptions<Awaited<ReturnType<VaultClient['listReadAnnouncements']>>>) {
  return useQuery({
    queryKey: vaultKeys.readAnnouncements(),
    queryFn: ({ signal }) => vaultClient.listReadAnnouncements(signal),
    ...options,
  })
}

export function useMcpConfirmations(client: McpConfirmationClient, options?: QueryOptions<Awaited<ReturnType<McpConfirmationClient['listConfirmations']>>>) {
  return useQuery({
    queryKey: vaultKeys.mcpConfirmations(),
    queryFn: ({ signal }) => client.listConfirmations(signal),
    ...options,
  })
}

/** --- Mutations (each invalidates the cache its write affects) --- */

export function useUpdateNotificationPreferences(vaultClient: VaultClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: NotificationPreferencesInput) => vaultClient.updateNotificationPreferences(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.preferences() })
    },
  })
}

export function useRevokeDevice(vaultClient: VaultClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (deviceId: string) => vaultClient.revokeDevice(deviceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.devices() })
    },
  })
}

export function useMarkAnnouncementRead(vaultClient: VaultClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (announcementId: string) => vaultClient.markAnnouncementRead(announcementId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.announcements() })
    },
  })
}

export function useApproveConfirmation(client: McpConfirmationClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (confirmationId: string) => client.approveConfirmation(confirmationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.mcpConfirmations() })
    },
  })
}

export function useDenyConfirmation(client: McpConfirmationClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (confirmationId: string) => client.denyConfirmation(confirmationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: vaultKeys.mcpConfirmations() })
    },
  })
}
