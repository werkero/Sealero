import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Bell, Inbox, Info, Settings, Wrench, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { VaultClient } from '../client/contracts'
import type { UserAnnouncement } from '../client/types'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

function levelIcon(level: UserAnnouncement['level']) {
  if (level === 'warning') return <AlertTriangle size={16} className="shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
  if (level === 'maintenance') return <Wrench size={16} className="shrink-0 text-destructive" aria-hidden="true" />
  return <Info size={16} className="shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

type BellTab = 'inbox' | 'read'

/**
 * Vault notification bell (System Design §5.1). Sits next to the user menu
 * dropdown icon in the sidebar footer; opens a notification-center popover
 * with Inbox / Read tabs and a settings gear that opens the personal
 * notification settings page. Dismissing an inbox item marks it read on
 * the server and moves it to the Read tab.
 */
export function NotificationBell({ vaultClient, onOpenSettings }: {
  vaultClient: VaultClient
  /** Opens the personal notification settings page (and closes the popover). */
  onOpenSettings: () => void
}) {
  const { t } = useTranslation('vault')
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<BellTab>('inbox')
  const [unread, setUnread] = useState<UserAnnouncement[]>([])
  const [read, setRead] = useState<UserAnnouncement[] | null>(null)
  const [loading, setLoading] = useState(false)

  const loadUnread = useCallback(async (signal: AbortSignal) => {
    setLoading(true)
    try {
      setUnread(await vaultClient.listUnreadAnnouncements(signal))
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setUnread([])
    } finally {
      setLoading(false)
    }
  }, [vaultClient])

  const loadRead = useCallback(async (signal: AbortSignal) => {
    try {
      setRead(await vaultClient.listReadAnnouncements(signal))
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setRead([])
    }
  }, [vaultClient])

  useEffect(() => {
    const controller = new AbortController()
    void loadUnread(controller.signal)
    return () => { controller.abort() }
  }, [loadUnread])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void loadUnread(controller.signal)
    return () => { controller.abort() }
  }, [open, loadUnread])

  // The read list loads lazily when the Read tab is shown and not yet
  // loaded (including after a dismiss invalidated it).
  useEffect(() => {
    if (!open || tab !== 'read' || read !== null) return
    const controller = new AbortController()
    void loadRead(controller.signal)
    return () => { controller.abort() }
  }, [open, tab, read, loadRead])

  const selectTab = (next: BellTab) => {
    setTab(next)
  }

  const dismiss = async (id: string) => {
    setUnread((prev) => prev.filter((item) => item.id !== id))
    try {
      await vaultClient.markAnnouncementRead(id)
      // The item now belongs to the Read tab; reload it on next visit.
      setRead(null)
    } catch {
      // Already removed from the list; a failed mark-read just means the
      // server still counts it unread, and the next load brings it back.
    }
  }

  const items = tab === 'inbox' ? unread : (read ?? [])
  const showLoading = loading && tab === 'inbox' && unread.length === 0

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="relative shrink-0"
          aria-label={t('notifications.title')}
        >
          <Bell size={18} aria-hidden="true" />
          {unread.length > 0 && (
            <Badge
              variant="destructive"
              className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none"
            >
              {unread.length > 99 ? '99+' : unread.length}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-[400px] max-w-[calc(100vw-2rem)] p-0">
        <div className="flex items-center justify-between border-b px-2 pt-1">
          <div className="flex items-center" role="tablist" aria-label={t('notifications.title')}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'inbox'}
              onClick={() => selectTab('inbox')}
              className={`border-b-2 px-3 py-2.5 text-sm font-medium outline-none ${tab === 'inbox' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              {t('notifications.inbox')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'read'}
              onClick={() => selectTab('read')}
              className={`border-b-2 px-3 py-2.5 text-sm font-medium outline-none ${tab === 'read' ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              {t('notifications.read')}
            </button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            aria-label={t('notifications.settings')}
            onClick={() => { setOpen(false); onOpenSettings() }}
          >
            <Settings size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className="h-[360px] overflow-y-auto">
          {showLoading ? (
            <p className="flex h-full items-center justify-center px-4 text-sm text-muted-foreground">{t('notifications.loading')}</p>
          ) : items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-4">
              <span className="flex size-14 items-center justify-center rounded-full bg-muted">
                <Inbox size={24} className="text-muted-foreground" aria-hidden="true" />
              </span>
              <p className="text-sm text-muted-foreground">{tab === 'inbox' ? t('notifications.empty') : t('notifications.emptyRead')}</p>
            </div>
          ) : items.map((item) => (
            <div key={item.id} className="flex gap-3 border-b px-4 py-3 last:border-b-0">
              <div className="pt-0.5">{levelIcon(item.level)}</div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium break-words">{item.title}</p>
                <p className="mt-0.5 text-sm whitespace-pre-wrap break-words text-muted-foreground">{item.body}</p>
                <p className="mt-1 text-xs text-muted-foreground">{formatTime(item.published_at)}</p>
              </div>
              {tab === 'inbox' ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0"
                  aria-label={t('notifications.dismiss')}
                  onClick={() => void dismiss(item.id)}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
