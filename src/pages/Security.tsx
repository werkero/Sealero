import { useCallback, useMemo, useState } from 'react'
import { Bell, Search, ShieldAlert, SlidersHorizontal, Smartphone, Trash2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  AdminApiError,
  type AdminClient,
  type AdminSecurityDeviceListQuery,
  type AdminSecurityLoginListQuery,
} from '../client/admin'
import { Alert, AlertDescription } from '../components/ui/alert'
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
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import type {
  AdminSecurityDeviceRow,
  AdminSecurityLoginRow,
} from '../features/admin/contract'
import {
  useRevokeDevice,
  useSecurityAlerts,
  useSecurityDevices,
  useSecurityLogins,
  useSecurityOverview,
  useSecurityTrend,
} from '../features/admin/queries'
import { SecurityTrendChart } from '../features/admin/overview-charts'
import { TablePagination } from '../features/admin/table-pagination'

type AdminTFunction = TFunction<'admin', undefined>

export type SecurityTab = 'overview' | 'alerts' | 'logins' | 'devices'

function formatDateTime(value: string | null): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

/** Maps a failed admin request to display copy; the server code is kept so the cause stays visible. */
function loadErrorText(error: unknown, t: AdminTFunction): string {
  if (error instanceof AdminApiError) {
    if (error.message && error.message !== error.code) return `${t('loadFailed')} ${error.message}`
    return `${t('loadFailed')} (${error.code})`
  }
  if (error instanceof Error && error.name === 'AbortError') return ''
  return t('loadFailed')
}

interface LoginFilters {
  search: string
  result: 'all' | 'success' | 'failed'
  from: string
  to: string
}

const DEFAULT_LOGIN_FILTERS: LoginFilters = { search: '', result: 'all', from: '', to: '' }

