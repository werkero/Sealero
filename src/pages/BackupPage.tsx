import { useCallback, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { VaultIdentity, VaultItem, VaultItemInput, VaultListItem } from '../client/contracts'
import { inspectBackupContainer, type BackupContainerSummary } from '../features/settings/backup-local'
import { backupFilename } from '../features/settings/cloud-backup'
import { CloudBackupPanel } from '../features/settings/CloudBackupPanel'
import { ImportSection } from '../features/settings/ImportSection'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '../components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog'
import { Input } from '../components/ui/input'

export function BackupPage({ user, items, loadItem, onExportBackup, onExportBackupFull, onImportCreateItem, onImportUpdateItem }: {
  user: VaultIdentity
  items: VaultListItem[]
  /** Loads a full decrypted item (needed for the plaintext backup, which includes passwords). */
  loadItem: (itemId: string) => Promise<VaultItem>
  /** KEK-only v3 container for cloud backup; null when the vault is locked. */
  onExportBackup: () => Promise<Uint8Array | null>
  /** Full v3 container (KEK + recovery-key wrappings) for manual export. */
  onExportBackupFull: (masterPassword: string, recoveryKey: string) => Promise<Uint8Array>
  /** Creates an item without navigating (import only). */
  onImportCreateItem: (input: VaultItemInput) => Promise<VaultItem | null>
  onImportUpdateItem: (itemId: string, input: VaultItemInput) => Promise<VaultItem | null>
}) {
  const { t } = useTranslation(['settings', 'backup', 'vault', 'common'])
  const [backupSummary, setBackupSummary] = useState<BackupContainerSummary | null>(null)
  const [backupError, setBackupError] = useState('')
  const [backupFileName, setBackupFileName] = useState('')
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [exportMasterPassword, setExportMasterPassword] = useState('')
  const [exportRecoveryKey, setExportRecoveryKey] = useState('')
  const [exportBusy, setExportBusy] = useState(false)
  const [exportError, setExportError] = useState('')
  const [exportDoneFile, setExportDoneFile] = useState('')
  const [plaintextDialogOpen, setPlaintextDialogOpen] = useState(false)
  const [plaintextBusy, setPlaintextBusy] = useState(false)
  const [plaintextError, setPlaintextError] = useState('')
  const [plaintextDoneFile, setPlaintextDoneFile] = useState('')
  const backupInputRef = useRef<HTMLInputElement>(null)
  const exportRecoveryKeyWordCount = useMemo(() => {
    const trimmed = exportRecoveryKey.trim()
    return trimmed === '' ? 0 : trimmed.split(/\s+/).length
  }, [exportRecoveryKey])

  const onBackupFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (!file) return
    setBackupFileName(file.name)
    setBackupSummary(null)
    setBackupError('')
    try {
      const content = await file.text()
      setBackupSummary(inspectBackupContainer(content))
    } catch (error) {
      const code = error instanceof Error ? error.message : 'backup_invalid_container'
      setBackupError(code === 'backup_future_version' ? 'backup:errors.futureVersion' : 'backup:errors.invalidContainer')
    }
  }

  const openExportDialog = useCallback(() => {
    setExportMasterPassword('')
    setExportRecoveryKey('')
    setExportError('')
    setExportDoneFile('')
    setExportDialogOpen(true)
  }, [])

  const closeExportDialog = useCallback(() => {
    setExportMasterPassword('')
    setExportRecoveryKey('')
    setExportError('')
    setExportDialogOpen(false)
  }, [])

  const confirmExport = useCallback(async () => {
    if (exportBusy || !exportMasterPassword || !exportRecoveryKey.trim()) return
    setExportBusy(true)
    setExportError('')
    try {
      const bytes = await onExportBackupFull(exportMasterPassword, exportRecoveryKey)
      const filename = backupFilename(new Date())
      const blob = new Blob([bytes as BlobPart], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setExportDoneFile(filename)
      setExportMasterPassword('')
      setExportRecoveryKey('')
      setExportDialogOpen(false)
    } catch (error) {
      const code = error instanceof Error ? error.message : 'export_failed'
      setExportError(
        code === 'invalid_master_password' ? 'backup:exportWrongPassword'
          : code === 'invalid_recovery_key' ? 'backup:exportInvalidRecoveryKey'
            : code === 'vault_locked' ? 'backup:exportVaultLocked'
              : 'backup:exportFailed',
      )
    } finally {
      setExportBusy(false)
    }
  }, [exportBusy, exportMasterPassword, exportRecoveryKey, onExportBackupFull])

  const downloadPlaintextBackup = useCallback(async () => {
    if (plaintextBusy) return
    setPlaintextBusy(true)
    setPlaintextError('')
    try {
      const fullItems = await Promise.all(items.map((item) => loadItem(item.id)))
      const data = fullItems.map((item) => ({
        id: item.id,
        name: item.name,
        url: item.url,
        username: item.username,
        password: item.password,
        note: item.note,
        category: item.category,
        tags: item.tags,
        favorite: item.favorite,
        updatedAt: item.updatedAt,
        ...(item.totpSecret ? { totpSecret: item.totpSecret } : {}),
        ...(item.passkey ? { passkey: item.passkey } : {}),
        ...(item.recoveryCodes?.length ? { recoveryCodes: item.recoveryCodes } : {}),
        ...(item.mnemonic?.length ? { mnemonic: item.mnemonic } : {}),
      }))
      const payload = { format: 'sealero-plaintext-backup', version: 1, exportedAt: new Date().toISOString(), items: data }
      const filename = `sealero-plaintext-backup-${new Date().toISOString().slice(0, 10)}.json`
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setPlaintextDoneFile(filename)
      setPlaintextDialogOpen(false)
    } catch {
      setPlaintextError('backup:plaintextFailed')
    } finally {
      setPlaintextBusy(false)
    }
  }, [plaintextBusy, items, loadItem])

  return (
    <div className="w-full space-y-6 px-[clamp(20px,4vw,48px)] pb-10 pt-8">
      <Card aria-labelledby="settings-export-title">
        <CardHeader>
          <CardTitle id="settings-export-title" className="scroll-mt-16 text-lg tracking-tight">{t('backup:exportTitle')}</CardTitle>
        </CardHeader>
          <CardContent className="space-y-4">
          <div className="flex items-start justify-between gap-3"><div><strong className="block text-sm font-medium">{t('backup:encryptedBackupTitle')}</strong><p className="mt-0.5 text-xs text-muted-foreground">{t('backup:encryptedBackupDescription')}</p></div><Badge variant="secondary">{t('backup:formatV3')}</Badge></div>
          {exportDoneFile ? <p className="text-sm text-muted-foreground" role="status">{t('backup:exportDone')}: <strong className="font-medium text-foreground">{exportDoneFile}</strong></p> : null}
          {plaintextDoneFile ? <p className="text-sm text-muted-foreground" role="status">{t('backup:exportDone')}: <strong className="font-medium text-foreground">{plaintextDoneFile}</strong></p> : null}
          </CardContent>
        <CardFooter className="border-t"><div className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">{t('backup:secretBoundary')}</div><div className="ml-auto flex shrink-0 gap-2"><Button variant="outline" type="button" onClick={() => setPlaintextDialogOpen(true)}>{t('backup:plaintextButton')}</Button><Button type="button" onClick={openExportDialog}>{t('backup:exportButton')}</Button></div></CardFooter>
        </Card>

      <Card aria-labelledby="settings-restore-title">
        <CardHeader>
          <CardTitle id="settings-restore-title" className="scroll-mt-16 text-lg tracking-tight">{t('backup:restoreTitle')}</CardTitle>
        </CardHeader>
          <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground">{t('backup:restoreDescription')}</p>
          <input ref={backupInputRef} className="sr-only" id="vault-backup-file" type="file" accept=".json,application/json" onChange={(event) => void onBackupFileChange(event)} />
          <div className="flex flex-wrap items-center justify-between gap-3"><span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{backupFileName}</span><Button asChild variant="outline" className="shrink-0"><label htmlFor="vault-backup-file">{t('backup:chooseBackupFile')}</label></Button></div>
          {backupError ? <p className="text-sm font-medium text-destructive" role="alert">{t(backupError)}</p> : null}
          {backupSummary ? <div className="grid gap-1 rounded-lg bg-muted p-3" role="status"><strong className="text-sm font-medium">{t('backup:containerRecognized', { version: backupSummary.version })}</strong><p className="text-xs text-muted-foreground">{t('backup:integrityNotChecked')}</p><span className="text-xs text-muted-foreground">{t('backup:restoreUnavailable')}</span></div> : null}
          </CardContent>
        </Card>

      <Dialog open={exportDialogOpen} onOpenChange={(open) => { if (!open) closeExportDialog() }}>
        <DialogContent className="max-h-[calc(100dvh-4rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('backup:exportDialogTitle')}</DialogTitle>
            <DialogDescription>{t('backup:exportDialogDescription')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <label className="grid gap-1.5"><span className="text-sm font-medium">{t('backup:exportMasterPassword')}</span><Input type="password" value={exportMasterPassword} autoComplete="current-password" onChange={(event) => setExportMasterPassword(event.target.value)} /></label>
            <label className="grid gap-1.5"><span className="text-sm font-medium">{t('backup:exportRecoveryKey')}</span><Input type="password" value={exportRecoveryKey} autoComplete="off" placeholder={t('backup:exportRecoveryKeyPlaceholder')} onChange={(event) => setExportRecoveryKey(event.target.value)} /><span className="text-right text-xs text-muted-foreground">{exportRecoveryKeyWordCount} / 24</span></label>
            {exportError ? <p className="text-sm font-medium text-destructive" role="alert">{t(exportError)}</p> : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={closeExportDialog}>{t('backup:cancel')}</Button>
              <Button type="button" disabled={exportBusy || !exportMasterPassword || !exportRecoveryKey.trim()} onClick={() => void confirmExport()}>{exportBusy ? t('backup:backingUp') : t('backup:exportButton')}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={plaintextDialogOpen} onOpenChange={setPlaintextDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('backup:plaintextButton')}</DialogTitle>
            <DialogDescription>{t('backup:plaintextDialogDescription')}</DialogDescription>
          </DialogHeader>
          {plaintextError ? <p className="text-sm font-medium text-destructive" role="alert">{t(plaintextError)}</p> : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" disabled={plaintextBusy} onClick={() => void downloadPlaintextBackup()}>{plaintextBusy ? t('backup:backingUp') : t('backup:plaintextConfirm')}</Button>
            <Button variant="outline" type="button" onClick={() => setPlaintextDialogOpen(false)}>{t('backup:cancel')}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <ImportSection items={items} loadItem={loadItem} onCreateItem={onImportCreateItem} onUpdateItem={onImportUpdateItem} />

      <Card aria-labelledby="settings-cloud-title">
        <CardHeader>
          <CardTitle id="settings-cloud-title" className="scroll-mt-16 text-lg tracking-tight">{t('backup:cloudTitle')}</CardTitle>
        </CardHeader>
          <CardContent className="space-y-4">
          <CloudBackupPanel user={user} items={items} exportBackup={onExportBackup} />
          </CardContent>
        </Card>
    </div>
  )
}
