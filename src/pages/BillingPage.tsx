import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import type { VaultClient, VaultIdentity } from '../client/contracts'
import { billingKeys, useBillingSubscription, useCancelBillingSubscription, useChangeBillingPlan, useCreateBillingCheckout } from '../features/billing/queries'

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value: string, language: string): string {
  return new Date(value).toLocaleDateString(language)
}

/** The four paid options shown for upgrade / plan change. Prices are display-only, from common.json. */
const PLAN_OPTIONS = [
  { planCode: 'pro', interval: 'month', priceKey: 'common:pricingProPrice' },
  { planCode: 'pro', interval: 'year', priceKey: 'common:pricingProYearly' },
  { planCode: 'cloud', interval: 'month', priceKey: 'common:pricingCloudPrice' },
  { planCode: 'cloud', interval: 'year', priceKey: 'common:pricingCloudYearly' },
] as const

export function BillingPage({ vaultClient }: { vaultClient: VaultClient; user: VaultIdentity; onNavigate: (path: string, replace?: boolean) => void }) {
  const { t, i18n } = useTranslation(['billing', 'common'])
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [cancelError, setCancelError] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [changeDialogOpen, setChangeDialogOpen] = useState(false)
  const [changeError, setChangeError] = useState(false)
  const [changed, setChanged] = useState(false)
  const [checkoutError, setCheckoutError] = useState(false)
  const [checkoutSuccess, setCheckoutSuccess] = useState(false)

  const { data, isLoading, error: queryError, refetch } = useBillingSubscription(vaultClient)
  const cancelMutation = useCancelBillingSubscription(vaultClient)
  const changeMutation = useChangeBillingPlan(vaultClient)
  const checkoutMutation = useCreateBillingCheckout(vaultClient)

  // `?checkout=success` shows a one-time success note, refetches the
  // subscription, then drops the param so a refresh does not repeat it.
  const checkoutHandledRef = useRef(false)
  useEffect(() => {
    if (checkoutHandledRef.current) return
    if (searchParams.get('checkout') !== 'success') return
    checkoutHandledRef.current = true
    setCheckoutSuccess(true)
    void queryClient.invalidateQueries({ queryKey: billingKeys.all })
    const next = new URLSearchParams(searchParams)
    next.delete('checkout')
    setSearchParams(next, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (queryError !== null) {
    return (
      <div className="w-full space-y-4 p-8 max-[760px]:p-4">
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-destructive" role="alert">{t('billing:plan.loadFailed')}</p>
            <Button variant="outline" type="button" onClick={() => void refetch()}>{t('billing:plan.retry')}</Button>
          </CardContent>
        </Card>
      </div>
    )
  }
  if (isLoading || data === undefined) {
    return (
      <div className="w-full space-y-4 p-8 max-[760px]:p-4">
        <p className="text-sm text-muted-foreground">{t('billing:plan.loading')}</p>
      </div>
    )
  }

  const { plan, subscription, usage, billingConfigured } = data
  const statusKey = subscription === null
    ? 'billing:plan.statusNone'
    : subscription.status === 'active' ? 'billing:plan.statusActive'
      : subscription.status === 'past_due' ? 'billing:plan.statusPastDue'
        : subscription.status === 'expired' ? 'billing:plan.statusExpired'
          : 'billing:plan.statusFailed'
  // Heuristic: the server does not return the current billing interval,
  // so a period of 300 days or more is treated as yearly, shorter as monthly.
  const currentInterval: 'month' | 'year' | null = subscription === null
    ? null
    : (new Date(subscription.currentPeriodEnd).getTime() - new Date(subscription.currentPeriodStart).getTime()) >= 300 * 24 * 60 * 60 * 1000 ? 'year' : 'month'
  const canBuy = billingConfigured && subscription === null
  const canChange = subscription !== null && subscription.provider !== 'gift'

  const startCheckout = async (planCode: 'pro' | 'cloud', interval: 'month' | 'year') => {
    setCheckoutError(false)
    try {
      const { checkoutUrl } = await checkoutMutation.mutateAsync({ planCode, interval })
      window.location.href = checkoutUrl
    } catch {
      setCheckoutError(true)
    }
  }

  const changePlan = async (planCode: 'pro' | 'cloud', interval: 'month' | 'year') => {
    setChangeError(false)
    setChanged(false)
    try {
      await changeMutation.mutateAsync({ planCode, interval })
      setChanged(true)
    } catch {
      setChangeError(true)
    }
  }

  const confirmCancel = async () => {
    setCancelError(false)
    try {
      await cancelMutation.mutateAsync()
      setCancelDialogOpen(false)
      setCancelled(true)
    } catch {
      setCancelError(true)
    }
  }

  const planOption = (option: typeof PLAN_OPTIONS[number], action: 'checkout' | 'change') => {
    const isCurrent = action === 'change' && subscription !== null && subscription.planCode === option.planCode && currentInterval === option.interval
    const busy = action === 'checkout' ? checkoutMutation.isPending : changeMutation.isPending
    return (
      <div key={`${option.planCode}-${option.interval}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
        <div>
          <p className="text-sm font-semibold">{option.planCode === 'pro' ? 'Pro' : 'Cloud'} · {t(option.interval === 'month' ? 'billing:plan.month' : 'billing:plan.year')}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{t(option.priceKey)}</p>
        </div>
        {isCurrent ? (
          <Badge variant="secondary">{t('billing:plan.current')}</Badge>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => { if (action === 'checkout') void startCheckout(option.planCode, option.interval); else void changePlan(option.planCode, option.interval) }}
          >
            {action === 'checkout' ? t(option.planCode === 'pro' ? 'common:pricingProCta' : 'common:pricingCloudCta') : t('billing:plan.change')}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="w-full space-y-4 p-8 max-[760px]:p-4">
      <h1 className="text-3xl font-bold tracking-tight">{t('billing:title')}</h1>
      {checkoutSuccess ? (
        <Alert>
          <AlertDescription>
            {t('billing:checkout.success')} {t('billing:checkout.successNote')}
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <span className="text-sm text-muted-foreground">{t('billing:plan.subscription')}</span>
            {canChange ? (
              <Button type="button" className="bg-foreground text-background hover:bg-foreground/90" onClick={() => { setChangeError(false); setChanged(false); setChangeDialogOpen(true) }}>
                {t('billing:plan.changeTitle')}
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div>
            <p className="text-sm text-muted-foreground">{plan.name} Plan</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-3xl font-bold tracking-tight">
              {plan.name}
              <Badge variant="secondary">{t(statusKey)}</Badge>
            </p>
          </div>
          {subscription !== null ? (
            <p className="text-sm text-muted-foreground">
              {subscription.status === 'expired'
                ? t('billing:plan.expiresOn', { date: formatDate(subscription.currentPeriodEnd, i18n.language) })
                : t('billing:plan.renewsOn', { date: formatDate(subscription.currentPeriodEnd, i18n.language) })}
            </p>
          ) : null}
          {subscription !== null && subscription.cancelAtPeriodEnd ? (
            <p className="text-sm text-muted-foreground">{t('billing:plan.cancelAtPeriodEnd')}</p>
          ) : null}
          <p className="text-sm text-muted-foreground">{t('billing:plan.storageUsed', { used: formatBytes(usage.storageUsedBytes), limit: formatBytes(plan.storageLimitBytes) })}</p>
          <p className="text-sm text-muted-foreground">
            {plan.mcpMonthlyLimit === null ? t('billing:plan.mcpUnlimited') : t('billing:plan.mcpUsed', { used: usage.mcpUsed, limit: plan.mcpMonthlyLimit })}
          </p>
          {!billingConfigured ? (
            <>
              <p className="text-sm text-muted-foreground">{t('billing:plan.freeNote')}</p>
              <p className="text-sm text-muted-foreground">{t('billing:plan.noProvider')}</p>
            </>
          ) : null}
          {cancelled ? <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400" role="status">{t('billing:plan.cancelled')}</p> : null}
          {subscription !== null && !subscription.cancelAtPeriodEnd ? (
            <div>
              <Button variant="ghost" type="button" className="w-fit px-0 text-destructive hover:text-destructive" onClick={() => { setCancelError(false); setCancelDialogOpen(true) }}>
                {t('billing:plan.cancel')}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {canBuy ? (
        <Card>
          <CardHeader>
            <CardTitle>{t('billing:plan.buyTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            {PLAN_OPTIONS.map((option) => planOption(option, 'checkout'))}
            {checkoutError ? <p className="text-sm font-medium text-destructive" role="alert">{t('billing:plan.checkoutFailed')}</p> : null}
          </CardContent>
        </Card>
      ) : null}

      <Dialog open={changeDialogOpen} onOpenChange={setChangeDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('billing:plan.changeTitle')}</DialogTitle>
            <DialogDescription>{t('billing:plan.changeDesc')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {PLAN_OPTIONS.map((option) => planOption(option, 'change'))}
            {changed ? <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400" role="status">{t('billing:plan.changed')}</p> : null}
            {changeError ? <p className="text-sm font-medium text-destructive" role="alert">{t('billing:plan.changeFailed')}</p> : null}
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={cancelDialogOpen} onOpenChange={(open) => { if (!open) setCancelDialogOpen(false) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('billing:plan.cancelConfirmTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('billing:plan.cancelConfirmDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          {cancelError ? <p className="text-sm font-medium text-destructive" role="alert">{t('billing:plan.cancelFailed')}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelMutation.isPending}>{t('common:cancel')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={cancelMutation.isPending} onClick={(event) => { event.preventDefault(); void confirmCancel() }}>
              {t('billing:plan.cancel')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
