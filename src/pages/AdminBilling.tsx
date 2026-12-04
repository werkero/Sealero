import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import {
  AdminApiError,
  type AdminBillingGiftCodeListQuery,
  type AdminBillingPaymentListQuery,
  type AdminBillingSubscriptionListQuery,
  type AdminClient,
} from '../client/admin'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { Checkbox } from '../components/ui/checkbox'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import {
  ADMIN_BILLING_GIFT_CODE_FILTER_OPTIONS,
  ADMIN_BILLING_PAYMENT_FILTER_OPTIONS,
  ADMIN_BILLING_SUBSCRIPTION_FILTER_OPTIONS,
  type AdminBillingPlanPrice,
  type AdminBillingProvider,
} from '../features/admin/contract'
import {
  useBillingDodoProducts,
  useBillingGiftCodes,
  useBillingPayments,
  useBillingPlanPrices,
  useBillingProviders,
  useBillingSubscriptions,
  useCreateBillingGiftCodes,
  useCreateBillingPlanPrice,
  useRevokeBillingGiftCode,
  useUpdateBillingPlanPrice,
  useUpdateBillingProvider,
} from '../features/admin/queries'
import { PanelSkeleton, TableSkeletonRows } from '../features/admin/skeletons'
import { TablePagination } from '../features/admin/table-pagination'

function capitalize(value: string): string {
  return value === '' ? value : value.charAt(0).toUpperCase() + value.slice(1)
}

function formatMoney(amountCents: number): string {
  return `$${(amountCents / 100).toFixed(2)}`
}

function formatDate(value: string | null, language: string): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(language)
}

function formatDateTime(value: string | null, language: string): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(language)
}

/** Maps a failed admin request to display copy; the server code is kept so the cause stays visible. */
function errorText(error: unknown, fallback: string): string {
  if (error instanceof AdminApiError) {
    if (error.message && error.message !== error.code) return `${fallback} ${error.message}`
    return `${fallback} (${error.code})`
  }
  if (error instanceof Error && error.name === 'AbortError') return ''
  return fallback
}

type SubscriptionFilters = {
  status: 'all' | 'active' | 'past_due' | 'expired' | 'failed'
  plan: 'all' | 'free' | 'pro' | 'cloud'
  provider: 'all' | 'dodo' | 'gift'
}

const DEFAULT_SUBSCRIPTION_FILTERS: SubscriptionFilters = { status: 'all', plan: 'all', provider: 'all' }

