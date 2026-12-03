import { QueryClient } from '@tanstack/react-query'

/**
 * Shared React Query client for server state (data fetched from the API).
 *
 * Cache behaviour, tuned for the admin console:
 * - staleTime 30s: data fetched within the last 30s is treated as fresh, so
 *   revisiting a section shows the cached data with no background refetch.
 * - gcTime 5min: unused cache entries are kept for 5 minutes, so navigating
 *   away and back within that window still renders instantly.
 * - After staleTime, a revisit renders the cached data immediately and
 *   refetches in the background (stale-while-revalidate), so the user never
 *   sees a loading spinner for data that was already loaded once.
 * - refetchOnWindowFocus is off: switching back to the browser tab does not
 *   trigger a refetch (and its loading state) on its own.
 *
 * Client/UI state (selected section, dialogs, drafts) is NOT stored here;
 * it stays in React useState. Vault keys (DEK/KEK) never enter this cache.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})
