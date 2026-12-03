import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VaultClient } from '../client/contracts'
import type { NotificationPreferencesInput } from '../client/types'
import { useUpdateNotificationPreferences, useUserPreferences } from '../features/vault/queries'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Card, CardContent } from '../components/ui/card'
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
 * a failed save reverts the toggle and shows the error. Each toggle lives
 * in its own card.
 */
export function NotificationsPage({ vaultClient }: { vaultClient: VaultClient }) {
  const { t } = useTranslation('settings')
  const [preferences, setPreferences] = useState<NotificationPreferencesInput | null>(null)
  const [saveError, setSaveError] = useState(false)

  const { data: preferencesData, isLoading, error: queryError } = useUserPreferences(vaultClient)
  const loadError = queryError !== null
  const updateMutation = useUpdateNotificationPreferences(vaultClient)
  const saving = updateMutation.isPending

  // The toggles edit a local draft, initialized once from the cached
  // preferences, so a background refetch never clobbers a mid-toggle edit.
  const loadedRef = useRef(false)
  useEffect(() => {
    if (preferencesData === undefined || loadedRef.current) return
    loadedRef.current = true
    setPreferences({
      notify_announcements: preferencesData.notify_announcements,
      notify_info: preferencesData.notify_info,
      notify_warning: preferencesData.notify_warning,
      notify_maintenance: preferencesData.notify_maintenance,
      notify_email: preferencesData.notify_email,
    })
  }, [preferencesData])

  const toggle = async (key: NotificationKey, checked: boolean) => {
    if (preferences === null || saving) return
    const next: NotificationPreferencesInput = { ...preferences, [key]: checked }
    // Turning the master switch off also hides the levels; turning it back
    // on restores the previously saved level flags (they were never cleared).
    setPreferences(next)
    setSaveError(false)
    try {
      await updateMutation.mutateAsync(next)
      // The mutation invalidates the preferences cache, so the next render
      // refetches; the local draft already matches the saved value.
    } catch {
      setPreferences(preferences)
      setSaveError(true)
    }
  }

  return (
    <div className="w-full space-y-4 p-8 max-[760px]:p-4">
      {loadError ? (
        <Alert variant="destructive"><AlertDescription>{t('settings:notificationsLoadFailed')}</AlertDescription></Alert>
      ) : isLoading || preferences === null ? (
        <p className="text-sm text-muted-foreground">{t('settings:notificationsLoading')}</p>
      ) : (
        <>
          <Card>
            <CardContent className="flex items-center justify-between gap-3 py-4">
              <label className="text-sm font-medium" htmlFor="settings-notify_announcements">{t('settings:notifyAnnouncements')}</label>
              <Switch
                id="settings-notify_announcements"
                checked={preferences.notify_announcements}
                disabled={saving}
                onCheckedChange={(checked) => void toggle('notify_announcements', checked)}
              />
            </CardContent>
          </Card>
          {LEVEL_ROWS.map((row) => (
            <Card key={row.key}>
              <CardContent className="flex items-center justify-between gap-3 py-4">
                <label className="text-sm text-muted-foreground" htmlFor={`settings-${row.key}`}>{t(`settings:${row.label}`)}</label>
                <Switch
                  id={`settings-${row.key}`}
                  checked={preferences[row.key]}
                  disabled={saving || !preferences.notify_announcements}
                  onCheckedChange={(checked) => void toggle(row.key, checked)}
                />
              </CardContent>
            </Card>
          ))}
          <Card>
            <CardContent className="flex items-center justify-between gap-3 py-4">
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
            </CardContent>
          </Card>
        </>
      )}
      {saveError ? (
        <Alert variant="destructive"><AlertDescription>{t('settings:notificationsSaveFailed')}</AlertDescription></Alert>
      ) : null}
    </div>
  )
}
