import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query'
import type { VaultClient } from '../../client/contracts'

/**
 * React Query layer for user billing (System Design §5.1).
 *
 * Same rules as the vault queries layer: server data lives ONLY here (in
 * the query cache), components read `data` straight from the hook, and
 * mutations invalidate by key prefix so the next render refetches. The
 * `signal` React Query passes to queryFn is forwarded to the client call,
 * so unmounting aborts the in-flight request.
 */

export const billingKeys = {
  all: ['billing'] as const,
  subscription: () => [...billingKeys.all, 'subscription'] as const,
  payments: (cursor: string | null, limit: number) => [...billingKeys.all, 'payments', cursor, limit] as const,
}

type QueryOptions<T> = Omit<UseQueryOptions<T, Error>, 'queryKey' | 'queryFn'>

export function useBillingSubscription(vaultClient: VaultClient, options?: QueryOptions<Awaited<ReturnType<VaultClient['getBillingSubscription']>>>) {
  return useQuery({
    queryKey: billingKeys.subscription(),
    queryFn: ({ signal }) => vaultClient.getBillingSubscription(signal),
    ...options,
  })
}

export function useBillingPayments(vaultClient: VaultClient, cursor: string | null, limit: number, options?: QueryOptions<Awaited<ReturnType<VaultClient['listBillingPayments']>>>) {
  return useQuery({
    queryKey: billingKeys.payments(cursor, limit),
    queryFn: ({ signal }) => vaultClient.listBillingPayments(cursor, limit, signal),
    ...options,
  })
}

/** --- Mutations (each invalidates the cache its write affects) --- */

export function useCancelBillingSubscription(vaultClient: VaultClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => vaultClient.cancelBillingSubscription(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: billingKeys.all })
    },
  })
}

export function useChangeBillingPlan(vaultClient: VaultClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { planCode: 'pro' | 'cloud'; interval: 'month' | 'year' }) => vaultClient.changeBillingPlan(input.planCode, input.interval),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: billingKeys.all })
    },
  })
}

export function useRedeemGiftCode(vaultClient: VaultClient) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (code: string) => vaultClient.redeemGiftCode(code),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: billingKeys.all })
    },
  })
}

export function useCreateBillingCheckout(vaultClient: VaultClient) {
  return useMutation({
    // No invalidation: a successful checkout navigates away to the
    // payment provider, so there is nothing to refetch here.
    mutationFn: (input: { planCode: 'pro' | 'cloud'; interval: 'month' | 'year' }) => vaultClient.createBillingCheckout(input.planCode, input.interval),
  })
}