export function Security({ adminClient, view }: { adminClient: AdminClient; view: SecurityTab }) {
  const { t } = useTranslation('admin')

  const [trendDays, setTrendDays] = useState(14)
  const [alertsCursorStack, setAlertsCursorStack] = useState<(string | null)[]>([null])

  const [loginDraft, setLoginDraft] = useState<LoginFilters>(DEFAULT_LOGIN_FILTERS)
  const [loginFilters, setLoginFilters] = useState<LoginFilters>(DEFAULT_LOGIN_FILTERS)
  const [loginMoreFiltersOpen, setLoginMoreFiltersOpen] = useState(false)
  const [loginsCursorStack, setLoginsCursorStack] = useState<(string | null)[]>([null])

  const [deviceSearchDraft, setDeviceSearchDraft] = useState('')
  const [deviceSearch, setDeviceSearch] = useState('')
  const [devicesCursorStack, setDevicesCursorStack] = useState<(string | null)[]>([null])
  const [revokingDevice, setRevokingDevice] = useState<AdminSecurityDeviceRow | null>(null)
  const [deviceActionMessage, setDeviceActionMessage] = useState('')

  // All five queries fire on mount (in parallel, cached) so switching tabs
  // renders instantly after the first load; each list query is memoised so
  // its query key is stable across renders.
  const { data: overview, isLoading: overviewLoading, error: overviewQueryError } = useSecurityOverview(adminClient)
  const overviewError = overviewQueryError === null ? '' : loadErrorText(overviewQueryError, t)

  const { data: trend, isLoading: trendLoading, error: trendQueryError } = useSecurityTrend(adminClient, trendDays)
  const trendError = trendQueryError === null ? '' : loadErrorText(trendQueryError, t)

  const alertsQuery = useMemo(() => ({ cursor: alertsCursorStack[alertsCursorStack.length - 1] ?? null, limit: 100 }), [alertsCursorStack])
  const { data: alertsPage, isLoading: alertsLoading, error: alertsQueryError } = useSecurityAlerts(adminClient, alertsQuery)
  const alertsError = alertsQueryError === null ? '' : loadErrorText(alertsQueryError, t)

  const loginsQuery = useMemo<AdminSecurityLoginListQuery>(() => ({
    search: loginFilters.search.trim() || undefined,
    result: loginFilters.result,
    from: loginFilters.from || undefined,
    to: loginFilters.to || undefined,
    cursor: loginsCursorStack[loginsCursorStack.length - 1] ?? null,
    limit: 100,
  }), [loginFilters, loginsCursorStack])
  const { data: loginsPage, isLoading: loginsLoading, error: loginsQueryError } = useSecurityLogins(adminClient, loginsQuery)
  const loginsError = loginsQueryError === null ? '' : loadErrorText(loginsQueryError, t)

  const devicesQuery = useMemo<AdminSecurityDeviceListQuery>(() => ({
    search: deviceSearch.trim() || undefined,
    cursor: devicesCursorStack[devicesCursorStack.length - 1] ?? null,
    limit: 100,
  }), [deviceSearch, devicesCursorStack])
  const { data: devicesPage, isLoading: devicesLoading, error: devicesQueryError } = useSecurityDevices(adminClient, devicesQuery)
  const devicesError = devicesQueryError === null ? '' : loadErrorText(devicesQueryError, t)

  const revokeMutation = useRevokeDevice(adminClient)
  const revokeBusy = revokeMutation.isPending

  const applyLoginFilters = useCallback(() => {
    setLoginFilters(loginDraft)
    setLoginsCursorStack([null])
    setLoginMoreFiltersOpen(false)
  }, [loginDraft])

  const clearLoginFilters = useCallback(() => {
    setLoginDraft(DEFAULT_LOGIN_FILTERS)
    setLoginFilters(DEFAULT_LOGIN_FILTERS)
    setLoginsCursorStack([null])
    setLoginMoreFiltersOpen(false)
  }, [])

  const applyDeviceSearch = useCallback(() => {
    setDeviceSearch(deviceSearchDraft)
    setDevicesCursorStack([null])
  }, [deviceSearchDraft])

  const clearDeviceSearch = useCallback(() => {
    setDeviceSearchDraft('')
    setDeviceSearch('')
    setDevicesCursorStack([null])
  }, [])

  const alertsNextPage = useCallback(() => {
    if (!alertsPage?.has_more || !alertsPage.next_cursor) return
    setAlertsCursorStack((stack) => [...stack, alertsPage.next_cursor as string])
  }, [alertsPage])

  const alertsPreviousPage = useCallback(() => {
    if (alertsCursorStack.length < 2) return
    setAlertsCursorStack((stack) => stack.slice(0, -1))
  }, [alertsCursorStack.length])

  const loginsNextPage = useCallback(() => {
    if (!loginsPage?.has_more || !loginsPage.next_cursor) return
    setLoginsCursorStack((stack) => [...stack, loginsPage.next_cursor as string])
  }, [loginsPage])

  const loginsPreviousPage = useCallback(() => {
    if (loginsCursorStack.length < 2) return
    setLoginsCursorStack((stack) => stack.slice(0, -1))
  }, [loginsCursorStack.length])

  const devicesNextPage = useCallback(() => {
    if (!devicesPage?.has_more || !devicesPage.next_cursor) return
    setDevicesCursorStack((stack) => [...stack, devicesPage.next_cursor as string])
  }, [devicesPage])

  const devicesPreviousPage = useCallback(() => {
    if (devicesCursorStack.length < 2) return
    setDevicesCursorStack((stack) => stack.slice(0, -1))
  }, [devicesCursorStack.length])

  const confirmRevokeDevice = useCallback(async () => {
    if (revokingDevice === null || revokeMutation.isPending) return
    setDeviceActionMessage('')
    try {
      await revokeMutation.mutateAsync(revokingDevice.id)
      setRevokingDevice(null)
      setDeviceActionMessage(t('security.devicesRevoked'))
      setDevicesCursorStack([null])
      // The mutation hook invalidates the users + security caches, so the
      // devices list and the overview refetch automatically.
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setDeviceActionMessage(loadErrorText(error, t))
    }
  }, [revokingDevice, revokeMutation, t])

  const loginMoreFiltersCount = [loginDraft.from, loginDraft.to].filter((value) => value !== '').length

  const renderLoginRow = (row: AdminSecurityLoginRow) => (
    <TableRow key={row.id}>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDateTime(row.created_at)}</TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center"><span className="text-xs font-medium">{row.user_email ?? '—'}</span></TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{row.device_name ?? '—'}</TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{row.ip_address ?? '—'}</TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center">
        <Badge variant={row.result === 'success' ? 'secondary' : 'destructive'}>{row.result === 'success' ? t('security.loginsSuccess') : t('security.loginsFailed')}</Badge>
      </TableCell>
      <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{row.failure_code ?? '—'}</TableCell>
    </TableRow>
  )

  return (
    <>
      {view === 'overview' ? (
        <>
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>{t('security.trendTitle', { days: trendDays })}</CardTitle>
              <CardAction>
                <div className="flex gap-1" role="group" aria-label={t('security.trendTitle', { days: trendDays })}>
                  {([7, 14, 30] as const).map((range) => (
                    <Button
                      key={range}
                      variant={trendDays === range ? 'secondary' : 'ghost'}
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => setTrendDays(range)}
                    >
                      {t('overview.rangeDays', { days: range })}
                    </Button>
                  ))}
                </div>
              </CardAction>
            </CardHeader>
            <CardContent>
              {trendError ? <Alert variant="destructive"><AlertDescription>{trendError}</AlertDescription></Alert>
                : trendLoading && trend === undefined ? <p className="text-xs text-muted-foreground">{t('loading')}</p>
                : trend === undefined ? null
                : <SecurityTrendChart days={trend.days} failedLoginsLabel={t('security.trendFailedLogins')} reuseAlertsLabel={t('security.trendReuseAlerts')} />}
            </CardContent>
          </Card>

          {overviewError ? <Alert variant="destructive" className="mt-4"><AlertDescription>{overviewError}</AlertDescription></Alert> : null}

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { key: 'reuseTotal', label: t('security.overviewReuseTotal'), value: overview?.reuse_alerts_total ?? 0, Icon: ShieldAlert, iconClass: 'text-amber-600 dark:text-amber-400' },
              { key: 'reuseToday', label: t('security.overviewReuseToday'), value: overview?.reuse_alerts_today ?? 0, Icon: Bell, iconClass: 'text-amber-600 dark:text-amber-400' },
              { key: 'failedToday', label: t('security.overviewFailedToday'), value: overview?.failed_logins_today ?? 0, Icon: XCircle, iconClass: 'text-destructive' },
              { key: 'activeDevices', label: t('security.overviewActiveDevices'), value: overview?.active_devices ?? 0, Icon: Smartphone, iconClass: 'text-emerald-600 dark:text-emerald-400' },
            ].map(({ key, label, value, Icon, iconClass }) => (
              <Card className="gap-0 p-4" key={key}>
                <div className="flex w-full items-start justify-between gap-2">
                  <span className="text-xs font-medium leading-snug text-muted-foreground">{label}</span>
                  <Icon className={`size-5 shrink-0 ${iconClass}`} aria-hidden="true" />
                </div>
                <strong className="mt-4 text-3xl font-semibold tabular-nums tracking-tight text-foreground">{overviewLoading && overview === undefined ? '—' : value}</strong>
              </Card>
            ))}
          </div>
        </>
      ) : view === 'alerts' ? (
        <>
          {alertsError ? <Alert variant="destructive" className="mt-4"><AlertDescription>{alertsError}</AlertDescription></Alert> : null}
          <Card className="mt-4">
            <CardContent className="space-y-4">
              <div className="overflow-x-auto">
                <Table className="min-w-[720px]">
                  <TableHeader><TableRow>
                    <TableHead scope="col" className="text-center">{t('security.alertsTime')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.alertsUser')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.alertsDevice')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.alertsType')}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {alertsLoading && alertsPage === undefined ? (
                      <TableRow><TableCell colSpan={4} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('loading')}</TableCell></TableRow>
                    ) : alertsPage !== undefined && alertsPage.items.length > 0 ? alertsPage.items.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDateTime(row.reuse_alerted_at)}</TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center"><span className="text-xs font-medium">{row.user_display_name?.trim() || row.user_email}</span></TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{row.device_name ?? '—'}</TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center"><Badge variant="destructive">{t('security.alertsReuseType')}</Badge></TableCell>
                      </TableRow>
                    )) : (
                      <TableRow><TableCell colSpan={4} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('security.alertsNoRows')}</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
          <TablePagination
            totalText={alertsPage === undefined ? null : t('security.alertsTotal', { count: alertsPage.total_count })}
            page={alertsCursorStack.length}
            hasMore={alertsPage?.has_more ?? false}
            hasPrevious={alertsCursorStack.length >= 2}
            loading={alertsLoading}
            onPrevious={alertsPreviousPage}
            onNext={alertsNextPage}
          />
        </>
      ) : view === 'logins' ? (
        <>
          {loginsError ? <Alert variant="destructive" className="mt-4"><AlertDescription>{loginsError}</AlertDescription></Alert> : null}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input type="text" value={loginDraft.search} onChange={(event) => setLoginDraft((prev) => ({ ...prev, search: event.target.value }))} placeholder={t('security.loginsSearchPlaceholder')} className="pl-8" />
            </div>
            <Select value={loginDraft.result} onValueChange={(value) => setLoginDraft((prev) => ({ ...prev, result: value as LoginFilters['result'] }))}><SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('security.loginsAllResults')}</SelectItem><SelectItem value="success">{t('security.loginsSuccess')}</SelectItem><SelectItem value="failed">{t('security.loginsFailed')}</SelectItem></SelectContent></Select>
            <Popover open={loginMoreFiltersOpen} onOpenChange={setLoginMoreFiltersOpen}>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline">
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  {t('security.loginsMoreFilters')}
                  {loginMoreFiltersCount > 0 ? <Badge variant="secondary" className="ml-1">{loginMoreFiltersCount}</Badge> : null}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[320px] space-y-4">
                <div className="grid gap-1.5">
                  <Label>{t('security.loginsFrom')}</Label>
                  <Input type="datetime-local" value={loginDraft.from} onChange={(event) => setLoginDraft((prev) => ({ ...prev, from: event.target.value }))} />
                </div>
                <div className="grid gap-1.5">
                  <Label>{t('security.loginsTo')}</Label>
                  <Input type="datetime-local" value={loginDraft.to} onChange={(event) => setLoginDraft((prev) => ({ ...prev, to: event.target.value }))} />
                </div>
              </PopoverContent>
            </Popover>
            <Button type="button" disabled={loginsLoading} onClick={applyLoginFilters}>{t('security.loginsApplyFilters')}</Button>
            <Button type="button" disabled={loginsLoading} onClick={clearLoginFilters} variant="ghost" size="icon" aria-label={t('security.loginsClearFilters')} className="text-destructive hover:text-destructive">
              <Trash2 size={16} aria-hidden="true" />
            </Button>
          </div>
          <Card className="mt-4">
            <CardContent className="space-y-4">
              <div className="overflow-x-auto">
                <Table className="min-w-[720px]">
                  <TableHeader><TableRow>
                    <TableHead scope="col" className="text-center">{t('security.loginsTime')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.loginsUser')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.loginsDevice')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.loginsIp')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.loginsResult')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.loginsFailureCode')}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {loginsLoading && loginsPage === undefined ? (
                      <TableRow><TableCell colSpan={6} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('loading')}</TableCell></TableRow>
                    ) : loginsPage !== undefined && loginsPage.items.length > 0 ? loginsPage.items.map(renderLoginRow) : (
                      <TableRow><TableCell colSpan={6} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('security.loginsNoRows')}</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
          <TablePagination
            totalText={loginsPage === undefined ? null : t('security.loginsTotal', { count: loginsPage.total_count })}
            page={loginsCursorStack.length}
            hasMore={loginsPage?.has_more ?? false}
            hasPrevious={loginsCursorStack.length >= 2}
            loading={loginsLoading}
            onPrevious={loginsPreviousPage}
            onNext={loginsNextPage}
          />
        </>
      ) : (
        <>
          {devicesError ? <Alert variant="destructive" className="mt-4"><AlertDescription>{devicesError}</AlertDescription></Alert> : null}
          {deviceActionMessage ? <Alert className="mt-4"><AlertDescription>{deviceActionMessage}</AlertDescription></Alert> : null}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input type="text" value={deviceSearchDraft} onChange={(event) => setDeviceSearchDraft(event.target.value)} placeholder={t('security.devicesSearchPlaceholder')} className="pl-8" />
            </div>
            <Button type="button" disabled={devicesLoading} onClick={applyDeviceSearch}>{t('security.devicesApplyFilters')}</Button>
            <Button type="button" disabled={devicesLoading} onClick={clearDeviceSearch} variant="ghost" size="icon" aria-label={t('security.devicesClearFilters')} className="text-destructive hover:text-destructive">
              <Trash2 size={16} aria-hidden="true" />
            </Button>
          </div>
          <Card className="mt-4">
            <CardContent className="space-y-4">
              <div className="overflow-x-auto">
                <Table className="min-w-[720px]">
                  <TableHeader><TableRow>
                    <TableHead scope="col" className="text-center">{t('security.devicesDevice')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.devicesUser')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.devicesType')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.devicesCreated')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.devicesLastActive')}</TableHead>
                    <TableHead scope="col" className="text-center">{t('security.devicesAction')}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {devicesLoading && devicesPage === undefined ? (
                      <TableRow><TableCell colSpan={6} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('loading')}</TableCell></TableRow>
                    ) : devicesPage !== undefined && devicesPage.items.length > 0 ? devicesPage.items.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center"><span className="text-xs font-medium">{row.device_name}</span></TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{row.user_email}</TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{row.device_type}</TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDateTime(row.created_at)}</TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDateTime(row.last_active_at)}</TableCell>
                        <TableCell className="whitespace-nowrap px-2 py-3 text-center">
                          <Button type="button" variant="outline" size="sm" disabled={revokeBusy} onClick={() => setRevokingDevice(row)}>{t('security.devicesRevoke')}</Button>
                        </TableCell>
                      </TableRow>
                    )) : (
                      <TableRow><TableCell colSpan={6} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('security.devicesNoRows')}</TableCell></TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
          <TablePagination
            totalText={devicesPage === undefined ? null : t('security.devicesTotal', { count: devicesPage.total_count })}
            page={devicesCursorStack.length}
            hasMore={devicesPage?.has_more ?? false}
            hasPrevious={devicesCursorStack.length >= 2}
            loading={devicesLoading}
            onPrevious={devicesPreviousPage}
            onNext={devicesNextPage}
          />
        </>
      )}

      <AlertDialog open={revokingDevice !== null} onOpenChange={(nextOpen) => { if (!nextOpen) setRevokingDevice(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('security.devicesRevokeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {revokingDevice === null ? '' : t('security.devicesRevokeConfirm', { device: revokingDevice.device_name, user: revokingDevice.user_email })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokeBusy}>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={revokeBusy} onClick={(event) => { event.preventDefault(); void confirmRevokeDevice() }}>{t('confirm')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
