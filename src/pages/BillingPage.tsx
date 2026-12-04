import { useEffect, useMemo, useRef, useState } from 'react'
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
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import type { VaultClient, VaultIdentity } from '../client/contracts'
import { VaultApiError } from '../client/http-vault-client'
import { TablePagination } from '../features/admin/table-pagination'
import { billingKeys, useBillingPayments, useBillingSubscription, useCancelBillingSubscription, useChangeBillingPlan, useCreateBillingCheckout, useRedeemGiftCode } from '../features/billing/queries'

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function formatAmount(amountCents: number): string {
  const dollars = amountCents / 100
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`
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
  const [giftCode, setGiftCode] = useState('')
  const [giftPrefilled, setGiftPrefilled] = useState(false)
  const [giftMessage, setGiftMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [cursorStack, setCursorStack] = useState<(string | null)[]>([null])

  const { data, isLoading, error: queryError, refetch } = useBillingSubscription(vaultClient)
  const paymentsQuery = useMemo(() => ({
    cursor: cursorStack[cursorStack.length - 1] ?? null,
    limit: 100,
  }), [cursorStack])
  const { data: paymentsPage, isLoading: paymentsLoading } = useBillingPayments(vaultClient, paymentsQuery.cursor, paymentsQuery.limit)
  const cancelMutation = useCancelBillingSubscription(vaultClient)
  const changeMutation = useChangeBillingPlan(vaultClient)
  const checkoutMutation = useCreateBillingCheckout(vaultClient)
  const redeemMutation = useRedeemGiftCode(vaultClient)

  // `?gift=CODE` fills the redeem box (never auto-submits) and shows a hint.
  useEffect(() => {
    const code = searchParams.get('gift')
    if (code) {
      setGiftCode(code)
      setGiftPrefilled(true)
    }
    // Only on mount: the user may edit the box afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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

  const redeem = async () => {
    const code = giftCode.trim()
    if (!code) return
    setGiftMessage(null)
    try {
      const redeemed = await redeemMutation.mutateAsync(code)
      const planName = redeemed.planCode.charAt(0).toUpperCase() + redeemed.planCode.slice(1)
      setGiftMessage({ text: t('billing:gift.redeemed', { plan: planName }), error: false })
      setGiftCode('')
    } catch (error) {
      const code = error instanceof VaultApiError ? error.code : null
      const key = code === 'gift_code_invalid' ? 'billing:gift.invalid'
        : code === 'gift_code_expired' ? 'billing:gift.expired'
          : code === 'already_subscribed' ? 'billing:gift.alreadySubscribed'
            : 'billing:gift.failed'
      setGiftMessage({ text: t(key), error: true })
    }
  }

  const nextPage = () => {
    if (!paymentsPage?.hasMore || !paymentsPage.nextCursor) return
    setCursorStack((stack) => [...stack, paymentsPage.nextCursor as string])
  }
  const previousPage = () => {
    if (cursorStack.length < 2) return
    setCursorStack((stack) => stack.slice(0, -1))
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
      {checkoutSuccess ? (
        <Alert>
          <AlertDescription>
            {t('billing:checkout.success')} {t('billing:checkout.successNote')}
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t('billing:plan.title')}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[15px] font-semibold">{plan.name}</span>
            <Badge variant="secondary">{t(statusKey)}</Badge>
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
          {(canChange || (subscription !== null && !subscription.cancelAtPeriodEnd)) ? (
            <div className="flex flex-wrap gap-2">
              {canChange ? (
                <Button variant="outline" type="button" onClick={() => { setChangeError(false); setChanged(false); setChangeDialogOpen(true) }}>
                  {t('billing:plan.changeTitle')}
                </Button>
              ) : null}
              {subscription !== null && !subscription.cancelAtPeriodEnd ? (
                <Button variant="outline" type="button" onClick={() => { setCancelError(false); setCancelDialogOpen(true) }}>
                  {t('billing:plan.cancel')}
                </Button>
              ) : null}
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

      <Card>
        <CardHeader>
          <CardTitle>{t('billing:payments.title')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {paymentsLoading && paymentsPage === undefined ? (
            <p className="text-sm text-muted-foreground">{t('billing:plan.loading')}</p>
          ) : paymentsPage !== undefined && paymentsPage.payments.length > 0 ? (
            <div className="overflow-x-auto">
              <Table className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('billing:payments.amount')}</TableHead>
                    <TableHead scope="col">{t('billing:payments.date')}</TableHead>
                    <TableHead scope="col">{t('billing:payments.status')}</TableHead>
                    <TableHead scope="col">{t('billing:payments.chargeType')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paymentsPage.payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatAmount(payment.amountCents)}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{payment.paidAt ? formatDate(payment.paidAt, i18n.language) : '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                        {t(payment.status === 'succeeded' ? 'billing:payments.statusSucceeded' : payment.status === 'failed' ? 'billing:payments.statusFailed' : payment.status === 'refunded' ? 'billing:payments.statusRefunded' : 'billing:payments.statusProcessing')}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                        {t(payment.chargeType === 'new' ? 'billing:payments.chargeNew' : payment.chargeType === 'renewal' ? 'billing:payments.chargeRenewal' : 'billing:payments.chargePlanChange')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('billing:payments.empty')}</p>
          )}
        </CardContent>
      </Card>
      <TablePagination
        totalText={paymentsPage === undefined ? null : ''}
        page={cursorStack.length}
        hasMore={paymentsPage?.hasMore ?? false}
        hasPrevious={cursorStack.length >= 2}
        loading={paymentsLoading}
        onPrevious={previousPage}
        onNext={nextPage}
      />

      <Card>
        <CardHeader>
          <CardTitle>{t('billing:gift.title')}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <p className="text-sm text-muted-foreground">{t('billing:gift.desc')}</p>
          <div className="grid gap-1.5">
            <Label htmlFor="gift-code">{t('billing:gift.codeLabel')}</Label>
            <Input id="gift-code" type="text" autoComplete="off" placeholder={t('billing:gift.codePlaceholder')} value={giftCode} onChange={(event) => setGiftCode(event.target.value)} disabled={redeemMutation.isPending} />
          </div>
          {giftPrefilled ? <p className="text-xs text-muted-foreground">{t('billing:gift.desc')}</p> : null}
          <div>
            <Button type="button" onClick={() => void redeem()} disabled={redeemMutation.isPending || giftCode.trim() === ''}>
              {t('billing:gift.redeem')}
            </Button>
          </div>
          {giftMessage ? (
            <p className={giftMessage.error ? 'text-sm font-medium text-destructive' : 'text-sm font-medium text-emerald-600 dark:text-emerald-400'} role={giftMessage.error ? 'alert' : 'status'}>
              {giftMessage.text}
            </p>
          ) : null}
        </CardContent>
      </Card>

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
