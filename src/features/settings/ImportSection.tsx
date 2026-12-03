import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { VaultItem, VaultItemInput, VaultListItem } from '../../client/contracts'
import { getImportFileModifiedAt, parseImportText, type ImportedVaultEntry, type ParsedImportFile } from './backup-local'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog'

type ImportMatch = { entry: ImportedVaultEntry; kind: 'new' | 'same' | 'changed'; matchedName?: string; matchedId?: string }
type ImportChoice = 'update' | 'keep-both' | 'skip'

function normalizeImportUrl(value: string): string {
  return value.trim().toLowerCase().replace(/\/+$/, '')
}

function importMatches(entry: ImportedVaultEntry, existing: VaultItem[]): ImportMatch {
  const url = normalizeImportUrl(entry.url)
  if (!url || !entry.username) return { entry, kind: 'new' }
  const matches = existing.filter((item) => normalizeImportUrl(item.url) === url && item.username === entry.username)
  const exact = matches.find((item) => item.password === entry.password)
  if (exact) return { entry, kind: 'same', matchedName: exact.name, matchedId: exact.id }
  if (matches[0]) return { entry, kind: 'changed', matchedName: matches[0].name, matchedId: matches[0].id }
  return { entry, kind: 'new' }
}

function importErrorTranslationKey(code: string): string {
  const known: Record<string, string> = {
    csv_empty: 'errors.emptyFile',
    csv_missing_header: 'errors.missingHeaders',
    csv_unclosed_quote: 'errors.malformedCsv',
    csv_mapping_required: 'errors.mappingRequired',
    bitwarden_json_invalid: 'errors.invalidBitwarden',
    bitwarden_encrypted_export: 'errors.encryptedBitwarden',
    import_unsupported_file: 'errors.unsupportedFile',
    plaintext_backup_invalid: 'errors.invalidPlaintextBackup',
    plaintext_backup_future_version: 'errors.futureVersion',
  }
  return known[code] ?? 'errors.parseFailed'
}

function toVaultItemInput(entry: ImportedVaultEntry): VaultItemInput {
  return {
    name: entry.name,
    url: entry.url,
    username: entry.username,
    password: entry.password,
    note: entry.note,
    category: entry.category,
    tags: entry.tags,
    favorite: entry.favorite,
    icon: entry.name.slice(0, 1) || '',
    ...(entry.totpSecret ? { totpSecret: entry.totpSecret } : {}),
    ...(entry.passkey ? { passkey: entry.passkey } : {}),
    ...(entry.recoveryCodes?.length ? { recoveryCodes: entry.recoveryCodes } : {}),
    ...(entry.mnemonic?.length ? { mnemonic: entry.mnemonic } : {}),
  }
}

/**
 * Import section of the Backup page. Imports CSV and Bitwarden JSON exports
 * into the vault (local parse, duplicate preview, per-row choice). Moved here
 * from the standalone /import page (Tai 2026-12-02: merge import into backup).
 */
