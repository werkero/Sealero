import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Activity, Bug, ChevronLeft, Database, Eye, HeartPulse, LayoutGrid, Mail, Megaphone, MoreVertical, Pencil, Plus, ScrollText, Search, Settings, Shield, ShieldAlert, SlidersHorizontal, Smartphone, Trash2, TrendingDown, TrendingUp, UserPlus, Users as UsersIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { BackendShell } from '../App'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/ui/card'
import { Checkbox } from '../components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui/dropdown-menu'
import { SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '../components/ui/sidebar'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { UserAvatar } from '../components/UserAvatar'
import { InfoGrid } from '../features/admin/info-grid'
import { PermissionChips } from '../features/admin/permission-chips'
import { TablePagination } from '../features/admin/table-pagination'
import type { AppearancePreference } from '../features/settings/preferences'
import type { VaultIdentity } from '../client/contracts'
import { AdminApiError, createAdminClient, type AdminClient } from '../client/admin'
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_SETTING_FIELDS,
  sanitizeAuditMetadata,
  type AdminAuditResponse,
  type AdminAuditRow,
  type AdminOverviewResponse,
  type AdminPermission,
  type AdminRole,
  type AdminOverviewTrendResponse,
  type AdminSettingKey,
  type AdminUserListItem,
  type AdminSettings,
  type AdminSettingsResponse,
  type AdminSettingsUpdate,
} from '../features/admin/contract'
import {
  cumulativeTotals,
  MetricBarSparkline,
  MetricSparkline,
  OverviewTrendChart,
  percentChange,
  RoleDonut,
  type RoleSlice,
} from '../features/admin/overview-charts'


/** i18n suffix for each permission key (admin.json `permissions.descriptions.*`). */
const permissionDescriptionKey: Record<string, string> = {
  'overview:read': 'overviewRead',
  'users:read': 'usersRead',
  'users:manage': 'usersManage',
  'settings:manage': 'settingsManage',
  'audit:read': 'auditRead',
  'roles:manage': 'rolesManage',
  'dump:read': 'dumpRead',
}

type AdminSection = 'overview' | 'users' | 'roles' | 'settings' | 'audit' | 'security' | 'health' | 'errors' | 'announcements'
const Users = lazy(() => import('./Users').then(({ Users: component }) => ({ default: component })))
const Security = lazy(() => import('./Security').then(({ Security: component }) => ({ default: component })))
const Health = lazy(() => import('./Health').then(({ Health: component }) => ({ default: component })))
const Errors = lazy(() => import('./Errors').then(({ Errors: component }) => ({ default: component })))
const Announcements = lazy(() => import('./Announcements').then(({ Announcements: component }) => ({ default: component })))
import type { SecurityTab } from './Security'

/** Sub-view inside the System Settings section. */
type AdminSettingsView = 'general' | 'smtp' | 'dump'