function SubscriptionsTab({ adminClient }: { adminClient: AdminClient }) {
  const { t, i18n } = useTranslation(['billing', 'common'])
  const [draftFilters, setDraftFilters] = useState<SubscriptionFilters>(DEFAULT_SUBSCRIPTION_FILTERS)
  const [appliedFilters, setAppliedFilters] = useState<SubscriptionFilters>(DEFAULT_SUBSCRIPTION_FILTERS)
  const [cursorStack, setCursorStack] = useState<(string | null)[]>([null])

  // The list query is memoised so the query key is stable across renders;
  // each filter/cursor combination is cached separately, so paging back
  // renders the cached page instantly. This default query must match the
  // prefetch in `prefetchAdminSection` exactly, or the warmed cache is missed.
  const listQuery = useMemo<AdminBillingSubscriptionListQuery>(() => ({
    status: appliedFilters.status,
    plan: appliedFilters.plan,
    provider: appliedFilters.provider,
    cursor: cursorStack[cursorStack.length - 1] ?? null,
    limit: 100,
  }), [appliedFilters, cursorStack])
  const { data: list, isLoading: listLoading, error: listQueryError } = useBillingSubscriptions(adminClient, listQuery)
  const listError = listQueryError === null ? '' : errorText(listQueryError, t('admin.subscriptions.loadFailed'))

  const applyFilters = useCallback(() => {
    setAppliedFilters(draftFilters)
    setCursorStack([null])
  }, [draftFilters])

  const clearFilters = useCallback(() => {
    setDraftFilters(DEFAULT_SUBSCRIPTION_FILTERS)
    setAppliedFilters(DEFAULT_SUBSCRIPTION_FILTERS)
    setCursorStack([null])
  }, [])

  const nextPage = useCallback(() => {
    if (!list?.has_more || !list.next_cursor) return
    setCursorStack((stack) => [...stack, list.next_cursor as string])
  }, [list])

  const previousPage = useCallback(() => {
    if (cursorStack.length < 2) return
    setCursorStack((stack) => stack.slice(0, -1))
  }, [cursorStack.length])

  const statusLabel = (status: string): string => {
    switch (status) {
      case 'active': return t('plan.statusActive')
      case 'past_due': return t('plan.statusPastDue')
      case 'expired': return t('plan.statusExpired')
      case 'failed': return t('plan.statusFailed')
      default: return status
    }
  }

  return (
    <>
      {listError ? <Alert variant="destructive"><AlertDescription>{listError}</AlertDescription></Alert> : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Select value={draftFilters.status} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, status: value as SubscriptionFilters['status'] }))}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ADMIN_BILLING_SUBSCRIPTION_FILTER_OPTIONS.status.map((value) => (
              <SelectItem key={value} value={value}>{value === 'all' ? t('admin.subscriptions.filterAll') : statusLabel(value)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={draftFilters.plan} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, plan: value as SubscriptionFilters['plan'] }))}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ADMIN_BILLING_SUBSCRIPTION_FILTER_OPTIONS.plan.map((value) => (
              <SelectItem key={value} value={value}>{value === 'all' ? t('admin.subscriptions.filterAll') : capitalize(value)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={draftFilters.provider} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, provider: value as SubscriptionFilters['provider'] }))}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ADMIN_BILLING_SUBSCRIPTION_FILTER_OPTIONS.provider.map((value) => (
              <SelectItem key={value} value={value}>{value === 'all' ? t('admin.subscriptions.filterAll') : capitalize(value)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" disabled={listLoading} onClick={applyFilters}>{t('admin.subscriptions.applyFilters')}</Button>
        <Button type="button" disabled={listLoading} onClick={clearFilters} variant="ghost" size="icon" aria-label={t('admin.subscriptions.clearFilters')} className="text-destructive hover:text-destructive">
          <Trash2 size={16} aria-hidden="true" />
        </Button>
      </div>

      <Card className="mt-4">
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="text-center">{t('admin.subscriptions.user')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.subscriptions.plan')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.subscriptions.status')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.subscriptions.provider')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.subscriptions.period')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listLoading && list === undefined ? (
                  <TableSkeletonRows columns={5} />
                ) : list !== undefined && list.subscriptions.length > 0 ? list.subscriptions.map((subscription) => (
                  <TableRow key={subscription.id}>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{subscription.user_email}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-sm font-medium">{capitalize(subscription.plan_code)}</TableCell>
                    <TableCell className="px-2 py-3 text-center">
                      <Badge variant={subscription.status === 'active' ? 'secondary' : subscription.status === 'failed' ? 'destructive' : 'outline'}>{statusLabel(subscription.status)}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{capitalize(subscription.provider)}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">
                      {subscription.current_period_start === null && subscription.current_period_end === null
                        ? '—'
                        : `${formatDate(subscription.current_period_start, i18n.language)} – ${formatDate(subscription.current_period_end, i18n.language)}`}
                    </TableCell>
                  </TableRow>
                )) : (
                  <TableRow><TableCell colSpan={5} className="h-[92px] text-center text-xs text-muted-foreground">{t('admin.subscriptions.empty')}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      <TablePagination
        totalText={list === undefined ? null : t('admin.subscriptions.totalCount', { count: list.total_count })}
        page={cursorStack.length}
        hasMore={list?.has_more ?? false}
        hasPrevious={cursorStack.length >= 2}
        loading={listLoading}
        onPrevious={previousPage}
        onNext={nextPage}
      />
    </>
  )
}

type PaymentFilters = {
  status: 'all' | 'succeeded' | 'failed' | 'refunded' | 'processing'
  chargeType: 'all' | 'new' | 'renewal' | 'plan_change'
}

const DEFAULT_PAYMENT_FILTERS: PaymentFilters = { status: 'all', chargeType: 'all' }

function PaymentsTab({ adminClient }: { adminClient: AdminClient }) {
  const { t, i18n } = useTranslation(['billing', 'common'])
  const [draftFilters, setDraftFilters] = useState<PaymentFilters>(DEFAULT_PAYMENT_FILTERS)
  const [appliedFilters, setAppliedFilters] = useState<PaymentFilters>(DEFAULT_PAYMENT_FILTERS)
  const [cursorStack, setCursorStack] = useState<(string | null)[]>([null])

  const listQuery = useMemo<AdminBillingPaymentListQuery>(() => ({
    status: appliedFilters.status,
    chargeType: appliedFilters.chargeType,
    cursor: cursorStack[cursorStack.length - 1] ?? null,
    limit: 100,
  }), [appliedFilters, cursorStack])
  const { data: list, isLoading: listLoading, error: listQueryError } = useBillingPayments(adminClient, listQuery)
  const listError = listQueryError === null ? '' : errorText(listQueryError, t('admin.payments.loadFailed'))

  const applyFilters = useCallback(() => {
    setAppliedFilters(draftFilters)
    setCursorStack([null])
  }, [draftFilters])

  const clearFilters = useCallback(() => {
    setDraftFilters(DEFAULT_PAYMENT_FILTERS)
    setAppliedFilters(DEFAULT_PAYMENT_FILTERS)
    setCursorStack([null])
  }, [])

  const nextPage = useCallback(() => {
    if (!list?.has_more || !list.next_cursor) return
    setCursorStack((stack) => [...stack, list.next_cursor as string])
  }, [list])

  const previousPage = useCallback(() => {
    if (cursorStack.length < 2) return
    setCursorStack((stack) => stack.slice(0, -1))
  }, [cursorStack.length])

  const statusLabel = (status: string): string => {
    switch (status) {
      case 'succeeded': return t('payments.statusSucceeded')
      case 'failed': return t('payments.statusFailed')
      case 'refunded': return t('payments.statusRefunded')
      case 'processing': return t('payments.statusProcessing')
      default: return status
    }
  }

  const chargeLabel = (chargeType: string): string => {
    switch (chargeType) {
      case 'new': return t('payments.chargeNew')
      case 'renewal': return t('payments.chargeRenewal')
      case 'plan_change': return t('payments.chargePlanChange')
      default: return chargeType
    }
  }

  return (
    <>
      {listError ? <Alert variant="destructive"><AlertDescription>{listError}</AlertDescription></Alert> : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Select value={draftFilters.status} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, status: value as PaymentFilters['status'] }))}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ADMIN_BILLING_PAYMENT_FILTER_OPTIONS.status.map((value) => (
              <SelectItem key={value} value={value}>{value === 'all' ? t('admin.payments.filterAll') : statusLabel(value)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={draftFilters.chargeType} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, chargeType: value as PaymentFilters['chargeType'] }))}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ADMIN_BILLING_PAYMENT_FILTER_OPTIONS.chargeType.map((value) => (
              <SelectItem key={value} value={value}>{value === 'all' ? t('admin.payments.filterAll') : chargeLabel(value)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" disabled={listLoading} onClick={applyFilters}>{t('admin.payments.applyFilters')}</Button>
        <Button type="button" disabled={listLoading} onClick={clearFilters} variant="ghost" size="icon" aria-label={t('admin.payments.clearFilters')} className="text-destructive hover:text-destructive">
          <Trash2 size={16} aria-hidden="true" />
        </Button>
      </div>

      <Card className="mt-4">
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="text-center">{t('admin.payments.user')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.payments.amount')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.payments.status')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.payments.chargeType')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.payments.date')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listLoading && list === undefined ? (
                  <TableSkeletonRows columns={5} />
                ) : list !== undefined && list.payments.length > 0 ? list.payments.map((payment) => (
                  <TableRow key={payment.id}>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{payment.user_email}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-sm font-medium tabular-nums">{formatMoney(payment.amount_cents)}</TableCell>
                    <TableCell className="px-2 py-3 text-center">
                      <Badge variant={payment.status === 'succeeded' ? 'secondary' : payment.status === 'failed' ? 'destructive' : 'outline'}>{statusLabel(payment.status)}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{chargeLabel(payment.charge_type)}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDateTime(payment.paid_at, i18n.language)}</TableCell>
                  </TableRow>
                )) : (
                  <TableRow><TableCell colSpan={5} className="h-[92px] text-center text-xs text-muted-foreground">{t('admin.payments.empty')}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      <TablePagination
        totalText={list === undefined ? null : t('admin.payments.totalCount', { count: list.total_count })}
        page={cursorStack.length}
        hasMore={list?.has_more ?? false}
        hasPrevious={cursorStack.length >= 2}
        loading={listLoading}
        onPrevious={previousPage}
        onNext={nextPage}
      />
    </>
  )
}

