import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VaultClient } from '../client/contracts'
import type { NotificationPreferencesInput } from '../client/types'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Switch } from '../components/ui/switch'

type NotificationKey = keyof NotificationPreferencesInput

const LEVEL_ROWS: readonly { key: NotificationKey; label: string }[] = [
  { key: 'notify_info', label: 'notify_info' },
  { key: 'notify_warning', label: 'notify_warning' },
  { key: 'notify_maintenance', label: 'notify_maintenance' },
]

/**
 * Personal notification settings (System Design §5.1). A settings sub-page
 * under /users/:userId/notifications, reached from the vault settings menu
 * and from the notification bell's gear icon. Toggles save immediately;
 * a failed save reverts the toggle and shows the error.
 */
export function NotificationsPage({ vaultClient }: { vaultClient: VaultClient }) {
  const { t } = useTranslation('settings')
  const [preferences, setPreferences] = useState<NotificationPreferencesInput | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoadError(false)
    try {
      const current = await vaultClient.getUserPreferences()
      setPreferences({
        notify_announcements: current.notify_announcements,
        notify_info: current.notify_info,
        notify_warning: current.notify_warning,
        notify_maintenance: current.notify_maintenance,
        notify_email: current.notify_email,
      })
    } catch {
      setLoadError(true)
    }
  }, [vaultClient])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = async (key: NotificationKey, checked: boolean) => {
    if (preferences === null || saving) return
    const next: NotificationPreferencesInput = { ...preferences, [key]: checked }
    // Turning the master switch off also hides the levels; turning it back
    // on restores the previously saved level flags (they were never cleared).
    setPreferences(next)
    setSaveError(false)
    setSaving(true)
    try {
      await vaultClient.updateNotificationPreferences(next)
    } catch {
      setPreferences(preferences)
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="w-full space-y-4 px-[clamp(20px,4vw,48px)] pb-10 pt-8">
      <Card aria-labelledby="settings-notifications-title">
        <CardHeader>
          <CardTitle id="settings-notifications-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:notificationsTitle')}</CardTitle>
          <p className="text-sm text-muted-foreground">{t('settings:notificationsDescription')}</p>
        </CardHeader>
        <CardContent className="space-y-4">
          {loadError ? (
            <Alert variant="destructive"><AlertDescription>{t('settings:notificationsLoadFailed')}</AlertDescription></Alert>
          ) : preferences === null ? (
            <p className="text-sm text-muted-foreground">{t('settings:notificationsLoading')}</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <label className="text-sm font-medium" htmlFor="settings-notify_announcements">{t('settings:notifyAnnouncements')}</label>
                <Switch
                  id="settings-notify_announcements"
                  checked={preferences.notify_announcements}
                  disabled={saving}
                  onCheckedChange={(checked) => void toggle('notify_announcements', checked)}
                />
              </div>
              {LEVEL_ROWS.map((row) => (
                <div key={row.key} className="flex items-center justify-between gap-3">
                  <label className="text-sm text-muted-foreground" htmlFor={`settings-${row.key}`}>{t(`settings:${row.label}`)}</label>
                  <Switch
                    id={`settings-${row.key}`}
                    checked={preferences[row.key]}
                    disabled={saving || !preferences.notify_announcements}
                    onCheckedChange={(checked) => void toggle(row.key, checked)}
                  />
                </div>
              ))}
              <div className="border-t pt-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <label className="text-sm text-muted-foreground" htmlFor="settings-notify_email">{t('settings:notify_email')}</label>
                    <p className="mt-0.5 text-xs text-muted-foreground">{t('settings:notifyEmailDescription')}</p>
                  </div>
                  <Switch
                    id="settings-notify_email"
                    checked={preferences.notify_email}
                    disabled={saving || !preferences.notify_announcements}
                    onCheckedChange={(checked) => void toggle('notify_email', checked)}
                  />
                </div>
              </div>
            </>
          )}
          {saveError ? (
            <Alert variant="destructive"><AlertDescription>{t('settings:notificationsSaveFailed')}</AlertDescription></Alert>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