export function ImportSection({ items, loadItem, onCreateItem, onUpdateItem, externalImport, onExternalImportConsumed }: {
  items: VaultListItem[]
  /** Loads a full decrypted item (used to compare imported entries against existing ones). */
  loadItem: (itemId: string) => Promise<VaultItem>
  /** Creates an item without navigating (unlike the vault list's create, which opens the new item). */
  onCreateItem: (input: VaultItemInput) => Promise<VaultItem | null>
  onUpdateItem: (itemId: string, input: VaultItemInput) => Promise<VaultItem | null>
  /** A parsed file handed in from the restore card (plaintext backup); consumed once, keyed by nonce. */
  externalImport?: { nonce: number; fileName: string; modifiedAt: string | null; parsed: ParsedImportFile } | null
  onExternalImportConsumed?: () => void
}) {
  const { t, i18n: activeI18n } = useTranslation(['settings', 'backup', 'vault', 'common'])
  const [selectedFileName, setSelectedFileName] = useState('')
  const [sourceFileModifiedAt, setSourceFileModifiedAt] = useState<string | null>(null)
  const [importError, setImportError] = useState('')
  const [parsedImport, setParsedImport] = useState<ParsedImportFile | null>(null)
  const [importPreview, setImportPreview] = useState<ImportMatch[] | null>(null)
  const [isCheckingImport, setIsCheckingImport] = useState(false)
  const [choices, setChoices] = useState<Record<number, ImportChoice>>({})
  const [dialogOpen, setDialogOpen] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [importWriteError, setImportWriteError] = useState('')
  const [importSuccessCount, setImportSuccessCount] = useState<number | null>(null)
  const [fullItemsById, setFullItemsById] = useState<Map<string, VaultItem>>(new Map())
  const importInputRef = useRef<HTMLInputElement>(null)

  const importCounts = useMemo(() => {
    const rows = importPreview ?? []
    return {
      new: rows.filter((row) => row.kind === 'new' || (row.kind === 'changed' && choices[row.entry.sourceIndex] === 'keep-both')).length,
      skipped: rows.filter((row) => row.kind === 'same' || (row.kind === 'changed' && choices[row.entry.sourceIndex] === 'skip')).length,
      changed: rows.filter((row) => row.kind === 'changed').length,
    }
  }, [choices, importPreview])

  const clearImportPreview = useCallback(() => {
    setSelectedFileName('')
    setSourceFileModifiedAt(null)
    setImportError('')
    setParsedImport(null)
    setImportPreview(null)
    setChoices({})
    setImportSuccessCount(null)
    if (importInputRef.current) importInputRef.current.value = ''
  }, [])

  const buildPreview = useCallback(async (parsed: ParsedImportFile) => {
    setIsCheckingImport(true)
    setImportError('')
    try {
      const currentItems = await Promise.all(items.map((item) => loadItem(item.id)))
      setFullItemsById(new Map(currentItems.map((item) => [item.id, item])))
      setImportPreview(parsed.rows.map((entry) => importMatches(entry, currentItems)))
      setChoices(Object.fromEntries(parsed.rows.map((entry) => [entry.sourceIndex, 'skip'])))
      setDialogOpen(true)
    } catch {
      setImportError('errors.localCompareUnavailable')
      setImportPreview(null)
    } finally {
      setIsCheckingImport(false)
    }
  }, [items, loadItem])

  const externalImportNonceRef = useRef(0)
  useEffect(() => {
    if (!externalImport || externalImport.nonce === externalImportNonceRef.current) return
    externalImportNonceRef.current = externalImport.nonce
    const run = async () => {
      clearImportPreview()
      setSelectedFileName(externalImport.fileName)
      setSourceFileModifiedAt(externalImport.modifiedAt)
      setParsedImport(externalImport.parsed)
      if (externalImport.parsed.rows.length === 0) {
        setImportError('errors.noLoginRows')
      } else {
        await buildPreview(externalImport.parsed)
      }
      onExternalImportConsumed?.()
    }
    void run()
  }, [externalImport, buildPreview, clearImportPreview, onExternalImportConsumed])

  const parseSelectedFile = useCallback(async (file: File) => {
    clearImportPreview()
    setSelectedFileName(file.name)
    setSourceFileModifiedAt(getImportFileModifiedAt(file.lastModified))
    try {
      const source = await file.text()
      const parsed = parseImportText(file.name, source)
      setParsedImport(parsed)
      if (parsed.rows.length === 0) {
        setImportError('errors.noLoginRows')
      } else {
        await buildPreview(parsed)
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : 'import_parse_failed'
      setImportError(importErrorTranslationKey(code))
    }
  }, [buildPreview, clearImportPreview])

  const onImportFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    if (file) void parseSelectedFile(file)
  }

  const closeDialog = useCallback(() => {
    if (importBusy) return
    setDialogOpen(false)
    clearImportPreview()
  }, [clearImportPreview, importBusy])

  const confirmImport = async () => {
    if (!importPreview || importBusy) return
    setImportBusy(true)
    setImportWriteError('')
    let imported = 0
    let failed = false
    for (const row of importPreview) {
      const choice = choices[row.entry.sourceIndex] ?? 'skip'
      if (row.kind === 'same') continue
      if (row.kind === 'changed' && choice === 'skip') continue
      try {
        if (row.kind === 'changed' && choice === 'update' && row.matchedId) {
          const existing = fullItemsById.get(row.matchedId)
          const input: VaultItemInput = {
            ...toVaultItemInput(row.entry),
            name: row.entry.name || existing?.name || '',
            icon: existing?.icon ?? (row.entry.name.slice(0, 1) || ''),
            totpSecret: row.entry.totpSecret ?? existing?.totpSecret,
            passkey: row.entry.passkey ?? existing?.passkey,
            recoveryCodes: row.entry.recoveryCodes ?? existing?.recoveryCodes,
            mnemonic: row.entry.mnemonic ?? existing?.mnemonic,
          }
          const updated = await onUpdateItem(row.matchedId, input)
          if (updated) imported += 1
          else failed = true
        } else {
          const created = await onCreateItem(toVaultItemInput(row.entry))
          if (created) imported += 1
          else failed = true
        }
      } catch {
        failed = true
      }
    }
    setImportBusy(false)
    if (failed) {
      setImportWriteError('backup:importFailed')
      return
    }
    setDialogOpen(false)
    clearImportPreview()
    // clearImportPreview resets the success count, so set it after (last write wins).
    setImportSuccessCount(imported)
  }

  return (
    <>
      <Card aria-labelledby="settings-import-title">
        <CardHeader>
          <CardTitle id="settings-import-title" className="scroll-mt-16 text-lg tracking-tight">{t('backup:importTitle')}</CardTitle>
        </CardHeader>
          <CardContent className="space-y-4">
          <div className="flex items-start justify-between gap-3"><div><strong className="block text-sm font-medium">{t('backup:localImportTitle')}</strong><p className="mt-0.5 text-xs text-muted-foreground">{t('backup:localImportDescription')}</p></div><Badge variant="secondary">{t('backup:localOnly')}</Badge></div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{selectedFileName ? <>{t('backup:selectedFile')}: <strong className="font-medium text-foreground">{selectedFileName}</strong></> : null}</span>
            <div className="flex shrink-0 gap-2">
              <input ref={importInputRef} className="sr-only" id="vault-import-file" type="file" accept=".csv,.json,text/csv,application/json" onChange={onImportFileChange} />
              <Button asChild variant="outline"><label htmlFor="vault-import-file">{t('backup:chooseImportFile')}</label></Button>
              {parsedImport ? <Button variant="outline" type="button" onClick={clearImportPreview}>{t('backup:clearImport')}</Button> : null}
            </div>
          </div>
          {isCheckingImport ? <p className="text-sm text-muted-foreground">{t('backup:checkingDuplicates')}</p> : null}
          {importError ? <p className="text-sm font-medium text-destructive" role="alert">{t(importError)}</p> : null}
          {importSuccessCount !== null ? <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400" role="status">{t('backup:importSuccess', { count: importSuccessCount })}</p> : null}
          </CardContent>
        </Card>

      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) closeDialog() }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('backup:previewTitle')}</DialogTitle>
            <DialogDescription>{t('backup:previewCount', { count: importPreview?.length ?? 0 })}</DialogDescription>
          </DialogHeader>
          <div className="min-w-0 space-y-4">
            <div className="flex items-start justify-between gap-3"><div><p className="text-xs leading-relaxed text-muted-foreground">{sourceFileModifiedAt ? t('backup:importFileModifiedAt', { date: new Intl.DateTimeFormat(activeI18n.resolvedLanguage ?? 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(sourceFileModifiedAt)) }) : t('backup:importFileTimeUnknown')}</p><p className="text-xs leading-relaxed text-muted-foreground">{t('backup:passwordsMasked')} {t('backup:sourceFileReminder')}</p></div><Badge variant="secondary">{parsedImport?.format === 'csv' ? t('backup:csvFormat') : parsedImport?.format === 'plaintext-backup' ? t('backup:plaintextFormat') : t('backup:bitwardenFormat')}</Badge></div>
            {importPreview ? (
              <>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>{t('backup:summaryNew', { count: importCounts.new })}</span><span>{t('backup:summarySame', { count: importPreview.filter((row) => row.kind === 'same').length })}</span><span>{t('backup:summaryChanged', { count: importCounts.changed })}</span><span>{t('backup:summarySkipped', { count: importCounts.skipped })}</span></div>
                <div className="flex flex-col gap-2">
                  {importPreview.map(({ entry, kind, matchedName }) => (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2" key={entry.sourceIndex}>
                      <div className="min-w-0 flex-1"><strong className="block truncate text-sm font-medium">{entry.name || entry.url || t('backup:unnamedEntry', { name: entry.username || t('backup:noWebsite') })}</strong><span className="block truncate text-xs text-muted-foreground">{entry.url || t('backup:noWebsite')} · {entry.username || t('backup:noUsername')}</span><small className="block text-xs text-muted-foreground">{t('backup:maskedPassword')}</small></div>
                      <div className="flex items-center gap-2">
                        {kind === 'same' ? <Badge variant="secondary">{t('backup:exactDuplicate')}</Badge> : null}
                        {kind === 'new' ? <Badge>{t('backup:newEntry')}</Badge> : null}
                        {kind === 'changed' ? <label className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">{t('backup:passwordDiffers', { name: matchedName ?? '' })}</span><select className="h-9 rounded-md border border-input bg-background px-3 text-sm" value={choices[entry.sourceIndex] ?? 'skip'} onChange={(event) => setChoices((current) => ({ ...current, [entry.sourceIndex]: event.target.value as ImportChoice }))}><option value="skip">{t('backup:skip')}</option><option value="update">{t('backup:updateExisting')}</option><option value="keep-both">{t('backup:keepBoth')}</option></select></label> : null}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
            {importWriteError ? <p className="text-sm font-medium text-destructive" role="alert">{t(importWriteError)}</p> : null}
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" disabled={importBusy} onClick={closeDialog}>{t('backup:cancel')}</Button>
              <Button type="button" disabled={importBusy} onClick={() => void confirmImport()}>{importBusy ? t('backup:importing') : t('backup:importSave')}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