/** The six SMTP settings live on their own submenu page. */
const SMTP_SETTING_KEYS: ReadonlySet<AdminSettingKey> = new Set(['smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'smtp_from', 'smtp_secure'])
const GENERAL_SETTING_FIELDS = ADMIN_SETTING_FIELDS.filter((field) => !SMTP_SETTING_KEYS.has(field.key))
const SMTP_SETTING_FIELDS = ADMIN_SETTING_FIELDS.filter((field) => SMTP_SETTING_KEYS.has(field.key))
/** SMTP field groups for the refactored SMTP page layout. */
const SMTP_SERVER_FIELDS = SMTP_SETTING_FIELDS.filter((field) => field.key === 'smtp_host' || field.key === 'smtp_port' || field.key === 'smtp_secure')
const SMTP_AUTH_FIELDS = SMTP_SETTING_FIELDS.filter((field) => field.key === 'smtp_user' || field.key === 'smtp_pass')
const SMTP_SENDER_FIELDS = SMTP_SETTING_FIELDS.filter((field) => field.key === 'smtp_from')
/** General settings field groups for the refactored System Settings page layout. */
const GENERAL_BASIC_FIELDS = GENERAL_SETTING_FIELDS.filter((field) => field.key === 'server_name' || field.key === 'max_vault_size_mb')
const GENERAL_REGISTRATION_FIELDS = GENERAL_SETTING_FIELDS.filter((field) => field.key === 'allow_registration' || field.key === 'require_email_verification')
const GENERAL_MIN_VERSION_FIELDS = GENERAL_SETTING_FIELDS.filter((field) => field.key === 'min_app_version_android' || field.key === 'min_app_version_ios' || field.key === 'min_app_version_web')

/**
 * System Settings sidebar menu. Shown in place of the main admin menu while
 * the settings section is open, mirroring the vault Settings menu
 * (SettingsSidebarNav in App.tsx): back button + centered title + menu items.
 */
function AdminSettingsSidebarNav({ view, onSelect, onBack }: {
  view: AdminSettingsView
  onSelect: (view: AdminSettingsView) => void
  onBack: () => void
}) {
  const { t } = useTranslation(['admin', 'common'])
  const items = [
    { id: 'general' as const, icon: Settings, label: t('settings.title') },
    { id: 'smtp' as const, icon: Mail, label: 'SMTP' },
    { id: 'dump' as const, icon: Database, label: t('dump.title') },
  ]
  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <div className="relative mt-3 flex h-10 items-center px-2">
          <button type="button" onClick={onBack} aria-label={t('common:footerBackHome')} title={t('common:footerBackHome')} className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground">
            <ChevronLeft className="size-[18px]" aria-hidden="true" />
          </button>
          <span className="absolute left-1/2 -translate-x-1/2 text-sm font-semibold group-data-[collapsible=icon]:hidden">{t('settings.title')}</span>
        </div>
        <SidebarMenu className="mt-3 gap-2">
          {items.map((item) => {
            const Icon = item.icon
            return (
              <SidebarMenuItem key={item.id}>
                <SidebarMenuButton isActive={view === item.id} tooltip={item.label} onClick={() => onSelect(item.id)} className="h-10 [&>svg]:size-[18px] data-[active=true]:bg-primary/10 data-[active=true]:text-primary">
                  <Icon />
                  <span className="group-data-[collapsible=icon]:hidden">{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function AdminSecuritySidebarNav({ view, onSelect, onBack }: {
  view: SecurityTab
  onSelect: (view: SecurityTab) => void
  onBack: () => void
}) {
  const { t } = useTranslation(['admin', 'common'])
  const items = [
    { id: 'overview' as const, icon: LayoutGrid, label: t('security.tabsOverview') },
    { id: 'alerts' as const, icon: ShieldAlert, label: t('security.tabsAlerts') },
    { id: 'logins' as const, icon: Activity, label: t('security.tabsLogins') },
    { id: 'devices' as const, icon: Smartphone, label: t('security.tabsDevices') },
  ]
  return (
    <SidebarGroup>
      <SidebarGroupContent>
        <div className="relative mt-3 flex h-10 items-center px-2">
          <button type="button" onClick={onBack} aria-label={t('common:footerBackHome')} title={t('common:footerBackHome')} className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground">
            <ChevronLeft className="size-[18px]" aria-hidden="true" />
          </button>
          <span className="absolute left-1/2 -translate-x-1/2 text-sm font-semibold group-data-[collapsible=icon]:hidden">{t('security.title')}</span>
        </div>
        <SidebarMenu className="mt-3 gap-2">
          {items.map((item) => {
            const Icon = item.icon
            return (
              <SidebarMenuItem key={item.id}>
                <SidebarMenuButton isActive={view === item.id} tooltip={item.label} onClick={() => onSelect(item.id)} className="h-10 [&>svg]:size-[18px] data-[active=true]:bg-primary/10 data-[active=true]:text-primary">
                  <Icon />
                  <span className="group-data-[collapsible=icon]:hidden">{item.label}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

type AdminTFunction = TFunction<'admin', undefined>

function formatDateTime(value: string | null): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

/** Short form of a UUID for table cells; the full value stays in the title tooltip. */
function shortId(value: string | null): string {
  if (value === null) return '—'
  return value.length > 8 ? `${value.slice(0, 8)}…` : value
}

/** Destructive tone for actions that remove access; everything else is neutral. */
function auditActionTone(action: string): 'secondary' | 'destructive' {
  return action === 'user_delete' || action === 'device_revoke' ? 'destructive' : 'secondary'
}

/** Maps a failed admin request to display copy; the server code is kept so the cause stays visible. */
function errorText(error: unknown, t: AdminTFunction): string {
  if (error instanceof AdminApiError) {
    if (error.code === 'invalid_credentials') return t('dump.wrongPassword')
    if (error.code === 'admin_action_forbidden') return t('users.actionForbidden')
    if (error.message && error.message !== error.code) return `${t('loadFailed')} ${error.message}`
    return `${t('loadFailed')} (${error.code})`
  }
  if (error instanceof Error && error.name === 'AbortError') return ''
  return t('loadFailed')
}

type SettingsDraft = Partial<Record<AdminSettingKey, string | boolean>>

function settingsRecord(settings: AdminSettings): Partial<Record<AdminSettingKey, string | number | boolean | null>> {
  return settings as Partial<Record<AdminSettingKey, string | number | boolean | null>>
}

function draftFromSettings(settings: AdminSettings): SettingsDraft {
  const draft: SettingsDraft = {}
  for (const field of ADMIN_SETTING_FIELDS) {
    if (field.key === 'smtp_pass') continue
    const value = settingsRecord(settings)[field.key]
    if (typeof value === 'boolean') draft[field.key] = value
    else if (value === null || value === undefined) draft[field.key] = ''
    else draft[field.key] = String(value)
  }
  return draft
}

const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

/**
 * Parses the draft into a PUT body of changed keys only. Returns the key of
 * the first value that fails client-side validation, so the form can name it.
 */
function buildSettingsUpdates(draft: SettingsDraft, current: AdminSettings): { updates: AdminSettingsUpdate; errorKey: AdminSettingKey | null } {
  const updates: AdminSettingsUpdate = {}
  for (const field of ADMIN_SETTING_FIELDS) {
    const raw = draft[field.key]
    if (field.key === 'smtp_pass') {
      if (typeof raw === 'string' && raw !== '') updates.smtp_pass = raw
      continue
    }
    const currentValue = settingsRecord(current)[field.key] ?? null
    let value: string | number | boolean | null
    if (field.kind === 'boolean') {
      value = raw === true
    } else if (typeof raw !== 'string' || raw === '') {
      value = null
    } else if (field.kind === 'integer' || field.kind === 'nullable-integer') {
      if (!/^[0-9]+$/.test(raw)) return { updates, errorKey: field.key }
      value = Number(raw)
    } else {
      value = raw
    }
    if (field.key === 'server_name' && (typeof value !== 'string' || value.trim().length < 1 || [...value.trim()].length > 100)) {
      return { updates, errorKey: field.key }
    }
    if (field.key === 'max_vault_size_mb' && (typeof value !== 'number' || value < 1 || value > 1024)) {
      return { updates, errorKey: field.key }
    }
    if (field.key === 'smtp_port' && value !== null && (typeof value !== 'number' || value < 1 || value > 65535)) {
      return { updates, errorKey: field.key }
    }
    if (field.key === 'smtp_from' && value !== null && (typeof value !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))) {
      return { updates, errorKey: field.key }
    }
    if (
      (field.key === 'min_app_version_android' || field.key === 'min_app_version_ios' || field.key === 'min_app_version_web') &&
      value !== null && (typeof value !== 'string' || !SEMVER_PATTERN.test(value))
    ) {
      return { updates, errorKey: field.key }
    }
    if (value !== currentValue) updates[field.key] = value
  }
  return { updates, errorKey: null }
}

export function Console({ user, appearancePreference, onNavigate, getAccessToken, refreshAccessToken, currentUserId, onAppearanceChange, onLogout }: {
  user: VaultIdentity
  appearancePreference: AppearancePreference
  onNavigate: (path: string) => void
  getAccessToken: () => string | null
  /** Shared token refresher (the vault adapter's); the admin client calls it on 401. */
  refreshAccessToken: (signal?: AbortSignal) => Promise<string>
  currentUserId: string
  onAppearanceChange: (preference: AppearancePreference) => void
  onLogout: () => void
}) {
  const { t } = useTranslation(['admin', 'common'])
  const [section, setSection] = useState<AdminSection>('overview')
  const [settingsView, setSettingsView] = useState<AdminSettingsView>('general')
  const [securityView, setSecurityView] = useState<SecurityTab>('overview')
  const [userDetailBack, setUserDetailBack] = useState<(() => void) | null>(null)
  const [announcementDetailBack, setAnnouncementDetailBack] = useState<(() => void) | null>(null)
  const [announcementCreateKey, setAnnouncementCreateKey] = useState(0)
  const sections: AdminSection[] = ['overview', 'users', 'roles', 'settings', 'audit', 'security', 'health', 'errors', 'announcements']
  const adminClient: AdminClient = useMemo(
    () => createAdminClient({ getAccessToken, refreshAccessToken, onSessionExpired: onLogout }),
    [getAccessToken, refreshAccessToken, onLogout],
  )

  const [myPermissions, setMyPermissions] = useState<readonly string[] | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    void adminClient.getMyPermissions(controller.signal).then(
      (data) => { if (active) setMyPermissions(data.permissions) },
      () => { if (active) setMyPermissions([]) },
    )
    return () => { active = false; controller.abort() }
  }, [adminClient])

  const can = useCallback(
    (key: string) => myPermissions === null ? true : myPermissions.includes(key),
    [myPermissions],
  )
  const visibleSections = sections.filter((item) =>
    item === 'overview' ? can('overview:read')
      : item === 'users' ? can('users:read')
      : item === 'roles' ? can('roles:manage')
      : item === 'settings' ? can('settings:manage')
      : item === 'health' ? can('settings:manage')
      : can('audit:read'),
  )

  useEffect(() => {
    if (myPermissions !== null && !visibleSections.includes(section)) {
      setSection(visibleSections[0] ?? 'overview')
    }
  }, [myPermissions, section, visibleSections])

  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null)
  const [overviewError, setOverviewError] = useState('')
  const [overviewLoading, setOverviewLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    void adminClient.getOverview(controller.signal).then(
      (data) => { if (active) { setOverview(data); setOverviewLoading(false) } },
      (error: unknown) => {
        if (!active) return
        if (!(error instanceof Error && error.name === 'AbortError')) setOverviewError(errorText(error, t))
        setOverviewLoading(false)
      },
    )
    return () => { active = false; controller.abort() }
  }, [adminClient, t])

  const [trendDays, setTrendDays] = useState<7 | 14 | 30>(14)
  const [trend, setTrend] = useState<AdminOverviewTrendResponse | null>(null)
  const [trendError, setTrendError] = useState('')
  const [trendLoading, setTrendLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setTrendLoading(true)
    void adminClient.getOverviewTrend(trendDays, controller.signal).then(
      (data) => { if (active) { setTrend(data); setTrendLoading(false) } },
      (error: unknown) => {
        if (!active) return
        if (!(error instanceof Error && error.name === 'AbortError')) setTrendError(errorText(error, t))
        setTrendLoading(false)
      },
    )
    return () => { active = false; controller.abort() }
  }, [adminClient, t, trendDays])

  // Overview extras: role distribution (donut) + recent activity. One user
  // list serves both (role counts + actor display names). Best-effort: a
  // failure here leaves the two panels empty instead of breaking the page.
  const [overviewUsers, setOverviewUsers] = useState<readonly AdminUserListItem[] | null>(null)
  const [recentAudit, setRecentAudit] = useState<readonly AdminAuditRow[] | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    void adminClient.listUsers({ limit: 100 }, controller.signal).then(
      (data) => { if (active) setOverviewUsers(data.users) },
      () => { if (active) setOverviewUsers([]) },
    )
    void adminClient.listAudit({ limit: 5 }, controller.signal).then(
      (data) => { if (active) setRecentAudit(data.items) },
      () => { if (active) setRecentAudit([]) },
    )
    return () => { active = false; controller.abort() }
  }, [adminClient])

  const overviewUserNames = useMemo(
    () => new Map((overviewUsers ?? []).map((user) => [user.id, user.display_name?.trim() || user.email])),
    [overviewUsers],
  )
  const roleSlices: readonly RoleSlice[] = useMemo(() => {
    const users = overviewUsers ?? []
    return [
      { key: 'superAdmin', label: t('roles.superAdmin'), value: users.filter((user) => user.is_super_admin).length },
      { key: 'admin', label: t('roles.admin'), value: users.filter((user) => user.is_admin && !user.is_super_admin).length },
      { key: 'user', label: t('roles.user'), value: users.filter((user) => !user.is_admin && !user.is_super_admin).length },
    ]
  }, [overviewUsers, t])

  const [roles, setRoles] = useState<readonly AdminRole[] | null>(null)
  const [roleCatalog, setRoleCatalog] = useState<readonly AdminPermission[] | null>(null)
  const [rolesLoading, setRolesLoading] = useState(true)
  const [rolesError, setRolesError] = useState('')
  const [rolesMessage, setRolesMessage] = useState('')
  const [editingRole, setEditingRole] = useState<AdminRole | 'new' | null>(null)
  const [editorName, setEditorName] = useState('')
  const [editorDescription, setEditorDescription] = useState('')
  const [editorKeys, setEditorKeys] = useState<readonly string[]>([])
  const [editorSaving, setEditorSaving] = useState(false)
  const [detailRole, setDetailRole] = useState<AdminRole | null>(null)
  const [detailUsers, setDetailUsers] = useState<readonly AdminUserListItem[] | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [addUserEmail, setAddUserEmail] = useState('')
  const [addUserDialogOpen, setAddUserDialogOpen] = useState(false)
  const [detailPendingUserId, setDetailPendingUserId] = useState<string | null>(null)
  const [confirmDeleteRole, setConfirmDeleteRole] = useState<AdminRole | null>(null)

  const loadRoles = useCallback(async (signal?: AbortSignal) => {
    setRolesLoading(true)
    setRolesError('')
    try {
      const [rolesResponse, permissionsResponse] = await Promise.all([
        adminClient.listRoles(signal),
        adminClient.listPermissions(signal),
      ])
      setRoles(rolesResponse.roles)
      setRoleCatalog(permissionsResponse.permissions)
      setRolesLoading(false)
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') return
      setRolesError(errorText(error, t))
      setRolesLoading(false)
    }
  }, [adminClient, t])

  useEffect(() => {
    if (section !== 'roles') return
    const controller = new AbortController()
    void loadRoles(controller.signal)
    return () => controller.abort()
  }, [loadRoles, section])

  const openRoleEditor = useCallback((role: AdminRole | 'new') => {
    setEditingRole(role)
    setRolesMessage('')
    if (role === 'new') {
      setEditorName('')
      setEditorDescription('')
      setEditorKeys([])
    } else {
      setEditorName(role.name)
      setEditorDescription(role.description ?? '')
      setEditorKeys(role.permission_keys)
    }
  }, [])

  const saveRoleEditor = useCallback(async (event: FormEvent) => {
    event.preventDefault()
    if (editorSaving || editingRole === null) return
    setEditorSaving(true)
    setRolesMessage('')
    try {
      const description = editorDescription.trim() === '' ? null : editorDescription.trim()
      if (editingRole === 'new') {
        await adminClient.createRole({ name: editorName.trim(), description, permission_keys: editorKeys })
      } else {
        await adminClient.updateRole(editingRole.id, { description, permission_keys: editorKeys })
      }
      setRolesMessage(t('roles.actionDone'))
      setEditingRole(null)
      await loadRoles()
    } catch (error: unknown) {
      setRolesMessage(errorText(error, t))
    } finally {
      setEditorSaving(false)
    }
  }, [adminClient, editorDescription, editorKeys, editorName, editorSaving, editingRole, loadRoles, t])

  const deleteRole = useCallback(async () => {
    if (confirmDeleteRole === null) return
    setRolesMessage('')
    try {
      await adminClient.deleteRole(confirmDeleteRole.id)
      setRolesMessage(t('roles.actionDone'))
      setConfirmDeleteRole(null)
      await loadRoles()
    } catch (error: unknown) {
      setRolesMessage(errorText(error, t))
    }
  }, [adminClient, confirmDeleteRole, loadRoles, t])

  const loadDetailUsers = useCallback(async (role: AdminRole, signal?: AbortSignal) => {
    setDetailLoading(true)
    setDetailError('')
    try {
      const response = await adminClient.listRoleUsers(role.id, null, 100, signal)
      setDetailUsers(response.users)
      setDetailLoading(false)
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') return
      setDetailError(errorText(error, t))
      setDetailLoading(false)
    }
  }, [adminClient, t])

  const openRoleDetail = useCallback((role: AdminRole) => {
    setDetailRole(role)
    setDetailUsers(null)
    setAddUserEmail('')
    void loadDetailUsers(role)
  }, [loadDetailUsers])

  const addRoleUser = useCallback(async (event: FormEvent) => {
    event.preventDefault()
    if (detailRole === null || addUserEmail.trim() === '') return
    setRolesMessage('')
    try {
      const found = await adminClient.listUsers({ search: addUserEmail.trim(), status: 'all', verified: 'all', role: 'all', cursor: null, limit: 1 })
      const target = found.users[0]
      if (!target) {
        setRolesMessage(t('roles.userNotFound'))
        return
      }
      await adminClient.assignRole(detailRole.id, target.id)
      setRolesMessage(t('roles.actionDone'))
      setAddUserEmail('')
      setAddUserDialogOpen(false)
      await loadDetailUsers(detailRole)
      await loadRoles()
    } catch (error: unknown) {
      setRolesMessage(errorText(error, t))
    }
  }, [addUserEmail, adminClient, detailRole, loadDetailUsers, loadRoles, t])

  const removeRoleUser = useCallback(async (target: AdminUserListItem) => {
    if (detailRole === null) return
    setDetailPendingUserId(target.id)
    setRolesMessage('')
    try {
      await adminClient.removeRole(detailRole.id, target.id)
      setRolesMessage(t('roles.actionDone'))
      await loadDetailUsers(detailRole)
      await loadRoles()
    } catch (error: unknown) {
      setRolesMessage(errorText(error, t))
    } finally {
      setDetailPendingUserId(null)
    }
  }, [adminClient, detailRole, loadDetailUsers, loadRoles, t])

  const [dumpPassword, setDumpPassword] = useState('')
  const [dumpBusy, setDumpBusy] = useState(false)
  const [dumpMessage, setDumpMessage] = useState('')

  const downloadDump = useCallback(async (event: FormEvent) => {
    event.preventDefault()
    if (dumpBusy || dumpPassword === '') return
    setDumpBusy(true)
    setDumpMessage('')
    try {
      const { filename, blob } = await adminClient.downloadDbDump(dumpPassword)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      anchor.click()
      // Revoking synchronously can truncate the download in some browsers;
      // the Settings page already defers this by the same 1000 ms.
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDumpPassword('')
      setDumpMessage(t('dump.downloaded', { filename }))
    } catch (error) {
      setDumpMessage(errorText(error, t))
    } finally {
      setDumpBusy(false)
    }
  }, [adminClient, dumpBusy, dumpPassword, t])

  const [settingsResponse, setSettingsResponse] = useState<AdminSettingsResponse | null>(null)
  const [settingsError, setSettingsError] = useState('')
  const [settingsLoading, setSettingsLoading] = useState(true)
  const [settingsDraft, setSettingsDraft] = useState<SettingsDraft>({})
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [settingsMessage, setSettingsMessage] = useState('')
  const settingsLoadedRef = useRef(false)

  useEffect(() => {
    if (section !== 'settings' || settingsLoadedRef.current) return
    const controller = new AbortController()
    let active = true
    void adminClient.getSettings(controller.signal).then(
      (response) => {
        if (!active) return
        setSettingsResponse(response)
        setSettingsDraft(draftFromSettings(response.settings))
        settingsLoadedRef.current = true
        setSettingsLoading(false)
      },
      (error: unknown) => {
        if (!active) return
        if (!(error instanceof Error && error.name === 'AbortError')) setSettingsError(errorText(error, t))
        setSettingsLoading(false)
      },
    )
    return () => { active = false; controller.abort() }
  }, [section, adminClient, t])

  const saveSettings = useCallback(async () => {
    if (!settingsResponse || settingsSaving) return
    const { updates, errorKey } = buildSettingsUpdates(settingsDraft, settingsResponse.settings)
    if (errorKey) {
      setSettingsMessage(t('settings.invalidValue', { key: errorKey }))
      return
    }
    if (Object.keys(updates).length === 0) {
      setSettingsMessage(t('settings.saved'))
      return
    }
    setSettingsSaving(true)
    setSettingsMessage('')
    try {
      const response = await adminClient.updateSettings(updates)
      setSettingsResponse(response)
      setSettingsDraft(draftFromSettings(response.settings))
      setSettingsMessage(t('settings.saved'))
    } catch (error) {
      setSettingsMessage(errorText(error, t))
    } finally {
      setSettingsSaving(false)
    }
  }, [adminClient, settingsDraft, settingsResponse, settingsSaving, t])

  const [auditFilters, setAuditFilters] = useState({ actor: '', target: '', action: '', from: '', to: '' })
  const [auditDraft, setAuditDraft] = useState(auditFilters)
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false)
  const [auditPage, setAuditPage] = useState<AdminAuditResponse | null>(null)
  const [auditError, setAuditError] = useState('')
  const [auditLoading, setAuditLoading] = useState(true)
  const [auditCursorStack, setAuditCursorStack] = useState<(string | null)[]>([null])
  const auditLoadedRef = useRef(false)
  /** Actor user id → display name (or email); falls back to the short id when unknown. */
  const [auditUserNames, setAuditUserNames] = useState<ReadonlyMap<string, string>>(new Map())
  /** Row whose full record is shown in the metadata dialog; null when closed. */
  const [auditDetailRow, setAuditDetailRow] = useState<AdminAuditRow | null>(null)

  const loadAudit = useCallback(async (cursor: string | null, filters: typeof auditFilters, signal?: AbortSignal) => {
    setAuditLoading(true)
    setAuditError('')
    try {
      setAuditPage(await adminClient.listAudit({
        actorUserId: filters.actor.trim() || undefined,
        targetUserId: filters.target.trim() || undefined,
        action: filters.action || undefined,
        from: filters.from ? new Date(filters.from).toISOString() : undefined,
        to: filters.to ? new Date(filters.to).toISOString() : undefined,
        cursor,
        limit: 100,
      }, signal))
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return
      setAuditError(errorText(error, t))
    } finally {
      setAuditLoading(false)
    }
  }, [adminClient, t])

  useEffect(() => {
    if (section !== 'audit' || auditLoadedRef.current) return
    const controller = new AbortController()
    let active = true
    void adminClient.listAudit({ cursor: null, limit: 100 }, controller.signal).then(
      (page) => {
        if (!active) return
        setAuditPage(page)
        auditLoadedRef.current = true
        setAuditLoading(false)
      },
      (error: unknown) => {
        if (!active) return
        if (!(error instanceof Error && error.name === 'AbortError')) setAuditError(errorText(error, t))
        setAuditLoading(false)
      },
    )
    // Best-effort: resolve actor ids to names. A failure here never blocks the log.
    void adminClient.listUsers({ cursor: null, limit: 100 }, controller.signal).then(
      (page) => {
        if (!active) return
        setAuditUserNames(new Map(page.users.map((user) => [user.id, user.display_name?.trim() || user.email])))
      },
      () => { /* keep the short-id fallback */ },
    )
    return () => { active = false; controller.abort() }
  }, [section, adminClient, t])

  const applyAuditFilters = useCallback(() => {
    setAuditFilters(auditDraft)
    setAuditCursorStack([null])
    setMoreFiltersOpen(false)
    void loadAudit(null, auditDraft)
  }, [auditDraft, loadAudit])

  const clearAuditFilters = useCallback(() => {
    const empty = { actor: '', target: '', action: '', from: '', to: '' }
    setAuditDraft(empty)
    setAuditFilters(empty)
    setAuditCursorStack([null])
    setMoreFiltersOpen(false)
    void loadAudit(null, empty)
  }, [loadAudit])

  const auditNextPage = useCallback(() => {
    if (!auditPage?.has_more || !auditPage.next_cursor) return
    const nextStack = [...auditCursorStack, auditPage.next_cursor]
    setAuditCursorStack(nextStack)
    void loadAudit(auditPage.next_cursor, auditFilters)
  }, [auditCursorStack, auditFilters, auditPage, loadAudit])

  const auditPreviousPage = useCallback(() => {
    if (auditCursorStack.length < 2) return
    const nextStack = auditCursorStack.slice(0, -1)
    setAuditCursorStack(nextStack)
    void loadAudit(nextStack[nextStack.length - 1] ?? null, auditFilters)
  }, [auditCursorStack, auditFilters, loadAudit])

  const renderOverview = () => {
    const days = trend?.days ?? []
    const last = days[days.length - 1]
    const prev = days[days.length - 2]
    const newDelta = last && prev ? percentChange(last.new_users, prev.new_users) : null
    const activeDelta = last && prev ? percentChange(last.active_users, prev.active_users) : null
    const rangeNew = days.reduce((sum, day) => sum + day.new_users, 0)
    const totalSpark = overview ? cumulativeTotals(days, overview.total_users) : []
    const newSpark = days.map((day) => day.new_users)
    const activeSpark = days.map((day) => day.active_users)
    const formatDelta = (delta: number | null): string | null => {
      if (delta === null) return null
      const rounded = Math.abs(delta) >= 10 ? Math.round(delta) : Math.round(delta * 10) / 10
      return `${delta > 0 ? '+' : ''}${rounded}%`
    }
    const deltaBadge = (delta: number | null, label: string) => {
      const text = formatDelta(delta)
      if (text === null) return null
      return (
        <span className="inline-flex items-center gap-1 text-xs">
          <span className={`inline-flex items-center gap-0.5 font-medium ${delta !== null && delta > 0 ? 'text-emerald-600 dark:text-emerald-400' : delta !== null && delta < 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
            {delta !== null && delta > 0 ? <TrendingUp className="size-3.5" aria-hidden="true" /> : delta !== null && delta < 0 ? <TrendingDown className="size-3.5" aria-hidden="true" /> : null}
            {text}
          </span>
          <span className="text-muted-foreground">{label}</span>
        </span>
      )
    }
    const metrics: {
      key: string
      label: string
      detail: string
      value: string
      chart: 'bar' | 'area'
      sparkline: readonly number[] | null
      sparkColor: string
      delta: React.ReactNode
    }[] = [
      {
        key: 'totalUsers', label: t('overview.totalUsers'), detail: t('overview.allTime'),
        value: overview === null ? '—' : String(overview.total_users), chart: 'bar',
        sparkline: totalSpark, sparkColor: 'var(--primary)',
        delta: days.length === 0 ? null : (
          <span className="inline-flex items-center gap-1 text-xs">
            <span className="inline-flex items-center gap-0.5 font-medium text-emerald-600 dark:text-emerald-400">
              <TrendingUp className="size-3.5" aria-hidden="true" />+{rangeNew}
            </span>
            <span className="text-muted-foreground">{t('overview.newInRange', { days: trendDays })}</span>
          </span>
        ),
      },
      {
        key: 'todayNewUsers', label: t('overview.todayNewUsers'), detail: t('overview.utcDay'),
        value: overview === null ? '—' : String(overview.today_new_users), chart: 'area',
        sparkline: newSpark, sparkColor: 'var(--primary)',
        delta: deltaBadge(newDelta, t('overview.vsYesterday')),
      },
      {
        key: 'todayActiveUsers', label: t('overview.todayActiveUsers'), detail: t('overview.utcDay'),
        value: overview === null ? '—' : String(overview.today_active_users), chart: 'area',
        sparkline: activeSpark, sparkColor: 'oklch(0.6 0.14 162)',
        delta: deltaBadge(activeDelta, t('overview.vsYesterday')),
      },
    ]
    return (
      <>
        {overviewError ? <Alert variant="destructive"><AlertDescription>{overviewError}</AlertDescription></Alert> : null}

        <section className="grid grid-cols-3 gap-4 max-[1100px]:grid-cols-1" aria-label={t('overview.metricsLabel')}>
          {metrics.map(({ key, label, detail, value, chart, sparkline, sparkColor, delta }) => (
            <Card className="h-[148px] gap-0 p-5" key={key}>
              <div className="flex items-center gap-4">
                <div className="shrink-0">
                  <span className="text-sm font-medium leading-snug text-foreground">{label}</span>
                  <strong className="mt-2 block text-4xl font-semibold tabular-nums tracking-tight text-foreground">{overviewLoading && overview === null ? t('loading') : value}</strong>
                  <span className="mt-3 flex min-h-4 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    {delta}
                    {delta ? null : <span>{detail}</span>}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  {sparkline !== null && sparkline.length >= 2 ? (
                    chart === 'bar' ? <MetricBarSparkline values={sparkline} color={sparkColor} /> : <MetricSparkline values={sparkline} color={sparkColor} />
                  ) : null}
                </div>
              </div>
            </Card>
          ))}
        </section>

        <section className="mt-4 grid grid-cols-3 gap-4 max-[1100px]:grid-cols-1">
          <Card className="col-span-2 max-[1100px]:col-span-1">
            <CardHeader>
              <CardTitle id="admin-trend-title">{t('overview.trendTitle', { days: trendDays })}</CardTitle>
              <CardAction>
                <div className="flex gap-1" role="group" aria-label={t('overview.trendTitle', { days: trendDays })}>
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
                : trendLoading && trend === null ? <p className="text-xs text-muted-foreground">{t('loading')}</p>
                : trend === null ? null
                : <OverviewTrendChart days={trend.days} newUsersLabel={t('overview.trendNewUsers')} activeUsersLabel={t('overview.trendActiveUsers')} />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{t('overview.roleDonutTitle')}</CardTitle>
            </CardHeader>
            <CardContent>
              {overviewUsers === null ? <p className="text-xs text-muted-foreground">{t('loading')}</p> : <RoleDonut slices={roleSlices} />}
            </CardContent>
          </Card>
        </section>

        <Card className="mt-4">
          <CardHeader>
            <CardTitle>{t('overview.recentActivityTitle')}</CardTitle>
            <CardAction>
              <Button variant="ghost" size="sm" className="h-7 px-2.5 text-xs" onClick={() => setSection('audit')}>
                {t('overview.viewAll')}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {recentAudit === null ? <p className="text-xs text-muted-foreground">{t('loading')}</p>
              : recentAudit.length === 0 ? <p className="text-xs text-muted-foreground">{t('overview.noRecentActivity')}</p>
              : (
                <ul className="divide-y">
                  {recentAudit.map((row) => (
                    <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 first:pt-0 last:pb-0">
                      <Badge variant={auditActionTone(row.action)}>{auditActionLabel(row.action)}</Badge>
                      <span className="text-xs font-medium text-foreground">{overviewUserNames.get(row.actor_user_id ?? '') ?? shortId(row.actor_user_id)}</span>
                      <span className="ml-auto text-xs tabular-nums text-muted-foreground">{formatDateTime(row.created_at)}</span>
                    </li>
                  ))}
                </ul>
              )}
          </CardContent>
        </Card>
      </>
    )
  }

  /** The input/select for one settings field. Shared by the general row layout and the SMTP stacked layout. */
  const settingsFieldInput = (field: (typeof ADMIN_SETTING_FIELDS)[number]) => {
    const draftValue = settingsDraft[field.key]
    if (field.key === 'smtp_pass') {
      return (
        <Input
          id={field.key}
          type="password"
          autoComplete="new-password"
          value={typeof draftValue === 'string' ? draftValue : ''}
          onChange={(event) => setSettingsDraft((prev) => ({ ...prev, smtp_pass: event.target.value }))}
          placeholder={t('settings.writeOnly')}
          aria-label={t(`fields.${field.key}`)}
        />
      )
    }
    if (field.kind === 'boolean') {
      return (
        <Select
          value={draftValue === true ? 'true' : 'false'}
          onValueChange={(value) => setSettingsDraft((prev) => ({ ...prev, [field.key]: value === 'true' }))}
        >
          <SelectTrigger id={field.key} aria-label={t(`fields.${field.key}`)} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="true">{t('common.yes')}</SelectItem>
            <SelectItem value="false">{t('common.no')}</SelectItem>
          </SelectContent>
        </Select>
      )
    }
    return (
      <Input
        id={field.key}
        type="text"
        inputMode={field.kind === 'integer' || field.kind === 'nullable-integer' ? 'numeric' : 'text'}
        value={typeof draftValue === 'string' ? draftValue : ''}
        onChange={(event) => setSettingsDraft((prev) => ({ ...prev, [field.key]: event.target.value }))}
        aria-label={t(`fields.${field.key}`)}
      />
    )
  }

  const renderSettingsGeneral = () => (
    <>
      {settingsError ? <Alert variant="destructive"><AlertDescription>{settingsError}</AlertDescription></Alert> : null}
      {settingsLoading && settingsResponse === null ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground" role="status">{t('loading')}</p> : null}

      {settingsResponse === null ? null : (
        <Card className="mt-4">
          <CardContent className="grid gap-6">
            <section className="grid gap-3" aria-label={t('settings.generalBasic')}>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('settings.generalBasic')}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {GENERAL_BASIC_FIELDS.map((field) => renderSettingsField(field))}
              </div>
            </section>
            <section className="grid gap-3" aria-label={t('settings.generalRegistration')}>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('settings.generalRegistration')}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {GENERAL_REGISTRATION_FIELDS.map((field) => renderSettingsField(field))}
              </div>
            </section>
            <section className="grid gap-3" aria-label={t('settings.generalMinVersions')}>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('settings.generalMinVersions')}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {GENERAL_MIN_VERSION_FIELDS.map((field) => renderSettingsField(field))}
              </div>
            </section>
          </CardContent>
          <CardFooter className="justify-between gap-4 max-[430px]:flex-col max-[430px]:items-start">
            {settingsMessage ? <p className="text-xs leading-relaxed text-muted-foreground">{settingsMessage}</p> : <span />}
            <Button type="button" disabled={settingsSaving} onClick={() => void saveSettings()} variant={settingsSaving ? 'outline' : 'default'}>{settingsSaving ? t('loading') : t('settings.saveChanges')}</Button>
          </CardFooter>
        </Card>
      )}

      <Card className="mt-4">
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <CardTitle id="admin-retention-title">{t('settings.tombstoneRetention')}</CardTitle>
          <strong className="ml-auto whitespace-nowrap text-sm font-semibold text-muted-foreground max-[760px]:ml-0">30 {t('settings.days')}</strong>
          <span className="whitespace-nowrap text-xs text-muted-foreground">{t('settings.fixedReadOnly')}</span>
        </CardContent>
      </Card>
    </>
  )

  /** One settings field in the stacked layout: label above the input. */
  const renderSettingsField = (field: (typeof ADMIN_SETTING_FIELDS)[number]) => (
    <div className="grid gap-1.5" key={field.key}>
      <Label htmlFor={field.key} className="text-xs font-semibold">{t(`fields.${field.key}`)}</Label>
      {settingsFieldInput(field)}
    </div>
  )

  const renderSettingsSmtp = () => (
    <>
      {settingsError ? <Alert variant="destructive"><AlertDescription>{settingsError}</AlertDescription></Alert> : null}
      {settingsLoading && settingsResponse === null ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground" role="status">{t('loading')}</p> : null}

      {settingsResponse === null ? null : (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>SMTP</CardTitle>
            <CardAction>
              <Badge variant={settingsResponse.smtp_pass_configured ? 'secondary' : 'outline'}>
                {settingsResponse.smtp_pass_configured ? t('settings.smtpConfigured') : t('settings.smtpNotConfigured')}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-6">
            <section className="grid gap-3" aria-label={t('settings.smtpServer')}>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('settings.smtpServer')}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {SMTP_SERVER_FIELDS.map((field) => renderSettingsField(field))}
              </div>
            </section>
            <section className="grid gap-3" aria-label={t('settings.smtpAuth')}>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('settings.smtpAuth')}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {SMTP_AUTH_FIELDS.map((field) => renderSettingsField(field))}
              </div>
            </section>
            <section className="grid gap-3" aria-label={t('settings.smtpSender')}>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{t('settings.smtpSender')}</h2>
              {SMTP_SENDER_FIELDS.map((field) => renderSettingsField(field))}
            </section>
          </CardContent>
          <CardFooter className="justify-between gap-4 max-[430px]:flex-col max-[430px]:items-start">
            {settingsMessage ? <p className="text-xs leading-relaxed text-muted-foreground">{settingsMessage}</p> : <span />}
            <Button type="button" disabled={settingsSaving} onClick={() => void saveSettings()} variant={settingsSaving ? 'outline' : 'default'}>{settingsSaving ? t('loading') : t('settings.saveChanges')}</Button>
          </CardFooter>
        </Card>
      )}
    </>
  )

  const renderSettingsDump = () => (
    <>
      <Card className="mt-4">
        <CardHeader>
          <CardDescription className="text-xs font-bold uppercase tracking-widest">{t('dump.eyebrow')}</CardDescription>
          <CardTitle id="admin-dump-title">{t('dump.title')}</CardTitle>
          <CardAction><Database className="size-5 text-muted-foreground" aria-hidden="true" /></CardAction>
        </CardHeader>
        <CardContent>
          <form className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 max-[430px]:grid-cols-1" onSubmit={(event) => void downloadDump(event)}>
            <div className="grid gap-1.5">
              <Label htmlFor="admin-dump-password">{t('dump.passwordLabel')}</Label>
              <Input id="admin-dump-password" type="password" autoComplete="current-password" value={dumpPassword} onChange={(event) => setDumpPassword(event.target.value)} disabled={dumpBusy} placeholder={t('dump.passwordLabel')} />
            </div>
            <Button type="submit" disabled={dumpBusy || dumpPassword === ''} variant={dumpBusy || dumpPassword === '' ? 'outline' : 'default'} className="max-[430px]:w-full">{dumpBusy ? t('dump.downloading') : t('dump.download')}</Button>
          </form>
          {dumpMessage ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground" role="status">{dumpMessage}</p> : <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t('dump.loginPasswordNote')}</p>}
        </CardContent>
      </Card>
    </>
  )

  /** Unknown actions fall back to the raw key: defaultValue does not survive parseMissingKeyHandler (it renders missing keys as ''), so check the result instead. */
  const auditActionLabel = (action: string) => {
    const translated = t(`audit.actions.${action}`)
    return translated === '' ? action : translated
  }

  const auditActorName = (actorUserId: string | null): string => {
    if (actorUserId === null) return '—'
    return auditUserNames.get(actorUserId) ?? shortId(actorUserId)
  }

  /** Renders the target cell by what the action actually affected: a user short ID, a role name, the changed setting keys, or the database. Falls back to the action for rows written before target_type was set. */
  const renderAuditTarget = (row: AdminAuditRow, center = false) => {
    if (row.target_user_id !== null) {
      return <span title={row.target_user_id} className="font-mono text-xs text-muted-foreground">{shortId(row.target_user_id)}</span>
    }
    const meta = sanitizeAuditMetadata(row.action, row.metadata)
    if ((row.target_type === 'role' || row.action === 'role_create' || row.action === 'role_update' || row.action === 'role_delete') && typeof meta.role_name === 'string') {
      return <Badge variant="secondary">{meta.role_name}</Badge>
    }
    if ((row.target_type === 'setting' || row.action === 'settings_update') && Array.isArray(meta.keys_changed) && meta.keys_changed.length > 0) {
      return (
        <div className={center ? 'flex flex-wrap justify-center gap-1.5' : 'flex flex-wrap gap-1.5'}>
          {meta.keys_changed.map((key) => (
            <Badge key={key} variant="outline" className="font-mono font-normal">{key}</Badge>
          ))}
        </div>
      )
    }
    if (row.target_type === 'database' || row.action === 'db_dump') {
      return <Badge variant="secondary">{t('audit.targetDatabase')}</Badge>
    }
    return <span className="text-xs text-muted-foreground">—</span>
  }

  const renderAudit = () => {
    const moreFiltersCount = [auditDraft.target, auditDraft.from, auditDraft.to].filter((value) => value !== '').length
    return (
    <>
      {auditError ? <Alert variant="destructive"><AlertDescription>{auditError}</AlertDescription></Alert> : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={16} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="text" value={auditDraft.actor} onChange={(event) => setAuditDraft((prev) => ({ ...prev, actor: event.target.value }))} placeholder={t('audit.actorSearchPlaceholder')} className="pl-8" />
        </div>
        <Select value={auditDraft.action === '' ? '__all__' : auditDraft.action} onValueChange={(value) => setAuditDraft((prev) => ({ ...prev, action: value === '__all__' ? '' : value }))}><SelectTrigger className="w-[180px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="__all__">{t('audit.allActions')}</SelectItem>{ADMIN_AUDIT_ACTIONS.map((action) => <SelectItem key={action} value={action}>{auditActionLabel(action)}</SelectItem>)}</SelectContent></Select>
        <Popover open={moreFiltersOpen} onOpenChange={setMoreFiltersOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline">
              <SlidersHorizontal size={16} aria-hidden="true" />
              {t('audit.moreFilters')}
              {moreFiltersCount > 0 ? <Badge variant="secondary" className="ml-1">{moreFiltersCount}</Badge> : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[320px] space-y-4">
            <div className="grid gap-1.5">
              <Label>{t('audit.targetFilter')}</Label>
              <Input type="text" value={auditDraft.target} onChange={(event) => setAuditDraft((prev) => ({ ...prev, target: event.target.value }))} placeholder={t('audit.uuidPlaceholder')} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('audit.fromFilter')}</Label>
              <Input type="datetime-local" value={auditDraft.from} onChange={(event) => setAuditDraft((prev) => ({ ...prev, from: event.target.value }))} />
            </div>
            <div className="grid gap-1.5">
              <Label>{t('audit.toFilter')}</Label>
              <Input type="datetime-local" value={auditDraft.to} onChange={(event) => setAuditDraft((prev) => ({ ...prev, to: event.target.value }))} />
            </div>
          </PopoverContent>
        </Popover>
        <Button type="button" disabled={auditLoading} onClick={applyAuditFilters}>{t('audit.applyFilters')}</Button>
        <Button type="button" disabled={auditLoading} onClick={clearAuditFilters} variant="ghost" size="icon" aria-label={t('audit.clearFilters')} className="text-destructive hover:text-destructive">
          <Trash2 size={16} aria-hidden="true" />
        </Button>
      </div>

      <Card className="mt-4">
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <Table className="min-w-[720px]">
            <TableHeader><TableRow>
              <TableHead scope="col" className="text-center">{t('audit.time')}</TableHead>
              <TableHead scope="col" className="text-center">{t('audit.actor')}</TableHead>
              <TableHead scope="col" className="text-center">{t('audit.target')}</TableHead>
              <TableHead scope="col" className="text-center">{t('audit.action')}</TableHead>
              <TableHead scope="col" className="text-center">{t('audit.metadata')}</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {auditLoading && auditPage === null ? (
                <TableRow><TableCell colSpan={5} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('loading')}</TableCell></TableRow>
              ) : auditPage !== null && auditPage.items.length > 0 ? auditPage.items.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">{formatDateTime(row.created_at)}</TableCell>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center"><span title={row.actor_user_id ?? undefined} className="text-xs font-medium">{auditActorName(row.actor_user_id)}</span></TableCell>
                  <TableCell className="px-2 py-3 text-center">{renderAuditTarget(row, true)}</TableCell>
                  <TableCell className="whitespace-nowrap px-2 py-3 text-center"><Badge variant={auditActionTone(row.action)}>{auditActionLabel(row.action)}</Badge></TableCell>
                  <TableCell className="px-2 py-3 text-center">
                    <Button type="button" variant="ghost" size="icon" onClick={() => setAuditDetailRow(row)} aria-label={`${t('audit.viewDetails')} · ${auditActionLabel(row.action)}`} className="size-7">
                      <Eye size={16} aria-hidden="true" />
                    </Button>
                  </TableCell>
                </TableRow>
              )) : (
                <TableRow><TableCell colSpan={5} className="h-[110px] whitespace-normal break-anywhere px-[11px] py-3 text-center text-[12px] text-muted-foreground">{t('audit.noRows')}</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        </CardContent>
      </Card>
      <TablePagination
        totalText={auditPage === null ? null : t('audit.totalCount', { count: auditPage.total_count })}
        page={auditCursorStack.length}
        hasMore={auditPage?.has_more ?? false}
        hasPrevious={auditCursorStack.length >= 2}
        loading={auditLoading}
        onPrevious={auditPreviousPage}
        onNext={auditNextPage}
      />

      <Dialog open={auditDetailRow !== null} onOpenChange={(nextOpen) => { if (!nextOpen) setAuditDetailRow(null) }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{auditDetailRow === null ? '' : auditActionLabel(auditDetailRow.action)}</DialogTitle>
          </DialogHeader>
          {auditDetailRow === null ? null : (
            <div className="space-y-4">
              <InfoGrid fields={[
                { label: t('audit.time'), value: formatDateTime(auditDetailRow.created_at) },
                { label: t('audit.actor'), value: auditActorName(auditDetailRow.actor_user_id) },
                { label: t('audit.target'), value: renderAuditTarget(auditDetailRow) },
                { label: t('audit.ipAddress'), value: auditDetailRow.ip_address ?? '—' },
              ]} />
              <div className="grid gap-1.5">
                <Label>{t('audit.metadataJson')}</Label>
                <pre className="max-h-[300px] overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-muted-foreground">{auditDetailRow.metadata === null ? '—' : JSON.stringify(auditDetailRow.metadata, null, 2)}</pre>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAuditDetailRow(null)}>{t('common:close')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
    )
  }

  const renderRoleEditor = () => {
    const role = editingRole
    if (role === null) return null
    const isNew = role === 'new'
    const isSuperAdmin = role !== 'new' && role.name === 'super_admin'
    const moduleOrder = ['overview', 'users', 'settings', 'audit', 'roles', 'dump']
    const grouped = moduleOrder
      .map((module) => ({ module, permissions: (roleCatalog ?? []).filter((permission) => permission.module === module) }))
      .filter((group) => group.permissions.length > 0)
    const toggleKey = (key: string) => {
      setEditorKeys((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key])
    }
    const toggleModule = (moduleKeys: readonly string[]) => {
      const allSelected = moduleKeys.every((key) => editorKeys.includes(key))
      if (allSelected) setEditorKeys(editorKeys.filter((key) => !moduleKeys.includes(key)))
      else setEditorKeys([...new Set([...editorKeys, ...moduleKeys])])
    }
    return (
      <>
        {rolesMessage ? <Alert><AlertDescription>{rolesMessage}</AlertDescription></Alert> : null}
        <form onSubmit={(event) => void saveRoleEditor(event)}>
          <Card className="mt-4">
            <CardContent className="grid gap-4">
              <div className="grid gap-1.5">
                <Label>{t('roles.nameLabel')}</Label>
                {isNew ? (
                  <Input value={editorName} onChange={(event) => setEditorName(event.target.value)} placeholder={t('roles.namePlaceholder')} required />
                ) : (
                  <span className="text-sm font-medium text-foreground">{editorName}</span>
                )}
              </div>
              <div className="grid gap-1.5">
                <Label>{t('roles.descriptionLabel')}</Label>
                <Input value={editorDescription} onChange={(event) => setEditorDescription(event.target.value)} placeholder={t('roles.descriptionPlaceholder')} disabled={isSuperAdmin} />
              </div>
              <div className="grid gap-2.5">
                <span className="text-xs font-medium text-muted-foreground">{t('roles.permissionsLabel')}</span>
                {grouped.map(({ module, permissions }) => {
                  const moduleKeys = permissions.map((permission) => permission.key)
                  const selectedCount = moduleKeys.filter((key) => editorKeys.includes(key)).length
                  const allSelected = selectedCount === moduleKeys.length
                  return (
                    <div key={module} className="rounded-lg border bg-muted/40 p-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-foreground">{t(`permissions.modules.${module}`)}</p>
                        <span className="flex items-center gap-2">
                          <span className="text-xs text-muted-foreground">{selectedCount}/{moduleKeys.length}</span>
                          {!isSuperAdmin ? (
                            <Button type="button" variant="ghost" size="sm" onClick={() => toggleModule(moduleKeys)} className="h-6 px-2 text-xs">{allSelected ? t('roles.deselectAll') : t('roles.selectAll')}</Button>
                          ) : null}
                        </span>
                      </div>
                      <div className="grid gap-2">
                        {permissions.map((permission) => (
                          <Label key={permission.key} className="flex cursor-pointer items-start gap-2 text-xs leading-relaxed font-normal text-muted-foreground">
                            <Checkbox checked={editorKeys.includes(permission.key)} disabled={isSuperAdmin} onCheckedChange={() => toggleKey(permission.key)} className="mt-0.5" />
                            <span>
                              <code className="text-foreground">{permission.key}</code>
                              {' — '}
                              {t(`permissions.descriptions.${permissionDescriptionKey[permission.key] ?? 'overviewRead'}`)}
                            </span>
                          </Label>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </CardContent>
            {!isSuperAdmin ? (
              <CardFooter className="gap-2">
                <Button type="submit" disabled={editorSaving || (isNew && editorName.trim() === '')}>
                  {isNew ? t('roles.createRole') : t('roles.saveRole')}
                </Button>
                <Button type="button" onClick={() => setEditingRole(null)} variant="outline">{t('common:cancel')}</Button>
              </CardFooter>
            ) : null}
          </Card>
        </form>
      </>
    )
  }

  const renderRoleDetail = () => {
    const role = detailRole
    if (role === null) return null
    const isSuperAdmin = role.name === 'super_admin'
    return (
      <>
        {rolesMessage ? <Alert><AlertDescription>{rolesMessage}</AlertDescription></Alert> : null}
        {detailError ? <Alert variant="destructive"><AlertDescription>{detailError}</AlertDescription></Alert> : null}
        <Card className="mt-4">
          <CardHeader>
            <div className="flex items-start gap-4">
              <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"><Shield className="size-6" aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <CardTitle id="admin-role-detail-title" className="truncate text-lg tracking-tight">{role.name}</CardTitle>
                {role.description ? <p className="mt-0.5 truncate text-sm text-muted-foreground">{role.description}</p> : null}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {role.is_system ? <Badge variant="secondary">{t('roles.systemRole')}</Badge> : null}
                  <PermissionChips keys={role.permission_keys} all={isSuperAdmin} />
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <InfoGrid fields={[
              { label: t('users.columns.created_at'), value: formatDateTime(role.created_at) },
              { label: t('roles.tableUsers'), value: String(role.user_count) },
              { label: t('roles.tablePermissions'), value: isSuperAdmin ? t('roles.allPermissions') : t('roles.permissionCount', { count: role.permission_keys.length }) },
            ]} />
          </CardContent>
        </Card>
        <Card className="mt-4">
          <CardHeader>
            <CardTitle id="admin-role-users-title">{t('roles.roleUsers')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {detailLoading && detailUsers === null ? (
              <p className="text-xs leading-relaxed text-muted-foreground">{t('loading')}</p>
            ) : detailUsers !== null && detailUsers.length === 0 ? (
              <p className="text-xs leading-relaxed text-muted-foreground">{t('roles.empty')}</p>
            ) : (
              <div className="flex flex-col gap-2">
                {(detailUsers ?? []).map((target) => (
                  <div key={target.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-muted px-3 py-2.5">
                    <UserAvatar displayName={target.display_name} avatarUrl={target.avatar_url} email={target.email} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground" />
                    <div className="min-w-0 flex-1">
                      <strong className="block truncate text-sm font-medium">{target.display_name ?? target.email}</strong>
                      <span className="block truncate text-xs text-muted-foreground">{target.email} · {formatDateTime(target.created_at)}</span>
                    </div>
                    {isSuperAdmin ? (
                      <span className="text-xs text-muted-foreground">{t('roles.unchangeable')}</span>
                    ) : (
                      <Button type="button" disabled={detailPendingUserId !== null || target.id === currentUserId} onClick={() => void removeRoleUser(target)} variant="outline" size="sm">{t('roles.removeUser')}</Button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {detailUsers !== null && detailUsers.length >= 100 ? <p className="text-xs leading-relaxed text-muted-foreground">{t('roles.showsFirst', { count: detailUsers.length })}</p> : null}
          </CardContent>
        </Card>
        <Dialog open={addUserDialogOpen} onOpenChange={setAddUserDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t('roles.addUser')}</DialogTitle>
            </DialogHeader>
            <form onSubmit={(event) => void addRoleUser(event)} className="grid gap-4">
              <Input value={addUserEmail} onChange={(event) => setAddUserEmail(event.target.value)} placeholder={t('roles.addUserPlaceholder')} type="email" required autoFocus />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAddUserDialogOpen(false)}>{t('common:cancel')}</Button>
                <Button type="submit">{t('roles.addUser')}</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </>
    )
  }

  const renderRoles = () => {
    if (editingRole !== null) return renderRoleEditor()
    if (detailRole !== null) return renderRoleDetail()
    return (
      <>
        {rolesError ? <Alert variant="destructive"><AlertDescription>{rolesError}</AlertDescription></Alert> : null}
        {rolesMessage ? <Alert><AlertDescription>{rolesMessage}</AlertDescription></Alert> : null}
        {confirmDeleteRole !== null ? (
          <Alert variant="destructive">
            <AlertDescription>{t('roles.confirmDelete', { name: confirmDeleteRole.name })}</AlertDescription>
            <div className="mt-2 flex gap-2">
              <Button type="button" onClick={() => void deleteRole()} variant="destructive" size="sm">{t('roles.confirmDeleteButton')}</Button>
              <Button type="button" onClick={() => setConfirmDeleteRole(null)} variant="outline" size="sm">{t('common:cancel')}</Button>
            </div>
          </Alert>
        ) : null}
        <Card className="mt-4">
          <CardContent>
            <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-center">{t('roles.tableRole')}</TableHead>
                  <TableHead className="text-center">{t('roles.tablePermissions')}</TableHead>
                  <TableHead className="text-center">{t('roles.tableUsers')}</TableHead>
                  <TableHead className="text-center">{t('roles.tableActions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rolesLoading && roles === null ? (
                  <TableRow><TableCell colSpan={4} className="h-[92px] px-2.5 py-3 text-center text-[12px] text-muted-foreground">{t('loading')}</TableCell></TableRow>
                ) : roles !== null && roles.length === 0 ? (
                  <TableRow><TableCell colSpan={4} className="h-[92px] px-2.5 py-3 text-center text-[12px] text-muted-foreground">{t('roles.empty')}</TableCell></TableRow>
                ) : (roles ?? []).map((role) => (
                  <TableRow key={role.id} onClick={() => openRoleDetail(role)} className="cursor-pointer hover:bg-muted/50">
                    <TableCell className="px-2 py-3">
                      <button type="button" onClick={(event) => { event.stopPropagation(); openRoleDetail(role) }} className="block w-full cursor-pointer truncate border-0 bg-transparent p-0 text-center text-sm font-medium text-foreground hover:text-primary">{role.name}</button>
                    </TableCell>
                    <TableCell className="px-2 py-3 text-center"><PermissionChips keys={role.permission_keys} all={role.name === 'super_admin'} className="justify-center" /></TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs tabular-nums text-muted-foreground">{role.user_count}</TableCell>
                    <TableCell className="whitespace-nowrap px-2 py-3 text-center text-xs text-muted-foreground">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={t('roles.moreOptions')} onClick={(event) => event.stopPropagation()}>
                            <MoreVertical size={16} aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openRoleDetail(role)}>
                            <UsersIcon size={16} aria-hidden="true" />
                            {t('roles.roleUsers')}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openRoleEditor(role)}>
                            {role.name === 'super_admin' ? <Eye size={16} aria-hidden="true" /> : <Pencil size={16} aria-hidden="true" />}
                            {role.name === 'super_admin' ? t('roles.viewRole') : t('roles.editRole')}
                          </DropdownMenuItem>
                          {!role.is_system ? (
                            <DropdownMenuItem variant="destructive" onClick={() => setConfirmDeleteRole(role)}>
                              <Trash2 size={16} aria-hidden="true" />
                              {t('roles.deleteRole')}
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </>
    )
  }

  const rolesBack = section === 'roles' && editingRole !== null
    ? () => setEditingRole(null)
    : section === 'roles' && detailRole !== null
      ? () => { setDetailRole(null); setDetailUsers(null) }
      : null
  const topbarBack = section === 'users' ? userDetailBack : section === 'announcements' ? announcementDetailBack : section === 'roles' ? rolesBack : null

  return (
    <BackendShell
      user={user}
      onNavigate={onNavigate}
      onLogout={onLogout}
      title={section === 'users' && userDetailBack ? t('users.detailsTitle') : section === 'overview' ? t('overview.title') : section === 'users' ? t('users.title') : section === 'roles' && editingRole !== null ? (editingRole === 'new' ? t('roles.newRole') : editingRole.name === 'super_admin' ? t('roles.viewRole') : t('roles.editRole')) : section === 'roles' && detailRole !== null ? detailRole.name : section === 'roles' ? t('roles.title') : section === 'settings' ? (settingsView === 'dump' ? t('dump.title') : settingsView === 'smtp' ? 'SMTP' : t('settings.title')) : section === 'security' ? (securityView === 'overview' ? t('security.title') : securityView === 'alerts' ? t('security.tabsAlerts') : securityView === 'logins' ? t('security.tabsLogins') : t('security.tabsDevices')) : section === 'health' ? t('health.title') : section === 'errors' ? t('errors.title') : section === 'announcements' && announcementDetailBack ? t('announcements.detailTitle') : section === 'announcements' ? t('announcements.title') : t('audit.title')}
      topbarAction={topbarBack !== null ? (
        <Button type="button" variant="ghost" size="icon" aria-label={section === 'users' ? t('users.backToList') : section === 'announcements' ? t('announcements.backToList') : t('roles.backToList')} onClick={topbarBack}>
          <ChevronLeft className="size-4" aria-hidden="true" />
        </Button>
      ) : undefined}
      topbarEndAction={section === 'announcements' && announcementDetailBack === null && can('settings:manage') ? (
        <Button type="button" variant="outline" onClick={() => setAnnouncementCreateKey((key) => key + 1)}>
          <Plus className="size-4" aria-hidden="true" />
          {t('announcements.create')}
        </Button>
      ) : section === 'roles' && detailRole !== null && detailRole.name !== 'super_admin' ? (
        <Button type="button" variant="outline" onClick={() => setAddUserDialogOpen(true)}>
          <UserPlus className="size-4" aria-hidden="true" />
          {t('roles.addUser')}
        </Button>
      ) : section === 'roles' && editingRole === null && detailRole === null ? (
        <Button type="button" variant="outline" onClick={() => openRoleEditor('new')}>
          <Plus className="size-4" aria-hidden="true" />
          {t('roles.addRole')}
        </Button>
      ) : undefined}
      appearancePreference={appearancePreference}
      onAppearanceChange={onAppearanceChange}
      nav={section === 'settings' ? (
        <AdminSettingsSidebarNav view={settingsView} onSelect={setSettingsView} onBack={() => { setSection('overview'); setSettingsView('general') }} />
      ) : section === 'security' ? (
        <AdminSecuritySidebarNav view={securityView} onSelect={setSecurityView} onBack={() => { setSection('overview'); setSecurityView('overview') }} />
      ) : (
        <SidebarGroup>
          <SidebarGroupContent>
            {([['overview'], ['users', 'roles'], ['settings', 'audit', 'security', 'health', 'errors', 'announcements']] as AdminSection[][])
              .map((group) => group.filter((item) => visibleSections.includes(item)))
              .filter((group) => group.length > 0)
              .map((group, groupIndex) => (
                <SidebarMenu key={group[0]} className={groupIndex === 0 ? 'gap-2' : 'mt-3 gap-2'}>
                  {group.map((item) => (
                    <SidebarMenuItem key={item}>
                      <SidebarMenuButton isActive={section === item} tooltip={t(`navigation.${item}`)} onClick={() => { setSection(item); if (item === 'settings') setSettingsView('general'); if (item === 'security') setSecurityView('overview') }} className="h-10 [&>svg]:size-[18px] data-[active=true]:bg-primary/10 data-[active=true]:text-primary">
                        {item === 'overview' ? <LayoutGrid /> : item === 'users' ? <UsersIcon /> : item === 'roles' ? <Shield /> : item === 'settings' ? <Settings /> : item === 'security' ? <ShieldAlert /> : item === 'health' ? <HeartPulse /> : item === 'errors' ? <Bug /> : item === 'announcements' ? <Megaphone /> : <ScrollText />}
                        <span className="group-data-[collapsible=icon]:hidden">{t(`navigation.${item}`)}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              ))}
          </SidebarGroupContent>
        </SidebarGroup>
      )}
      menu={() => (<>
        <DropdownMenuItem onClick={() => onNavigate(`/users/${user.id}`)}>
          <LayoutGrid className="size-4" aria-hidden="true" />
          <span>{t('header.backToVault')}</span>
        </DropdownMenuItem>
      </>)}
    >
      <div className="min-w-0 p-8 max-[760px]:p-4">
        {section === 'overview' ? renderOverview() : section === 'users' ? <Suspense fallback={<p className="inline-flex items-center rounded-[5px] bg-muted px-1.5 py-[3px] text-[12px] font-[550] text-muted-foreground" role="status">{t('loading')}</p>}><Users adminClient={adminClient} currentUserId={currentUserId} onDetailBack={setUserDetailBack} /></Suspense> : section === 'roles' ? renderRoles() : section === 'settings' ? (settingsView === 'dump' ? renderSettingsDump() : settingsView === 'smtp' ? renderSettingsSmtp() : renderSettingsGeneral()) : section === 'security' ? <Suspense fallback={<p className="inline-flex items-center rounded-[5px] bg-muted px-1.5 py-[3px] text-[12px] font-[550] text-muted-foreground" role="status">{t('loading')}</p>}><Security adminClient={adminClient} view={securityView} /></Suspense> : section === 'health' ? <Suspense fallback={<p className="inline-flex items-center rounded-[5px] bg-muted px-1.5 py-[3px] text-[12px] font-[550] text-muted-foreground" role="status">{t('loading')}</p>}><Health adminClient={adminClient} /></Suspense> : section === 'errors' ? <Suspense fallback={<p className="inline-flex items-center rounded-[5px] bg-muted px-1.5 py-[3px] text-[12px] font-[550] text-muted-foreground" role="status">{t('loading')}</p>}><Errors adminClient={adminClient} canManage={can('settings:manage')} /></Suspense> : section === 'announcements' ? <Suspense fallback={<p className="inline-flex items-center rounded-[5px] bg-muted px-1.5 py-[3px] text-[12px] font-[550] text-muted-foreground" role="status">{t('loading')}</p>}><Announcements adminClient={adminClient} canManage={can('settings:manage')} onDetailBack={setAnnouncementDetailBack} createRequestKey={announcementCreateKey} /></Suspense> : renderAudit()}
      </div>
    </BackendShell>
  )
}
