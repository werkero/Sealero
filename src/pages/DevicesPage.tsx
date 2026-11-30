import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Smartphone } from 'lucide-react'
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
import { Card, CardContent } from '../components/ui/card'
import type { DeviceListItem, VaultClient } from '../client/contracts'

function formatDateTime(value: string | null, language: string): string {
  if (!value) return ''
  return new Date(value).toLocaleString(language)
}

export function DevicesPage({ vaultClient }: { vaultClient: VaultClient }) {
  const { t, i18n } = useTranslation(['settings', 'common'])
  const [devices, setDevices] = useState<DeviceListItem[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState(false)
  const currentDeviceId = vaultClient.getCurrentDeviceId()

  const load = useCallback(async () => {
    setLoadError(false)
    try {
      setDevices(await vaultClient.listDevices())
    } catch {
      setLoadError(true)
    }
  }, [vaultClient])

  useEffect(() => {
    void load()
  }, [load])

  const confirmRevoke = async () => {
    if (!confirmId) return
    setRevoking(true)
    setRevokeError(false)
    try {
      await vaultClient.revokeDevice(confirmId)
      setConfirmId(null)
      await load()
    } catch {
      setRevokeError(true)
    } finally {
      setRevoking(false)
    }
  }

  const confirmDevice = devices?.find((device) => device.id === confirmId) ?? null

  return (
    <div className="w-full space-y-4 px-[clamp(20px,4vw,48px)] pb-10 pt-8">
      {loadError ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-destructive" role="alert">{t('settings:devices.loadFailed')}</p>
            <Button variant="outline" type="button" onClick={() => void load()}>{t('settings:devices.retry')}</Button>
          </CardContent>
        </Card>
      ) : devices === null ? (
        <p className="text-sm text-muted-foreground">{t('settings:devices.loading')}</p>
      ) : devices.length === 0 ? (
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">{t('settings:devices.empty')}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {devices.map((device) => {
            const isCurrent = currentDeviceId !== undefined && device.id === currentDeviceId
            const isRevoked = device.revokedAt !== null
            return (
              <Card key={device.id} className="flex-row items-center gap-4 px-5 py-4">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground" aria-hidden="true">
                  <Smartphone className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[15px] font-semibold">{device.deviceName}</span>
                    {isCurrent ? <Badge variant="secondary">{t('settings:devices.currentDevice')}</Badge> : null}
                    {isRevoked ? (
                      <Badge variant="secondary">{t('settings:devices.revoked')}</Badge>
                    ) : (
                      <Badge className="bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-400">{t('settings:devices.online')}</Badge>
                    )}
                  </div>
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    {device.deviceType} · {t('settings:devices.registered')} {formatDateTime(device.createdAt, i18n.language)} · {t('settings:devices.lastActive')} {device.lastActiveAt ? formatDateTime(device.lastActiveAt, i18n.language) : t('settings:devices.never')}
                  </p>
                </div>
                {!isRevoked && !isCurrent ? (
                  <Button variant="outline" type="button" className="shrink-0" onClick={() => { setRevokeError(false); setConfirmId(device.id) }}>
                    {t('settings:devices.revoke')}
                  </Button>
                ) : null}
              </Card>
            )
          })}
        </div>
      )}
      <AlertDialog open={confirmId !== null} onOpenChange={(open) => { if (!open) setConfirmId(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('settings:devices.revokeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDevice ? `${confirmDevice.deviceName} · ` : ''}{t('settings:devices.revokeConfirm')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {revokeError ? <p className="text-sm font-medium text-destructive" role="alert">{t('settings:devices.revokeFailed')}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoking}>{t('common:cancel')}</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={revoking} onClick={(event) => { event.preventDefault(); void confirmRevoke() }}>
              {t('settings:devices.revoke')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