function PriceRow({ adminClient, price, canManage }: { adminClient: AdminClient; price: AdminBillingPlanPrice; canManage: boolean }) {
  const { t } = useTranslation(['billing', 'common'])
  const [amount, setAmount] = useState(String(price.amount_cents / 100))
  const [message, setMessage] = useState('')
  const updateMutation = useUpdateBillingPlanPrice(adminClient)

  const intervalLabel = price.interval === 'month' ? t('plan.month') : t('plan.year')

  const save = useCallback(async () => {
    const cents = Math.round(Number.parseFloat(amount) * 100)
    if (!Number.isFinite(cents) || cents <= 0 || updateMutation.isPending) return
    setMessage('')
    try {
      await updateMutation.mutateAsync({ id: price.id, input: { amount_cents: cents } })
      setMessage(t('admin.prices.updated'))
    } catch (error) {
      setMessage(errorText(error, t('admin.prices.updateFailed')))
    }
  }, [amount, price.id, t, updateMutation])

  return (
    <TableRow key={price.id}>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center text-sm font-medium">{capitalize(price.plan_code)}</TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{intervalLabel}</TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center text-sm font-medium tabular-nums">{formatMoney(price.amount_cents)}</TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center font-mono text-xs text-muted-foreground">{price.provider_product_id ?? '—'}</TableCell>
      <TableCell className="px-2 py-3 text-center">
        <Badge variant={price.is_active ? 'secondary' : 'outline'}>{price.is_active ? t('admin.prices.active') : t('admin.prices.inactive')}</Badge>
      </TableCell>
      <TableCell className="px-2 py-3 text-center">
        {canManage ? (
          <div className="flex flex-col items-center gap-1.5">
            <div className="flex items-center justify-center gap-2">
              <Input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                aria-label={t('admin.prices.amountLabel')}
                className="w-[110px]"
              />
              <Button type="button" disabled={updateMutation.isPending} onClick={() => void save()} variant="outline" size="sm">
                {updateMutation.isPending ? t('plan.loading') : t('admin.prices.save')}
              </Button>
            </div>
            {message ? <p className="text-xs leading-relaxed text-muted-foreground" role="status">{message}</p> : null}
          </div>
        ) : null}
      </TableCell>
    </TableRow>
  )
}

