import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, Search, SlidersHorizontal, Smartphone, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { AdminApiError, type AdminClient } from '../client/admin'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card'
import { UserAvatar } from '../components/UserAvatar'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import {
  ADMIN_USER_FILTER_OPTIONS,
  type AdminUserDetailResponse,
  type AdminUserListItem,
  type UsersResponse,
} from '../features/admin/contract'
import { InfoGrid } from '../features/admin/info-grid'
import { UserBadges } from '../features/admin/user-badges'


type AdminTFunction = TFunction<'admin', undefined>

function formatDateTime(value: string | null): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function formatDate(value: string | null): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString()
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

/** Maps a failed admin request to display copy; the server code is kept so the cause stays visible. */
function actionErrorText(error: unknown, t: AdminTFunction): string {
  if (error instanceof AdminApiError) {
    if (error.code === 'invalid_credentials') return t('users.wrongPassword')
    if (error.code === 'admin_action_forbidden') return t('users.actionForbidden')
    if (error.message && error.message !== error.code) return `${t('users.actionFailed')} ${error.message}`
    return `${t('users.actionFailed')} (${error.code})`
  }
  if (error instanceof Error && error.name === 'AbortError') return ''
  return t('users.actionFailed')
}

interface UserFilters {
  search: string
  status: 'all' | 'active' | 'disabled'
  verified: 'all' | 'verified' | 'unverified'
  role: 'all' | 'admin' | 'user'
}

const DEFAULT_FILTERS: UserFilters = { search: '', status: 'all', verified: 'all', role: 'all' }

