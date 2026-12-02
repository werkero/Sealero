import { useCallback, useEffect, useState } from 'react'
import { Search, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  AdminApiError,
  type AdminClient,
  type AdminErrorLogListQuery,
} from '../client/admin'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import type {
  AdminErrorLog,
  AdminErrorLogDetail,
  AdminErrorLogListResponse,
} from '../features/admin/contract'
import { TablePagination } from '../features/admin/table-pagination'

type AdminTFunction = TFunction<'admin', undefined>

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

type ErrorStatusFilter = 'all' | 'open' | 'resolved'
type ErrorLevelFilter = 'all' | 'error' | 'warning'

interface ErrorFilters {
  status: ErrorStatusFilter
  level: ErrorLevelFilter
  search: string
}

const DEFAULT_FILTERS: ErrorFilters = { status: 'all', level: 'all', search: '' }

function levelTone(level: 'error' | 'warning'): 'destructive' | 'outline' {
  return level === 'error' ? 'destructive' : 'outline'
}

export function Errors({ adminClient, canManage }: { adminClient: AdminClient; canManage: boolean }) {
  const { t } = useTranslation('admin')

  const [filterDraft, setFilterDraft] = useState<ErrorFilters>(DEFAULT_FILTERS)
  const [filters, setFilters] = useState<ErrorFilters>(DEFAULT_FILTERS)

  const [page, setPage] = useState<AdminErrorLogListResponse | null>(null)
  const [listError, setListError] = useState('')
  const [listLoading, setListLoading] = useState(true)
  const [pageNumber, setPageNumber] = useState(1)
  const [cursorStack, setCursorStack] = useState<readonly (string | null)[]>([null])
  const [listRefreshKey, setListRefreshKey] = useState(0)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdminErrorLogDetail | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)

  const [actionError, setActionError] = useState('')
  const [actionLoading, setActionLoading] = useState(false)

  const loadList = useCallback(async (signal: AbortSignal, query: AdminErrorLogListQuery) => {
    setListLoading(true)
    try {
      setPage(await adminClient.listErrorLogs(query, signal))
      setListError('')
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setListError(loadErrorText(error, t))
    } finally {
      setListLoading(false)
    }
  }, [adminClient, t])

  useEffect(() => {
    const controller = new AbortController()
    void loadList(controller.signal, {
      status: filters.status,
      level: filters.level,
      search: filters.search === '' ? null : filters.search,
      cursor: cursorStack[pageNumber - 1] ?? null,
      limit: 100,
    })
    return () => { controller.abort() }
  }, [loadList, filters, pageNumber, cursorStack, listRefreshKey])

  const applyFilters = () => {
    setFilters(filterDraft)
    setPageNumber(1)
    setCursorStack([null])
    setSelectedId(null)
    setDetail(null)
  }

  const clearFilters = () => {
    setFilterDraft(DEFAULT_FILTERS)
    setFilters(DEFAULT_FILTERS)
    setPageNumber(1)
    setCursorStack([null])
    setSelectedId(null)
    setDetail(null)
  }

  const loadDetail = useCallback(async (id: string, signal: AbortSignal) => {
    setDetailLoading(true)
    try {
      const response = await adminClient.getErrorLog(id, signal)
      setDetail(response.error)
      setDetailError('')
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setDetailError(loadErrorText(error, t))
    } finally {
      setDetailLoading(false)
    }
  }, [adminClient, t])

  const selectError = (id: string) => {
    setSelectedId(id)
    setDetail(null)
    setDetailError('')
  }

  useEffect(() => {
    if (selectedId === null) return
    const controller = new AbortController()
    void loadDetail(selectedId, controller.signal)
    return () => { controller.abort() }
  }, [selectedId, loadDetail])

  const runAction = async (action: 'resolve' | 'reopen') => {
    if (selectedId === null) return
    setActionLoading(true)
    setActionError('')
    try {
      const response = action === 'resolve'
        ? await adminClient.resolveErrorLog(selectedId)
        : await adminClient.reopenErrorLog(selectedId)
      setDetail(response.error)
      // Refresh the list so the row's status/count stays in sync.
      setListRefreshKey((key) => key + 1)
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setActionError(loadErrorText(error, t))
    } finally {
      setActionLoading(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="text"
            value={filterDraft.search}
            placeholder={t('errors.searchPlaceholder')}
            className="pl-8"
            onChange={(event) => setFilterDraft((draft) => ({ ...draft, search: event.target.value }))}
            onKeyDown={(event) => { if (event.key === 'Enter') applyFilters() }}
          />
        </div>
        <Select
          value={filterDraft.status}
          onValueChange={(value: ErrorStatusFilter) => setFilterDraft((draft) => ({ ...draft, status: value }))}
        >
          <SelectTrigger className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('errors.status.all')}</SelectItem>
            <SelectItem value="open">{t('errors.status.open')}</SelectItem>
            <SelectItem value="resolved">{t('errors.status.resolved')}</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={filterDraft.level}
          onValueChange={(value: ErrorLevelFilter) => setFilterDraft((draft) => ({ ...draft, level: value }))}
        >
          <SelectTrigger className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('errors.level.all')}</SelectItem>
            <SelectItem value="error">{t('errors.level.error')}</SelectItem>
            <SelectItem value="warning">{t('errors.level.warning')}</SelectItem>
          </SelectContent>
        </Select>
        <Button type="button" disabled={listLoading} onClick={applyFilters}>{t('errors.applyFilters')}</Button>
        <Button type="button" disabled={listLoading} onClick={clearFilters} variant="ghost" size="icon" aria-label={t('errors.clearFilters')} className="text-destructive hover:text-destructive">
          <Trash2 size={16} aria-hidden="true" />
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('errors.listTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {listError !== '' && (
            <div className="px-6 pb-4">
              <Alert variant="destructive"><AlertDescription>{listError}</AlertDescription></Alert>
            </div>
          )}
          {listLoading && page === null ? (
            <p className="px-6 pb-6 text-sm text-muted-foreground">{t('loading')}</p>
          ) : page === null || page.items.length === 0 ? (
            <p className="px-6 pb-6 text-sm text-muted-foreground">{t('errors.listNoRows')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-center">{t('errors.colLevel')}</TableHead>
                  <TableHead className="text-center">{t('errors.colMessage')}</TableHead>
                  <TableHead className="text-center">{t('errors.colCount')}</TableHead>
                  <TableHead className="text-center">{t('errors.colLastSeen')}</TableHead>
                  <TableHead className="text-center">{t('errors.colStatus')}</TableHead>
                  <TableHead className="text-center">{t('errors.colAction')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page.items.map((item: AdminErrorLog) => (
                  <TableRow key={item.id}>
                    <TableCell className="text-center">
                      <Badge variant={levelTone(item.level)}>{t(`errors.level.${item.level}`)}</Badge>
                    </TableCell>
                    <TableCell className="max-w-md text-center">
                      <span className="block truncate text-left" title={item.message}>{item.message}</span>
                      {item.endpoint !== null && (
                        <span className="block truncate text-left text-xs text-muted-foreground">{item.endpoint}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-center tabular-nums">{item.count}</TableCell>
                    <TableCell className="text-center">{formatDateTime(item.last_seen_at)}</TableCell>
                    <TableCell className="text-center">
                      <Badge variant={item.status === 'open' ? 'secondary' : 'outline'}>
                        {t(`errors.status.${item.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-center">
                      <Button
                        variant={selectedId === item.id ? 'secondary' : 'outline'}
                        size="sm"
                        onClick={() => selectError(item.id)}
                      >
                        {t('errors.viewDetail')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <TablePagination
        totalText={page === null ? null : t('errors.listTotal', { count: page.total_count })}
        page={pageNumber}
        hasMore={page?.has_more ?? false}
        hasPrevious={pageNumber > 1}
        loading={listLoading}
        onPrevious={() => setPageNumber((page) => Math.max(1, page - 1))}
        onNext={() => {
          if (page?.next_cursor === null || page?.next_cursor === undefined) return
          setCursorStack((stack) => [...stack, page.next_cursor ?? null])
          setPageNumber((page) => page + 1)
        }}
      />

      {selectedId !== null && (
        <Card>
          <CardHeader>
            <CardTitle>{t('errors.detailTitle')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {detailError !== '' && (
              <Alert variant="destructive"><AlertDescription>{detailError}</AlertDescription></Alert>
            )}
            {actionError !== '' && (
              <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>
            )}
            {detailLoading && detail === null ? (
              <p className="text-sm text-muted-foreground">{t('loading')}</p>
            ) : detail === null ? (
              <p className="text-sm text-muted-foreground">{t('errors.listNoRows')}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={levelTone(detail.level)}>{t(`errors.level.${detail.level}`)}</Badge>
                  <Badge variant={detail.status === 'open' ? 'secondary' : 'outline'}>
                    {t(`errors.status.${detail.status}`)}
                  </Badge>
                  <span className="text-sm tabular-nums text-muted-foreground">
                    {t('errors.detailCount', { count: detail.count })}
                  </span>
                  {canManage && (
                    <Button
                      className="ml-auto"
                      variant={detail.status === 'open' ? 'default' : 'outline'}
                      size="sm"
                      disabled={actionLoading}
                      onClick={() => runAction(detail.status === 'open' ? 'resolve' : 'reopen')}
                    >
                      {detail.status === 'open' ? t('errors.resolve') : t('errors.reopen')}
                    </Button>
                  )}
                </div>
                <div>
                  <p className="text-xs font-medium text-muted-foreground">{t('errors.detailMessage')}</p>
                  <p className="mt-1 text-sm break-words whitespace-pre-wrap">{detail.message}</p>
                </div>
                {detail.endpoint !== null && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{t('errors.detailEndpoint')}</p>
                    <p className="mt-1 text-sm break-all">{detail.endpoint}</p>
                  </div>
                )}
                {detail.stack !== null && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{t('errors.detailStack')}</p>
                    <pre className="mt-1 overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed whitespace-pre-wrap break-words">{detail.stack}</pre>
                  </div>
                )}
                {detail.metadata !== null && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{t('errors.detailMetadata')}</p>
                    <pre className="mt-1 overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed whitespace-pre-wrap break-words">{JSON.stringify(detail.metadata, null, 2)}</pre>
                  </div>
                )}
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm max-[760px]:grid-cols-1">
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">{t('errors.detailFirstSeen')}</dt>
                    <dd>{formatDateTime(detail.first_seen_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">{t('errors.detailLastSeen')}</dt>
                    <dd>{formatDateTime(detail.last_seen_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">{t('errors.detailUser')}</dt>
                    <dd className="break-all">{detail.user_id ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-muted-foreground">{t('errors.detailFingerprint')}</dt>
                    <dd className="break-all font-mono text-xs">{detail.fingerprint}</dd>
                  </div>
                  {detail.resolved_by !== null && (
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('errors.detailResolvedBy')}</dt>
                      <dd className="break-all">{detail.resolved_by}</dd>
                    </div>
                  )}
                  {detail.resolved_at !== null && (
                    <div>
                      <dt className="text-xs font-medium text-muted-foreground">{t('errors.detailResolvedAt')}</dt>
                      <dd>{formatDateTime(detail.resolved_at)}</dd>
                    </div>
                  )}
                </dl>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