function PricesTab({ adminClient, canManage }: { adminClient: AdminClient; canManage: boolean }) {
  const { t } = useTranslation(['billing', 'common'])
  const { data: pricesData, isLoading: pricesLoading, error: pricesError } = useBillingPlanPrices(adminClient)
  const { data: productsData, isLoading: productsLoading } = useBillingDodoProducts(adminClient)
  const createMutation = useCreateBillingPlanPrice(adminClient)
  const [planCode, setPlanCode] = useState<'pro' | 'cloud'>('pro')
  const [interval, setInterval] = useState<'month' | 'year'>('month')
  const [dollars, setDollars] = useState('')
  const [linkExisting, setLinkExisting] = useState(false)
  const [selectedProductId, setSelectedProductId] = useState('')
  const [formMessage, setFormMessage] = useState('')

  const pricesErrorText = pricesError === null ? '' : errorText(pricesError, t('admin.prices.loadFailed'))
  const products = productsData?.products ?? []
  const selectedProduct = products.find((product) => product.product_id === selectedProductId) ?? null
  const parsedAmount = Math.round(Number.parseFloat(dollars) * 100)
  const dollarsValid = Number.isFinite(parsedAmount) && parsedAmount > 0
  const canSubmit = linkExisting ? selectedProduct !== null : dollarsValid

  const createPrice = useCallback(async () => {
    if (createMutation.isPending || !canSubmit) return
    setFormMessage('')
    try {
      if (linkExisting && selectedProduct !== null) {
        await createMutation.mutateAsync({ plan_code: planCode, interval, provider_product_id: selectedProduct.product_id })
      } else {
        await createMutation.mutateAsync({ plan_code: planCode, interval, amount_cents: parsedAmount })
      }
      setFormMessage(t('admin.prices.created'))
      setDollars('')
      setSelectedProductId('')
    } catch (error) {
      setFormMessage(error instanceof AdminApiError && error.code === 'price_already_exists'
        ? t('admin.prices.alreadyExists')
        : errorText(error, t('admin.prices.createFailed')))
    }
  }, [canSubmit, createMutation, interval, linkExisting, parsedAmount, planCode, selectedProduct, t])

  return (
    <>
      {pricesErrorText ? <Alert variant="destructive"><AlertDescription>{pricesErrorText}</AlertDescription></Alert> : null}

      {canManage ? (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{t('admin.prices.createTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid gap-1.5">
                <Label>{t('admin.prices.planLabel')}</Label>
                <Select value={planCode} onValueChange={(value) => setPlanCode(value as 'pro' | 'cloud')}>
                  <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pro">{capitalize('pro')}</SelectItem>
                    <SelectItem value="cloud">{capitalize('cloud')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>{t('admin.prices.intervalLabel')}</Label>
                <Select value={interval} onValueChange={(value) => setInterval(value as 'month' | 'year')}>
                  <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="month">{t('plan.month')}</SelectItem>
                    <SelectItem value="year">{t('plan.year')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {linkExisting ? (
                <div className="grid gap-1.5">
                  <Label>{t('admin.prices.dodoProductLabel')}</Label>
                  {productsLoading ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">{t('plan.loading')}</p>
                  ) : products.length === 0 ? (
                    <p className="text-xs leading-relaxed text-muted-foreground">{t('admin.prices.noDodoProducts')}</p>
                  ) : (
                    <Select value={selectedProductId === '' ? undefined : selectedProductId} onValueChange={setSelectedProductId}>
                      <SelectTrigger className="w-[280px]"><SelectValue placeholder={t('admin.prices.dodoProductLabel')} /></SelectTrigger>
                      <SelectContent>
                        {products.map((product) => (
                          <SelectItem key={product.product_id} value={product.product_id}>
                            {product.name} — {formatMoney(product.price_cents)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              ) : (
                <div className="grid gap-1.5">
                  <Label>{t('admin.prices.amountLabel')}</Label>
                  <Input type="text" inputMode="decimal" value={dollars} onChange={(event) => setDollars(event.target.value)} placeholder={t('admin.prices.amountHint')} className="w-[160px]" />
                </div>
              )}
            </div>
            <div className="flex items-start gap-2">
              <Checkbox id="billing-link-existing" checked={linkExisting} onCheckedChange={(value) => setLinkExisting(value === true)} className="mt-0.5" />
              <span>
                <Label htmlFor="billing-link-existing" className="cursor-pointer text-xs leading-relaxed font-normal text-muted-foreground">{t('admin.prices.linkExisting')}</Label>
                <span className="block text-xs leading-relaxed text-muted-foreground">{t('admin.prices.linkExistingDesc')}</span>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" disabled={createMutation.isPending || !canSubmit} onClick={() => void createPrice()}>
                {createMutation.isPending ? t('plan.loading') : t('admin.prices.create')}
              </Button>
              {formMessage ? <p className="text-xs leading-relaxed text-muted-foreground" role="status">{formMessage}</p> : null}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="mt-4">
        <CardHeader>
          <CardTitle>{t('admin.prices.title')}</CardTitle>
          <CardDescription>{t('admin.prices.oldPriceNote')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {pricesLoading && pricesData === undefined ? <PanelSkeleton lines={3} /> : null}
          {pricesData !== undefined && pricesData.prices.length > 0 ? (
            <div className="overflow-x-auto">
              <Table className="min-w-[720px]">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col" className="text-center">{t('admin.prices.plan')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('admin.prices.interval')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('admin.prices.amount')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('admin.prices.productId')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('admin.prices.status')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('admin.prices.editPrice')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pricesData.prices.map((price) => (
                    <PriceRow key={price.id} adminClient={adminClient} price={price} canManage={canManage} />
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : null}
          {pricesData !== undefined && pricesData.prices.length === 0 ? (
            <p className="text-xs leading-relaxed text-muted-foreground">{t('admin.prices.empty')}</p>
          ) : null}
        </CardContent>
      </Card>
    </>
  )
}

function ProviderRow({ adminClient, provider, canManage }: { adminClient: AdminClient; provider: AdminBillingProvider; canManage: boolean }) {
  const { t } = useTranslation(['billing', 'common'])
  const updateMutation = useUpdateBillingProvider(adminClient)
  const [apiKey, setApiKey] = useState('')
  const [webhookSecret, setWebhookSecret] = useState('')
  const [webhookSecretPrev, setWebhookSecretPrev] = useState('')
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState<'activate' | 'keys' | null>(null)

  const activate = useCallback(async () => {
    if (pending !== null) return
    setPending('activate')
    setMessage('')
    try {
      await updateMutation.mutateAsync({ provider: provider.provider, mode: provider.mode, input: { is_active: true } })
      setMessage(t('admin.providers.activated'))
    } catch (error) {
      setMessage(errorText(error, t('admin.providers.activateFailed')))
    } finally {
      setPending(null)
    }
  }, [pending, provider.mode, provider.provider, t, updateMutation])

  const saveKeys = useCallback(async () => {
    if (pending !== null) return
    const input: { api_key?: string; webhook_secret?: string; webhook_secret_prev?: string } = {}
    if (apiKey.trim() !== '') input.api_key = apiKey.trim()
    if (webhookSecret.trim() !== '') input.webhook_secret = webhookSecret.trim()
    if (webhookSecretPrev.trim() !== '') input.webhook_secret_prev = webhookSecretPrev.trim()
    if (Object.keys(input).length === 0) return
    setPending('keys')
    setMessage('')
    try {
      await updateMutation.mutateAsync({ provider: provider.provider, mode: provider.mode, input })
      setMessage(t('admin.providers.keysSaved'))
      setApiKey('')
      setWebhookSecret('')
      setWebhookSecretPrev('')
    } catch (error) {
      setMessage(errorText(error, t('admin.providers.saveFailed')))
    } finally {
      setPending(null)
    }
  }, [apiKey, pending, provider.mode, provider.provider, t, updateMutation, webhookSecret, webhookSecretPrev])

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle>{provider.display_name}</CardTitle>
          <Badge variant="outline">{provider.mode === 'test' ? t('admin.providers.modeTest') : t('admin.providers.modeLive')}</Badge>
          <Badge variant={provider.is_active ? 'secondary' : 'outline'}>
            {provider.is_active ? t('admin.providers.active') : t('admin.providers.inactive')}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-1.5 text-xs leading-relaxed">
          <p className="text-muted-foreground">
            {t('admin.providers.apiKeyLabel')}: {provider.api_key_configured ? t('admin.providers.apiKeyConfigured') : t('admin.providers.apiKeyNotConfigured')}
          </p>
          <p className="text-muted-foreground">
            {t('admin.providers.webhookSecretLabel')}: {provider.webhook_secret_configured ? t('admin.providers.webhookSecretConfigured') : t('admin.providers.webhookSecretNotConfigured')}
          </p>
          <p className="text-muted-foreground">
            {t('admin.providers.webhookSecretPrevLabel')}: {provider.webhook_secret_prev_configured ? t('admin.providers.webhookSecretPrevConfigured') : t('admin.providers.webhookSecretPrevNotConfigured')}
          </p>
        </div>
        {!provider.is_active && canManage ? (
          <Button type="button" disabled={pending !== null} onClick={() => void activate()} variant="outline">
            {pending === 'activate' ? t('plan.loading') : t('admin.providers.activate')}
          </Button>
        ) : null}
        {canManage ? (
          <div className="grid gap-3 rounded-lg border bg-muted p-3">
            <strong className="text-xs text-foreground">{t('admin.providers.keys')}</strong>
            <div className="grid gap-1.5">
              <Label>{t('admin.providers.apiKeyLabel')}</Label>
              <Input type="password" autoComplete="off" value={apiKey} onChange={(event) => setApiKey(event.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('admin.providers.webhookSecretLabel')}</Label>
              <Input type="password" autoComplete="off" value={webhookSecret} onChange={(event) => setWebhookSecret(event.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('admin.providers.webhookSecretPrevLabel')}</Label>
              <Input type="password" autoComplete="off" value={webhookSecretPrev} onChange={(event) => setWebhookSecretPrev(event.target.value)} />
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{t('admin.providers.keysNote')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" disabled={pending !== null} onClick={() => void saveKeys()} variant="outline">
                {pending === 'keys' ? t('plan.loading') : t('admin.providers.saveKeys')}
              </Button>
            </div>
          </div>
        ) : null}
        {message ? <p className="text-xs leading-relaxed text-muted-foreground" role="status">{message}</p> : null}
      </CardContent>
    </Card>
  )
}

function ProvidersTab({ adminClient, canManage }: { adminClient: AdminClient; canManage: boolean }) {
  const { t } = useTranslation(['billing', 'common'])
  const { data, isLoading, error } = useBillingProviders(adminClient)
  const loadError = error === null ? '' : errorText(error, t('admin.providers.loadFailed'))
  const providers = useMemo(
    () => [...(data?.providers ?? [])].sort((a, b) => (a.mode === b.mode ? 0 : a.mode === 'test' ? -1 : 1)),
    [data],
  )

  return (
    <>
      {loadError ? <Alert variant="destructive"><AlertDescription>{loadError}</AlertDescription></Alert> : null}
      {isLoading && data === undefined ? <div className="mt-4"><PanelSkeleton lines={3} /></div> : null}
      <div className="mt-4 grid gap-4">
        {providers.map((provider) => (
          <ProviderRow key={`${provider.provider}-${provider.mode}`} adminClient={adminClient} provider={provider} canManage={canManage} />
        ))}
      </div>
    </>
  )
}

function GiftCodesTab({ adminClient, canManage }: { adminClient: AdminClient; canManage: boolean }) {
  const { t, i18n } = useTranslation(['billing', 'common'])
  const [planCode, setPlanCode] = useState<'pro' | 'cloud'>('pro')
  const [count, setCount] = useState('1')
  const [formMessage, setFormMessage] = useState('')
  const [draftStatus, setDraftStatus] = useState<'all' | 'unused' | 'redeemed' | 'expired' | 'revoked'>('all')
  const [appliedStatus, setAppliedStatus] = useState<'all' | 'unused' | 'redeemed' | 'expired' | 'revoked'>('all')
  const [cursorStack, setCursorStack] = useState<(string | null)[]>([null])
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [rowMessage, setRowMessage] = useState('')

  const createMutation = useCreateBillingGiftCodes(adminClient)
  const revokeMutation = useRevokeBillingGiftCode(adminClient)

  const listQuery = useMemo<AdminBillingGiftCodeListQuery>(() => ({
    status: appliedStatus,
    cursor: cursorStack[cursorStack.length - 1] ?? null,
    limit: 100,
  }), [appliedStatus, cursorStack])
  const { data: list, isLoading: listLoading, error: listQueryError } = useBillingGiftCodes(adminClient, listQuery)
  const listError = listQueryError === null ? '' : errorText(listQueryError, t('admin.giftCodes.loadFailed'))

  const countNumber = Number.parseInt(count, 10)
  const countValid = Number.isInteger(countNumber) && countNumber >= 1 && countNumber <= 100

  const generate = useCallback(async () => {
    if (createMutation.isPending || !countValid) return
    setFormMessage('')
    try {
      const result = await createMutation.mutateAsync({ plan_code: planCode, interval: 'year', count: countNumber })
      setFormMessage(t('admin.giftCodes.generated', { count: result.gift_codes.length }))
    } catch (error) {
      setFormMessage(errorText(error, t('admin.giftCodes.generateFailed')))
    }
  }, [countNumber, countValid, createMutation, planCode, t])

  const applyFilters = useCallback(() => {
    setAppliedStatus(draftStatus)
    setCursorStack([null])
  }, [draftStatus])

  const clearFilters = useCallback(() => {
    setDraftStatus('all')
    setAppliedStatus('all')
    setCursorStack([null])
  }, [])

  const nextPage = useCallback(() => {
    if (!list?.has_more || !list.next_cursor) return
    setCursorStack((stack) => [...stack, list.next_cursor as string])
  }, [list])

  const previousPage = useCallback(() => {
    if (cursorStack.length < 2) return
    setCursorStack((stack) => stack.slice(0, -1))
  }, [cursorStack.length])

  const revoke = useCallback(async (id: string) => {
    if (revokingId !== null) return
    setRevokingId(id)
    setRowMessage('')
    try {
      await revokeMutation.mutateAsync(id)
      setRowMessage(t('admin.giftCodes.revoked'))
    } catch (error) {
      setRowMessage(errorText(error, t('admin.giftCodes.revokeFailed')))
    } finally {
      setRevokingId(null)
    }
  }, [revokingId, revokeMutation, t])

  const statusLabel = (status: string): string => {
    switch (status) {
      case 'unused': return t('admin.giftCodes.statusUnused')
      case 'redeemed': return t('admin.giftCodes.statusRedeemed')
      case 'expired': return t('admin.giftCodes.statusExpired')
      case 'revoked': return t('admin.giftCodes.statusRevoked')
      default: return status
    }
  }

  return (
    <>
      {listError ? <Alert variant="destructive"><AlertDescription>{listError}</AlertDescription></Alert> : null}

      {canManage ? (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{t('admin.giftCodes.createTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid gap-1.5">
                <Label>{t('admin.giftCodes.planLabel')}</Label>
                <Select value={planCode} onValueChange={(value) => setPlanCode(value as 'pro' | 'cloud')}>
                  <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pro">{capitalize('pro')}</SelectItem>
                    <SelectItem value="cloud">{capitalize('cloud')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>{t('admin.giftCodes.countLabel')}</Label>
                <Input type="number" min={1} max={100} value={count} onChange={(event) => setCount(event.target.value)} className="w-[120px]" />
              </div>
              <Button type="button" disabled={createMutation.isPending || !countValid} onClick={() => void generate()}>
                {createMutation.isPending ? t('plan.loading') : t('admin.giftCodes.generate')}
              </Button>
            </div>
            {formMessage ? <p className="text-xs leading-relaxed text-muted-foreground" role="status">{formMessage}</p> : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Select value={draftStatus} onValueChange={(value) => setDraftStatus(value as 'all' | 'unused' | 'redeemed' | 'expired' | 'revoked')}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ADMIN_BILLING_GIFT_CODE_FILTER_OPTIONS.status.map((value) => (
              <SelectItem key={value} value={value}>{value === 'all' ? t('admin.giftCodes.filterAll') : statusLabel(value)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" disabled={listLoading} onClick={applyFilters}>{t('admin.giftCodes.applyFilters')}</Button>
        <Button type="button" disabled={listLoading} onClick={clearFilters} variant="ghost" size="icon" aria-label={t('admin.giftCodes.clearFilters')} className="text-destructive hover:text-destructive">
          <Trash2 size={16} aria-hidden="true" />
        </Button>
      </div>

      {rowMessage ? <p className="mt-3 text-xs leading-relaxed text-muted-foreground" role="status">{rowMessage}</p> : null}

      <Card className="mt-4">
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="text-center">{t('admin.giftCodes.code')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.giftCodes.plan')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.giftCodes.status')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.giftCodes.expires')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.giftCodes.redeemedBy')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('admin.giftCodes.revoke')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {listLoading && list === undefined ? (
                  <TableSkeletonRows columns={6} />
                ) : list !== undefined && list.gift_codes.length > 0 ? list.gift_codes.map((giftCode) => (
                  <TableRow key={giftCode.id}>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center font-mono text-xs">{giftCode.code}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-sm font-medium">{capitalize(giftCode.plan_code)}</TableCell>
                    <TableCell className="px-2 py-3 text-center">
                      <Badge variant={giftCode.status === 'unused' ? 'secondary' : giftCode.status === 'redeemed' ? 'outline' : 'destructive'}>{statusLabel(giftCode.status)}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDate(giftCode.expires_at, i18n.language)}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{giftCode.redeemed_by_email ?? '—'}</TableCell>
                    <TableCell className="px-2 py-3 text-center">
                      {giftCode.status === 'unused' && canManage ? (
                        <Button type="button" disabled={revokingId !== null} onClick={() => void revoke(giftCode.id)} variant="outline" size="sm">
                          {revokingId === giftCode.id ? t('plan.loading') : t('admin.giftCodes.revoke')}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                )) : (
                  <TableRow><TableCell colSpan={6} className="h-[92px] text-center text-xs text-muted-foreground">{t('admin.giftCodes.empty')}</TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      <TablePagination
        totalText={list === undefined ? null : t('admin.giftCodes.totalCount', { count: list.total_count })}
        page={cursorStack.length}
        hasMore={list?.has_more ?? false}
        hasPrevious={cursorStack.length >= 2}
        loading={listLoading}
        onPrevious={previousPage}
        onNext={nextPage}
      />
    </>
  )
}

export type BillingView = 'subscriptions' | 'payments' | 'prices' | 'providers' | 'giftCodes'

export function AdminBilling({ adminClient, can, view }: { adminClient: AdminClient; can: (key: string) => boolean; view: BillingView }) {
  const canManage = can('billing:manage')

  return (
    <>
      {view === 'subscriptions' ? <SubscriptionsTab adminClient={adminClient} />
        : view === 'payments' ? <PaymentsTab adminClient={adminClient} />
        : view === 'prices' ? <PricesTab adminClient={adminClient} canManage={canManage} />
        : view === 'providers' ? <ProvidersTab adminClient={adminClient} canManage={canManage} />
        : <GiftCodesTab adminClient={adminClient} canManage={canManage} />}
    </>
  )
}