export function Users({ adminClient, currentUserId, onDetailBack }: { adminClient: AdminClient; currentUserId: string; onDetailBack: (back: (() => void) | null) => void }) {
  const { t } = useTranslation('admin')
  const mountedRef = useRef(true)
  useEffect(() => () => { mountedRef.current = false }, [])

  const [draftFilters, setDraftFilters] = useState<UserFilters>(DEFAULT_FILTERS)
  const [appliedFilters, setAppliedFilters] = useState<UserFilters>(DEFAULT_FILTERS)
  const [list, setList] = useState<UsersResponse | null>(null)
  const [listError, setListError] = useState('')
  const [listLoading, setListLoading] = useState(true)
  const [cursorStack, setCursorStack] = useState<(string | null)[]>([null])
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AdminUserDetailResponse | null>(null)
  const [detailError, setDetailError] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)

  const [pendingAction, setPendingAction] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState('')
  const [confirmAction, setConfirmAction] = useState<'delete' | 'revoke_all_devices' | null>(null)
  const [confirmPassword, setConfirmPassword] = useState('')

  const loadList = useCallback(async (cursor: string | null, filters: UserFilters, signal?: AbortSignal) => {
    setListLoading(true)
    setListError('')
    try {
      setList(await adminClient.listUsers({
        search: filters.search.trim() || undefined,
        status: filters.status,
        verified: filters.verified,
        role: filters.role,
        cursor,
        limit: 100,
      }, signal))
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setListError(errorText(error, t))
    } finally {
      setListLoading(false)
    }
  }, [adminClient, t])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    void adminClient.listUsers({ status: 'all', verified: 'all', role: 'all', cursor: null, limit: 100 }, controller.signal).then(
      (page) => { if (active) { setList(page); setListLoading(false) } },
      (error: unknown) => {
        if (!active) return
        if (!(error instanceof Error && error.name === 'AbortError')) setListError(errorText(error, t))
        setListLoading(false)
      },
    )
    return () => { active = false; controller.abort() }
  }, [adminClient, t])

  const applyFilters = useCallback(() => {
    setAppliedFilters(draftFilters)
    setCursorStack([null])
    setSelectedId(null)
    setDetail(null)
    setMoreFiltersOpen(false)
    void loadList(null, draftFilters)
  }, [draftFilters, loadList])

  const clearFilters = useCallback(() => {
    setDraftFilters(DEFAULT_FILTERS)
    setAppliedFilters(DEFAULT_FILTERS)
    setCursorStack([null])
    setSelectedId(null)
    setDetail(null)
    setMoreFiltersOpen(false)
    void loadList(null, DEFAULT_FILTERS)
  }, [loadList])

  const nextPage = useCallback(() => {
    if (!list?.has_more || !list.next_cursor) return
    const nextStack = [...cursorStack, list.next_cursor]
    setCursorStack(nextStack)
    void loadList(list.next_cursor, appliedFilters)
  }, [appliedFilters, cursorStack, list, loadList])

  const previousPage = useCallback(() => {
    if (cursorStack.length < 2) return
    const nextStack = cursorStack.slice(0, -1)
    setCursorStack(nextStack)
    void loadList(nextStack[nextStack.length - 1] ?? null, appliedFilters)
  }, [appliedFilters, cursorStack, loadList])

  // Generation guard for selectUser: rapid clicks must not let an older
  // detail response overwrite a newer selection.
  const selectUserGenerationRef = useRef(0)
  const selectUser = useCallback(async (userId: string, signal?: AbortSignal) => {
    const generation = selectUserGenerationRef.current + 1
    selectUserGenerationRef.current = generation
    setSelectedId(userId)
    setDetail(null)
    setDetailError('')
    setConfirmAction(null)
    setConfirmPassword('')
    setActionMessage('')
    setDetailLoading(true)
    try {
      const response = await adminClient.getUserDetail(userId, null, 10, signal)
      if (signal?.aborted) return
      if (selectUserGenerationRef.current !== generation) return
      setDetail(response)
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      if (selectUserGenerationRef.current !== generation) return
      setDetailError(errorText(error, t))
    } finally {
      if (selectUserGenerationRef.current === generation) setDetailLoading(false)
    }
  }, [adminClient, t])

  const refreshCurrent = useCallback(async (options?: { skipDetail?: boolean }) => {
    void loadList(cursorStack[cursorStack.length - 1] ?? null, appliedFilters)
    if (selectedId && !options?.skipDetail) {
      try {
        const response = await adminClient.getUserDetail(selectedId, null, 10)
        if (!mountedRef.current) return
        setDetail(response)
      } catch (error) {
        // The selected user may have been deleted (by this action or another
        // admin): a 404 means the detail is gone, not that the refresh
        // failed — clear the selection instead of overwriting the success
        // message with an error.
        if (error instanceof AdminApiError && error.status === 404) {
          if (mountedRef.current) {
            setSelectedId(null)
            setDetail(null)
            setDetailError('')
          }
          return
        }
        throw error
      }
    }
  }, [adminClient, appliedFilters, cursorStack, loadList, selectedId])

  const runDirectAction = useCallback(async (action: 'disable' | 'enable' | 'make_admin' | 'remove_admin', user: AdminUserListItem) => {
    setPendingAction(action)
    setActionMessage('')
    try {
      if (action === 'disable') await adminClient.disableUser(user.id)
      else if (action === 'enable') await adminClient.enableUser(user.id)
      else if (action === 'make_admin') await adminClient.makeAdmin(user.id)
      else await adminClient.removeAdmin(user.id)
      if (!mountedRef.current) return
      setActionMessage(t('users.actionDone'))
      await refreshCurrent()
    } catch (error) {
      if (mountedRef.current) setActionMessage(actionErrorText(error, t))
    } finally {
      if (mountedRef.current) setPendingAction(null)
    }
  }, [adminClient, refreshCurrent, t])

  const runPasswordAction = useCallback(async () => {
    if (!selectedId || !confirmAction || confirmPassword === '' || pendingAction) return
    setPendingAction(confirmAction)
    setActionMessage('')
    try {
      if (confirmAction === 'delete') await adminClient.deleteUser(selectedId, confirmPassword)
      else await adminClient.revokeAllDevices(selectedId, confirmPassword)
      if (!mountedRef.current) return
      setActionMessage(t('users.actionDone'))
      setConfirmAction(null)
      setConfirmPassword('')
      if (confirmAction === 'delete') {
        setSelectedId(null)
        setDetail(null)
      }
      // After a delete the detail no longer exists: skip its reload so the
      // success message is not overwritten by a 404.
      await refreshCurrent(confirmAction === 'delete' ? { skipDetail: true } : undefined)
    } catch (error) {
      if (mountedRef.current) setActionMessage(actionErrorText(error, t))
    } finally {
      if (mountedRef.current) setPendingAction(null)
    }
  }, [adminClient, confirmAction, confirmPassword, pendingAction, refreshCurrent, selectedId, t])

  const revokeDevice = useCallback(async (deviceId: string) => {
    setPendingAction(`revoke-device-${deviceId}`)
    setActionMessage('')
    try {
      await adminClient.revokeDevice(deviceId)
      if (!mountedRef.current) return
      setActionMessage(t('users.deviceRevoked'))
      await refreshCurrent()
    } catch (error) {
      if (mountedRef.current) setActionMessage(actionErrorText(error, t))
    } finally {
      if (mountedRef.current) setPendingAction(null)
    }
  }, [adminClient, refreshCurrent, t])

  const selectedUser: AdminUserListItem | null = detail?.user ?? null
  const loginHistory = detail === null ? [] : detail.login_history.items.slice(0, 10)
  const activeDevices = detail === null ? [] : detail.devices.filter((device) => device.revoked_at === null)
  const isSelf = selectedUser !== null && selectedUser.id === currentUserId

  const backToList = useCallback(() => {
    setSelectedId(null)
    setDetail(null)
    setDetailError('')
    setConfirmAction(null)
    setConfirmPassword('')
    setActionMessage('')
  }, [])

  useEffect(() => {
    // NOTE: wrap in an updater that RETURNS backToList. Passing backToList
    // directly would make React invoke it as a state updater (and bounce
    // straight back to the list), because a function passed to a setter is
    // treated as (prev) => next, not as the new value.
    onDetailBack(selectedId !== null ? () => backToList : null)
  }, [selectedId, backToList, onDetailBack])

  const moreFiltersCount = (draftFilters.verified !== 'all' ? 1 : 0) + (draftFilters.role !== 'all' ? 1 : 0)

  if (selectedId !== null) {
    return (
      <>
        <Card className="mt-4">
          <CardHeader>
            <div className="flex items-start gap-4">
              {selectedUser === null ? null : (
                <UserAvatar displayName={selectedUser.display_name} avatarUrl={selectedUser.avatar_url} email={selectedUser.email} className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary text-lg font-medium text-primary-foreground" />
              )}
              <div className="min-w-0 flex-1">
                <CardTitle id="admin-user-detail-title" className="truncate text-lg tracking-tight">{selectedUser === null ? (detailLoading ? t('loading') : t('users.selectUserHint')) : (selectedUser.display_name ?? selectedUser.email)}</CardTitle>
                {selectedUser === null ? null : (
                  <>
                    <p className="mt-0.5 truncate text-sm text-muted-foreground">{selectedUser.email}</p>
                    <div className="mt-2"><UserBadges user={selectedUser} /></div>
                  </>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {detailError ? <Alert variant="destructive"><AlertDescription>{detailError}</AlertDescription></Alert> : null}
            {detailLoading ? <p className="text-xs leading-relaxed text-muted-foreground" role="status">{t('loading')}</p> : null}
            {selectedUser === null ? null : (
              <InfoGrid fields={[
                { label: t('users.columns.created_at'), value: formatDateTime(selectedUser.created_at) },
                { label: t('users.columns.last_login_at'), value: formatDateTime(selectedUser.last_login_at) },
                { label: t('users.columns.email_verified_at'), value: formatDateTime(selectedUser.email_verified_at) },
                { label: t('users.columns.device_count'), value: String(selectedUser.device_count) },
                { label: t('users.columns.ciphertext_total_bytes'), value: formatBytes(selectedUser.ciphertext_total_bytes) },
              ]} />
            )}
          </CardContent>
        </Card>

        <div className="mt-4 grid grid-cols-2 gap-4 max-[760px]:grid-cols-1">
          <Card>
            <CardHeader>
              <CardTitle id="admin-user-devices-title">{t('users.devicesTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              {detail === null ? (
                <p className="text-xs leading-relaxed text-muted-foreground">{detailLoading ? t('loading') : t('users.selectUserHint')}</p>
              ) : activeDevices.length === 0 ? (
                <p className="text-xs leading-relaxed text-muted-foreground">{t('users.devicesEmpty')}</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {activeDevices.map((device) => (
                    <div key={device.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-muted px-3 py-2.5">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-background text-muted-foreground"><Smartphone className="size-4" aria-hidden="true" /></span>
                      <div className="min-w-0 flex-1">
                        <strong className="block truncate text-sm font-medium">{device.device_name}</strong>
                        <span className="block truncate text-xs text-muted-foreground">{device.device_type} · {formatDate(device.created_at)} · {t('users.columns.last_login_at')} {formatDate(device.last_login_at)}</span>
                      </div>
                      <Button type="button" disabled={pendingAction !== null} onClick={() => void revokeDevice(device.id)} variant="outline" size="sm">{t('users.revokeDevice')}</Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle id="admin-user-login-title">{t('users.loginHistoryTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              {detail === null ? (
                <p className="text-xs leading-relaxed text-muted-foreground">{detailLoading ? t('loading') : t('users.selectUserHint')}</p>
              ) : loginHistory.length === 0 ? (
                <p className="text-xs leading-relaxed text-muted-foreground">{t('users.loginHistoryEmpty')}</p>
              ) : (
                <div className="flex flex-col gap-2">
                  {loginHistory.map((entry) => (
                    <div key={entry.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-muted px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <strong className="block text-sm font-medium">{formatDateTime(entry.created_at)}</strong>
                        <span className="block truncate text-xs text-muted-foreground">{entry.device_name ?? '—'} · {entry.ip_address ?? '—'}</span>
                        {entry.user_agent ? <span className="block truncate text-xs text-muted-foreground">{entry.user_agent}</span> : null}
                        {entry.failure_code ? <span className="block truncate text-xs text-destructive">{entry.failure_code}</span> : null}
                      </div>
                      {entry.result === 'success' ? (
                        <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">{t('users.loginSuccess')}</Badge>
                      ) : (
                        <Badge variant="destructive">{t('users.loginFailed')}</Badge>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle id="admin-user-actions-title">{t('users.actionsTitle')}</CardTitle>
            <CardDescription>{selectedUser === null ? (detailLoading ? t('loading') : t('users.selectUserHint')) : selectedUser.email}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">{t('users.statusLabel')}</p>
              <div className="flex flex-wrap gap-2">
                {(['disable', 'enable'] as const).map((action) => {
                  const disabled = selectedUser === null || pendingAction !== null ||
                    (action === 'disable' && selectedUser?.disabled_at !== null) ||
                    (action === 'enable' && selectedUser?.disabled_at === null)
                  return (
                    <Button key={action} type="button" disabled={disabled} onClick={() => { if (selectedUser !== null) void runDirectAction(action, selectedUser) }} variant="outline">
                      {t(`users.actions.${action}`)}
                    </Button>
                  )
                })}
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">{t('users.roleLabel')}</p>
              <div className="flex flex-wrap gap-2">
                {(['make_admin', 'remove_admin'] as const).map((action) => {
                  const disabled = selectedUser === null || pendingAction !== null ||
                    (action === 'make_admin' && selectedUser?.is_admin === true) ||
                    (action === 'remove_admin' && (selectedUser?.is_admin !== true || isSelf || selectedUser?.is_super_admin === true))
                  return (
                    <Button key={action} type="button" disabled={disabled} onClick={() => { if (selectedUser !== null) void runDirectAction(action, selectedUser) }} variant="outline">
                      {t(`users.actions.${action}`)}
                    </Button>
                  )
                })}
              </div>
            </div>
            <div className="space-y-2 border-t pt-4">
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={selectedUser === null || pendingAction !== null || isSelf || selectedUser?.is_super_admin === true} onClick={() => { setConfirmAction('delete'); setConfirmPassword(''); setActionMessage('') }} variant="destructive">
                  {t('users.actions.delete')}
                </Button>
                <Button type="button" disabled={selectedUser === null || pendingAction !== null} onClick={() => { setConfirmAction('revoke_all_devices'); setConfirmPassword(''); setActionMessage('') }} variant="outline">
                  {t('users.revokeAllDevices')}
                </Button>
              </div>
            </div>
            {confirmAction !== null && selectedUser !== null ? (
              <div className="grid gap-2 rounded-lg border bg-muted p-3">
                <strong className="text-xs text-foreground">{confirmAction === 'delete' ? t('users.confirmDelete') : t('users.confirmRevokeAll')}</strong>
                <div className="grid gap-1.5">
                  <Label>{t('users.adminPasswordLabel')}</Label>
                  <Input type="password" autoComplete="current-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
                </div>
                <div className="flex gap-2">
                  <Button type="button" disabled={confirmPassword === '' || pendingAction !== null} onClick={() => void runPasswordAction()} variant="outline">{pendingAction !== null ? t('loading') : t('confirm')}</Button>
                  <Button type="button" disabled={pendingAction !== null} onClick={() => { setConfirmAction(null); setConfirmPassword('') }} variant="outline">{t('cancel')}</Button>
                </div>
              </div>
            ) : null}
            {actionMessage ? <p className="text-xs leading-relaxed text-muted-foreground" role="status">{actionMessage}</p> : null}
            <p className="text-xs leading-relaxed text-muted-foreground">{t('users.deleteRequirement')}</p>
          </CardContent>
        </Card>
      </>
    )
  }

  return (
    <>
      {listError ? <Alert variant="destructive"><AlertDescription>{listError}</AlertDescription></Alert> : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={draftFilters.search} onChange={(event) => setDraftFilters((prev) => ({ ...prev, search: event.target.value }))} placeholder={t('users.searchPlaceholder')} className="pl-8" />
        </div>
        <Select value={draftFilters.status} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, status: value as UserFilters['status'] }))}>
          <SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ADMIN_USER_FILTER_OPTIONS.status.map((value) => (
              <SelectItem key={value} value={value}>{t(`users.status.${value}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Popover open={moreFiltersOpen} onOpenChange={setMoreFiltersOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline">
              <SlidersHorizontal size={16} aria-hidden="true" />
              {t('users.moreFilters')}
              {moreFiltersCount > 0 ? <Badge variant="secondary" className="ml-1">{moreFiltersCount}</Badge> : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[320px] space-y-4">
            <div className="grid gap-1.5">
              <Label>{t('users.verifiedLabel')}</Label>
              <Select value={draftFilters.verified} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, verified: value as UserFilters['verified'] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ADMIN_USER_FILTER_OPTIONS.verified.map((value) => (
                    <SelectItem key={value} value={value}>{t(`users.verified.${value}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>{t('users.roleLabel')}</Label>
              <Select value={draftFilters.role} onValueChange={(value) => setDraftFilters((prev) => ({ ...prev, role: value as UserFilters['role'] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ADMIN_USER_FILTER_OPTIONS.role.map((value) => (
                    <SelectItem key={value} value={value}>{t(`users.roles.${value}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </PopoverContent>
        </Popover>
        <Button type="button" disabled={listLoading} onClick={applyFilters}>{t('users.applyFilters')}</Button>
        <Button type="button" disabled={listLoading} onClick={clearFilters} variant="ghost" size="icon" aria-label={t('users.clearFilters')} className="text-destructive hover:text-destructive">
          <Trash2 size={16} aria-hidden="true" />
        </Button>
      </div>

      <Card className="mt-4">
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <Table className="min-w-[880px]">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="text-center" />
                  <TableHead scope="col" className="text-center">{t('users.columns.display_name')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('users.columns.email')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('users.roleLabel')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('users.columns.created_at')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('users.columns.last_login_at')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('users.columns.device_count')}</TableHead>
                  <TableHead scope="col" className="text-center">{t('users.columns.ciphertext_total_bytes')}</TableHead>
                </TableRow>
              </TableHeader>
            <TableBody>
              {listLoading && list === null ? (
                <TableRow><TableCell colSpan={8} className="h-[92px] text-center text-xs text-muted-foreground">{t('loading')}</TableCell></TableRow>
              ) : list !== null && list.users.length > 0 ? list.users.map((user) => (
                <TableRow key={user.id} onClick={() => void selectUser(user.id)} className="cursor-pointer hover:bg-muted/50">
                  <TableCell className="px-2 py-3 text-center">
                    <UserAvatar displayName={user.display_name} avatarUrl={user.avatar_url} email={user.email} className="mx-auto flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground" />
                  </TableCell>
                  <TableCell className="px-2 py-3 text-center">
                    <button type="button" onClick={(event) => { event.stopPropagation(); void selectUser(user.id) }} className="block w-full cursor-pointer truncate border-0 bg-transparent p-0 text-center text-sm font-medium text-foreground hover:text-primary">{user.display_name ?? user.email}</button>
                  </TableCell>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{user.email}</TableCell>
                  <TableCell className="px-2 py-3 text-center"><UserBadges user={user} className="justify-center" /></TableCell>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDate(user.created_at)}</TableCell>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDate(user.last_login_at)}</TableCell>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{user.device_count}</TableCell>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatBytes(user.ciphertext_total_bytes)}</TableCell>
                </TableRow>
              )) : (
                <TableRow><TableCell colSpan={8} className="h-[92px] text-center text-xs text-muted-foreground">{t('users.noUsers')}</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </div>
          <div className="flex items-center justify-between gap-3 text-xs leading-relaxed text-muted-foreground max-[430px]:flex-col max-[430px]:items-start">
            <span>{list === null ? '—' : `${t('users.totalCount', { count: list.total_count })}`}</span>
            <div className="flex items-center gap-2">
              <Button type="button" disabled={cursorStack.length < 2 || listLoading} onClick={previousPage} aria-label={t('audit.previousPage')} variant="outline" size="icon" className="size-7">‹</Button>
              <Button type="button" disabled={!list?.has_more || listLoading} onClick={nextPage} aria-label={t('audit.nextPage')} variant="outline" size="icon" className="size-7"><ChevronRight size={16} aria-hidden="true" /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  )
}

function errorText(error: unknown, t: AdminTFunction): string {
  if (error instanceof AdminApiError) {
    if (error.message && error.message !== error.code) return `${t('loadFailed')} ${error.message}`
    return `${t('loadFailed')} (${error.code})`
  }
  if (error instanceof Error && error.name === 'AbortError') return ''
  return t('loadFailed')
}
