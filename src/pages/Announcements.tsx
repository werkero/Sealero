import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  AdminApiError,
  type AdminClient,
  type AdminAnnouncementListQuery,
} from '../client/admin'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { Textarea } from '../components/ui/textarea'
import type {
  AdminAnnouncement,
  AdminAnnouncementDetail,
  AdminAnnouncementListResponse,
  AdminAnnouncementStatus,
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

function statusTone(status: AdminAnnouncementStatus): 'secondary' | 'default' | 'outline' {
  return status === 'published' ? 'default' : status === 'draft' ? 'secondary' : 'outline'
}

function levelTone(level: 'info' | 'warning' | 'maintenance'): 'default' | 'secondary' | 'destructive' {
  return level === 'maintenance' ? 'destructive' : level === 'warning' ? 'secondary' : 'default'
}

type AnnouncementStatusFilter = 'all' | AdminAnnouncementStatus

interface EditorState {
  mode: 'create' | 'edit'
  id: string | null
  title: string
  body: string
  level: 'info' | 'warning' | 'maintenance'
  expiresAt: string
}

const EMPTY_EDITOR: EditorState = { mode: 'create', id: null, title: '', body: '', level: 'info', expiresAt: '' }

export function Announcements({ adminClient, canManage, onDetailBack, createRequestKey }: {
  adminClient: AdminClient
  canManage: boolean
  /** Reports the back-to-list function up to the console topbar; null on the list view. */
  onDetailBack: (back: (() => void) | null) => void
  /** Increments whenever the console topbar's create button is clicked; opens the create dialog. */
  createRequestKey: number
}) {
  const { t } = useTranslation(['admin', 'settings'])

  const [statusDraft, setStatusDraft] = useState<AnnouncementStatusFilter>('all')
  const [statusFilter, setStatusFilter] = useState<AnnouncementStatusFilter>('all')

  const [page, setPage] = useState<AdminAnnouncementListResponse | null>(null)
  const [listError, setListError] = useState('')
  const [listLoading, setListLoading] = useState(true)
  const [pageNumber, setPageNumber] = useState(1)
  const [cursorStack, setCursorStack] = useState<readonly (string | null)[]>([null])
  const [listRefreshKey, setListRefreshKey] = useState(0)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdminAnnouncementDetail | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)

  const [editor, setEditor] = useState<EditorState | null>(null)
  const [editorError, setEditorError] = useState('')
  const [editorSaving, setEditorSaving] = useState(false)

  const [actionError, setActionError] = useState('')
  const [actionLoading, setActionLoading] = useState(false)

  const loadList = useCallback(async (signal: AbortSignal, query: AdminAnnouncementListQuery) => {
    setListLoading(true)
    try {
      setPage(await adminClient.listAnnouncements(query, signal))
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
      status: statusFilter,
      cursor: cursorStack[pageNumber - 1] ?? null,
      limit: 100,
    })
    return () => { controller.abort() }
  }, [loadList, statusFilter, pageNumber, cursorStack, listRefreshKey])

  const loadDetail = useCallback(async (id: string, signal: AbortSignal) => {
    setDetailLoading(true)
    try {
      const response = await adminClient.getAnnouncement(id, signal)
      setDetail(response.announcement)
      setDetailError('')
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setDetailError(loadErrorText(error, t))
    } finally {
      setDetailLoading(false)
    }
  }, [adminClient, t])

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null)
      setDetailError('')
      return
    }
    const controller = new AbortController()
    void loadDetail(selectedId, controller.signal)
    return () => { controller.abort() }
  }, [selectedId, loadDetail, listRefreshKey])

  const refreshList = () => {
    setListRefreshKey((key) => key + 1)
  }

  const backToList = useCallback(() => {
    setSelectedId(null)
    setDetail(null)
    setDetailError('')
  }, [])

  useEffect(() => {
    // NOTE: wrap in an updater that RETURNS backToList. Passing backToList
    // directly would make React invoke it as a state updater (and bounce
    // straight back to the list), because a function passed to a setter is
    // treated as (prev) => next, not as the new value.
    onDetailBack(selectedId !== null ? () => backToList : null)
  }, [selectedId, backToList, onDetailBack])

  useEffect(() => {
    if (createRequestKey > 0) openEditor(null)
    // openEditor is intentionally not a dependency: it only reads the
    // editor setters, and re-running on its identity change would reopen
    // the dialog after every save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequestKey])

  const applyStatusFilter = () => {
    setStatusFilter(statusDraft)
    setPageNumber(1)
    setCursorStack([null])
    setSelectedId(null)
    setDetail(null)
  }

  const runTransition = async (id: string, action: 'publish' | 'unpublish' | 'archive') => {
    setActionLoading(true)
    setActionError('')
    try {
      if (action === 'publish') await adminClient.publishAnnouncement(id)
      else if (action === 'unpublish') await adminClient.unpublishAnnouncement(id)
      else await adminClient.archiveAnnouncement(id)
      refreshList()
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setActionError(loadErrorText(error, t))
    } finally {
      setActionLoading(false)
    }
  }

  const openEditor = (announcement: AdminAnnouncement | null) => {
    if (announcement === null) {
      setEditor(EMPTY_EDITOR)
    } else {
      setEditor({
        mode: 'edit',
        id: announcement.id,
        title: announcement.title,
        body: announcement.body,
        level: announcement.level,
        expiresAt: announcement.expires_at === null ? '' : announcement.expires_at.slice(0, 16),
      })
    }
    setEditorError('')
  }

  const saveEditor = async () => {
    if (editor === null) return
    setEditorSaving(true)
    setEditorError('')
    try {
      const input = {
        title: editor.title,
        body: editor.body,
        level: editor.level,
        expires_at: editor.expiresAt === '' ? null : new Date(editor.expiresAt).toISOString(),
      }
      if (editor.mode === 'create') {
        await adminClient.createAnnouncement(input)
      } else if (editor.id !== null) {
        await adminClient.updateAnnouncement(editor.id, input)
      }
      setEditor(null)
      refreshList()
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setEditorError(loadErrorText(error, t))
    } finally {
      setEditorSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {selectedId === null ? (
        <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Select value={statusDraft} onValueChange={(value: AnnouncementStatusFilter) => setStatusDraft(value)}>
          <SelectTrigger className="w-[180px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('announcements.status.all')}</SelectItem>
            <SelectItem value="draft">{t('announcements.status.draft')}</SelectItem>
            <SelectItem value="published">{t('announcements.status.published')}</SelectItem>
            <SelectItem value="archived">{t('announcements.status.archived')}</SelectItem>
          </SelectContent>
        </Select>
        <Button type="button" disabled={listLoading} onClick={applyStatusFilter}>{t('announcements.applyFilters')}</Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('announcements.listTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {listError !== '' && (
            <div className="px-6 pb-4">
              <Alert variant="destructive"><AlertDescription>{listError}</AlertDescription></Alert>
            </div>
          )}
          <div className="overflow-x-auto">
            <Table className="min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="text-center">{t('announcements.colTitle')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('announcements.colLevel')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('announcements.colStatus')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('announcements.colPublishedAt')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('announcements.colReadCount')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('announcements.colAction')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {page !== null && page.items.length > 0 ? page.items.map((announcement) => (
                  <TableRow key={announcement.id}>
                    <TableCell className="whitespace-normal break-anywhere px-2 py-3 text-center">
                      <span className="font-medium">{announcement.title}</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center">
                      <Badge variant={levelTone(announcement.level)}>{t(`announcements.level.${announcement.level}`)}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center">
                      <Badge variant={statusTone(announcement.status)}>{t(`announcements.status.${announcement.status}`)}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center">{formatDateTime(announcement.published_at)}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center">{announcement.read_count}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center">
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setSelectedId(announcement.id)}>
                          {t('announcements.viewDetail')}
                        </Button>
                        {canManage && announcement.status === 'draft' ? (
                          <Button type="button" variant="outline" size="sm" disabled={actionLoading} onClick={() => void runTransition(announcement.id, 'publish')}>
                            {t('announcements.publish')}
                          </Button>
                        ) : null}
                        {canManage && announcement.status === 'published' ? (
                          <Button type="button" variant="outline" size="sm" disabled={actionLoading} onClick={() => void runTransition(announcement.id, 'unpublish')}>
                            {t('announcements.unpublish')}
                          </Button>
                        ) : null}
                        {canManage && announcement.status !== 'archived' ? (
                          <Button type="button" variant="outline" size="sm" disabled={actionLoading} onClick={() => void runTransition(announcement.id, 'archive')}>
                            {t('announcements.archive')}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                )) : (
                  <TableRow>
                    <TableCell colSpan={6} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">
                      {t('announcements.listNoRows')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      <TablePagination
        totalText={page === null ? null : t('announcements.listTotal', { count: page.total_count })}
        page={pageNumber}
        hasMore={page?.has_more ?? false}
        hasPrevious={pageNumber >= 2}
        loading={listLoading}
        onPrevious={() => { setPageNumber((n) => Math.max(1, n - 1)); setSelectedId(null); setDetail(null) }}
        onNext={() => {
          if (page !== null && page.next_cursor !== null) {
            setCursorStack((stack) => [...stack, page.next_cursor])
            setPageNumber((n) => n + 1)
            setSelectedId(null)
            setDetail(null)
          }
        }}
      />
        </>
      ) : (
        <Card className="mt-4">
          <CardHeader>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>{t('announcements.detailTitle')}</CardTitle>
              {detail !== null && (
                <>
                  <Badge variant={levelTone(detail.level)}>{t(`announcements.level.${detail.level}`)}</Badge>
                  <Badge variant={statusTone(detail.status)}>{t(`announcements.status.${detail.status}`)}</Badge>
                  {canManage && detail.status !== 'archived' ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => openEditor(detail)}>
                      {t('announcements.edit')}
                    </Button>
                  ) : null}
                  {canManage && detail.status === 'draft' ? (
                    <Button type="button" variant="outline" size="sm" disabled={actionLoading} onClick={() => void runTransition(detail.id, 'publish')}>
                      {t('announcements.publish')}
                    </Button>
                  ) : null}
                  {canManage && detail.status === 'published' ? (
                    <Button type="button" variant="outline" size="sm" disabled={actionLoading} onClick={() => void runTransition(detail.id, 'unpublish')}>
                      {t('announcements.unpublish')}
                    </Button>
                  ) : null}
                  {canManage && detail.status !== 'archived' ? (
                    <Button type="button" variant="outline" size="sm" disabled={actionLoading} onClick={() => void runTransition(detail.id, 'archive')}>
                      {t('announcements.archive')}
                    </Button>
                  ) : null}
                </>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {detailError !== '' && (
              <Alert variant="destructive"><AlertDescription>{detailError}</AlertDescription></Alert>
            )}
            {detailLoading ? (
              <p className="text-sm text-muted-foreground">{t('loading')}</p>
            ) : detail !== null ? (
              <>
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">{t('announcements.detailTitle_field')}</span>
                  <p className="text-sm">{detail.title}</p>
                </div>
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">{t('announcements.detailBody')}</span>
                  <p className="whitespace-pre-wrap text-sm">{detail.body}</p>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm max-[760px]:grid-cols-1">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{t('announcements.detailPublishedAt')}</dt>
                    <dd>{formatDateTime(detail.published_at)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{t('announcements.detailExpiresAt')}</dt>
                    <dd>{formatDateTime(detail.expires_at)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{t('announcements.detailReadCount')}</dt>
                    <dd>{detail.read_count}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">{t('announcements.detailCreatedAt')}</dt>
                    <dd>{formatDateTime(detail.created_at)}</dd>
                  </div>
                </dl>
                {detail.reads.length > 0 && (
                  <div className="grid gap-1.5">
                    <span className="text-sm font-medium">{t('announcements.detailReads')}</span>
                    <div className="overflow-x-auto">
                      <Table className="min-w-[480px]">
                        <TableHeader>
                          <TableRow>
                            <TableHead scope="col" className="text-center">{t('announcements.colReadUser')}</TableHead>
                            <TableHead scope="col" className="text-center">{t('announcements.colReadAt')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {detail.reads.map((read) => (
                            <TableRow key={`${read.user_id}-${read.read_at}`}>
                              <TableCell className="whitespace-normal break-anywhere px-2 py-3 text-center">{read.email ?? read.user_id}</TableCell>
                              <TableCell className="whitespace-nowrap px-2 py-3 text-center">{formatDateTime(read.read_at)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </CardContent>
        </Card>
      )}

      {actionError !== '' && (
        <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>
      )}

      <Dialog open={editor !== null} onOpenChange={(open) => { if (!open) setEditor(null) }}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{editor?.mode === 'edit' ? t('announcements.editTitle') : t('announcements.createTitle')}</DialogTitle>
            <DialogDescription>{t('announcements.editorHint')}</DialogDescription>
          </DialogHeader>
          {editor !== null && (
            <div className="grid gap-4 py-2">
              <div className="grid gap-1.5">
                <Label htmlFor="announcement-title">{t('announcements.fieldTitle')}</Label>
                <Input
                  id="announcement-title"
                  value={editor.title}
                  maxLength={200}
                  placeholder={t('announcements.fieldTitlePlaceholder')}
                  onChange={(event) => setEditor((prev) => prev === null ? prev : { ...prev, title: event.target.value })}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="announcement-body">{t('announcements.fieldBody')}</Label>
                <Textarea
                  id="announcement-body"
                  value={editor.body}
                  maxLength={5000}
                  rows={5}
                  placeholder={t('announcements.fieldBodyPlaceholder')}
                  onChange={(event) => setEditor((prev) => prev === null ? prev : { ...prev, body: event.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4 max-[560px]:grid-cols-1">
                <div className="grid gap-1.5">
                  <Label htmlFor="announcement-level">{t('announcements.fieldLevel')}</Label>
                  <Select value={editor.level} onValueChange={(value: 'info' | 'warning' | 'maintenance') => setEditor((prev) => prev === null ? prev : { ...prev, level: value })}>
                    <SelectTrigger id="announcement-level">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="info">{t('announcements.level.info')}</SelectItem>
                      <SelectItem value="warning">{t('announcements.level.warning')}</SelectItem>
                      <SelectItem value="maintenance">{t('announcements.level.maintenance')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="announcement-expires">{t('announcements.fieldExpiresAt')}</Label>
                  <Input
                    id="announcement-expires"
                    type="datetime-local"
                    value={editor.expiresAt}
                    onChange={(event) => setEditor((prev) => prev === null ? prev : { ...prev, expiresAt: event.target.value })}
                  />
                </div>
              </div>
              {editorError !== '' && (
                <Alert variant="destructive"><AlertDescription>{editorError}</AlertDescription></Alert>
              )}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={editorSaving} onClick={() => setEditor(null)}>{t('cancel')}</Button>
            <Button type="button" disabled={editorSaving || editor === null || editor.title.trim() === '' || editor.body.trim() === ''} onClick={() => void saveEditor()}>
              {t('settings:save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
