import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, CircleAlert, Copy, KeyRound, RefreshCw, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { VaultItem, VaultListItem } from '../../client/contracts'
import {
  assessPasswordHealth,
  DEFAULT_PASSWORD_OPTIONS,
  findReusedPasswordItemIds,
  generateVerifiedPassword,
  type PasswordAssessment,
  type PasswordCharacterClass,
  type PasswordGeneratorOptions,
} from './password-security'
import { DEFAULT_USERNAME_OPTIONS, generateUsername, type UsernameGeneratorOptions, type UsernameSeparator } from './username-generator'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Checkbox } from '../../components/ui/checkbox'
import { Label } from '../../components/ui/label'
import { Slider } from '../../components/ui/slider'

interface PasswordGeneratorPageProps {
  onCopy: (password: string, label: string) => void
}

interface PasswordHealthPageProps {
  items: VaultListItem[]
  loadItem: (itemId: string) => Promise<VaultItem>
  onOpenItem?: (itemId: string) => void
}

interface PasswordHealthInlineProps {
  itemId: string
  password: string
  itemName: string
  items: VaultListItem[]
  loadItem: (itemId: string) => Promise<VaultItem>
}

interface PasswordHealthRow {
  id: string
  name: string
  assessment: PasswordAssessment
}

const CHARACTER_OPTIONS: Array<{ key: PasswordCharacterClass; label: string }> = [
  { key: 'lowercase', label: 'lowercase' },
  { key: 'uppercase', label: 'uppercase' },
  { key: 'numbers', label: 'numbers' },
  { key: 'symbols', label: 'symbols' },
]

function strengthBadgeVariant(strength: PasswordAssessment['strength'], unknown: boolean): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (unknown) return 'outline'
  if (strength === 'must-change') return 'destructive'
  if (strength === 'acceptable') return 'secondary'
  return 'default'
}

function PasswordAssessmentView({ assessment }: { assessment: PasswordAssessment }) {
  const { t } = useTranslation('vault')
  return (
    <div className="grid gap-2" aria-live="polite">
      <Badge variant={strengthBadgeVariant(assessment.strength, assessment.leakStatus === 'unavailable' && assessment.strength !== 'must-change')} className="w-fit">
        {assessment.leakStatus === 'unavailable' && assessment.strength !== 'must-change' ? t('health.unverified') : t(`strength.${assessment.strength}`)}
      </Badge>
      <ul className="grid gap-1 text-xs text-muted-foreground">
        <li>{t('health.lengthAndClasses', { length: assessment.length, count: assessment.characterClassCount })}</li>
        {assessment.commonWeak ? <li>{t('health.commonWeak')}</li> : null}
        {assessment.reused ? <li>{t('health.reused')}</li> : null}
        {assessment.leakStatus === 'leaked' ? <li>{t('health.leaked')}</li> : null}
        {assessment.leakStatus === 'unavailable' ? <li className="font-medium text-amber-600 dark:text-amber-400">{t('health.unavailable')}</li> : null}
      </ul>
      {assessment.strength === 'acceptable' ? <p className="text-xs leading-relaxed text-muted-foreground">{t('health.acceptableHint')}</p> : null}
    </div>
  )
}

export function PasswordHealthInline({ itemId, password, itemName, items, loadItem }: PasswordHealthInlineProps) {
  const { t } = useTranslation('vault')
  const [assessment, setAssessment] = useState<PasswordAssessment | null>(null)
  const [checking, setChecking] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => () => controllerRef.current?.abort(), [])

  const checkPassword = async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setChecking(true)
    setAssessment(null)
    setLoadFailed(false)
    try {
      const passwords = [{ id: itemId, password }]
      for (const item of items) {
        if (controller.signal.aborted) return
        if (item.id === itemId) continue
        const detail = await loadItem(item.id)
        passwords.push({ id: detail.id, password: detail.password })
      }
      if (controller.signal.aborted) return
      const reusedIds = findReusedPasswordItemIds(passwords)
      const result = await assessPasswordHealth(password, reusedIds.has(itemId), { signal: controller.signal })
      if (!controller.signal.aborted) setAssessment(result)
    } catch {
      // Aborted or unavailable detail loads are discarded; no password or hash is logged.
      if (!controller.signal.aborted) setLoadFailed(true)
    } finally {
      if (!controller.signal.aborted) setChecking(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3" aria-label={t('health.itemCheckLabel', { name: itemName })}>
      <div className="min-w-0 flex-1">
        <strong className="block text-sm font-medium">{t('health.itemCheckTitle')}</strong>
        <span className="block text-xs text-muted-foreground">{t('health.localOnlyHint')}</span>
      </div>
      <Button variant="outline" type="button" onClick={() => void checkPassword()} disabled={checking}>
        {checking ? t('health.checking') : t('health.checkPassword')}
      </Button>
      {loadFailed ? <p className="w-full text-xs font-medium text-destructive" role="alert">{t('health.loadFailed')}</p> : null}
      {assessment ? <div className="w-full"><PasswordAssessmentView assessment={assessment} /></div> : null}
    </div>
  )
}

function HealthCategoryCard(props: {
  title: string
  advice: string
  count: number
  rows: PasswordHealthRow[]
  tone: 'destructive' | 'warning'
  expanded: boolean
  onToggle: () => void
  onOpenItem?: (itemId: string) => void
}) {
  const { title, advice, count, rows, tone, expanded, onToggle, onOpenItem } = props
  const iconClassName = tone === 'destructive'
    ? 'bg-destructive/15 text-destructive'
    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
  return (
    <Card className="gap-0 py-0">
      <button
        type="button"
        onClick={onToggle}
        disabled={count === 0}
        aria-expanded={expanded}
        className="flex w-full items-center gap-4 px-5 py-4 text-left disabled:cursor-default"
      >
        <span className={`flex size-11 shrink-0 items-center justify-center rounded-full ${iconClassName}`}>
          <CircleAlert size={22} aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold">{title}</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{advice}</span>
        </span>
        {count > 0 ? <ChevronDown size={20} className={`shrink-0 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" /> : null}
      </button>
      {expanded && count > 0 ? (
        <div className="border-t px-5 py-1">
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  onClick={() => onOpenItem?.(row.id)}
                  disabled={!onOpenItem}
                  className="flex w-full items-center justify-between gap-2 py-2.5 text-left text-sm disabled:cursor-default"
                >
                  <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  {onOpenItem ? <ChevronRight size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  )
}

export function PasswordHealthDashboard({ items, loadItem, onOpenItem }: PasswordHealthPageProps) {
  const { t } = useTranslation('vault')
  const [rows, setRows] = useState<PasswordHealthRow[]>([])
  const [phase, setPhase] = useState<'idle' | 'loading' | 'checking' | 'complete' | 'error'>('idle')
  const [progress, setProgress] = useState(0)
  const [expanded, setExpanded] = useState<Set<'leaked' | 'reused' | 'weak'>>(new Set())
  const controllerRef = useRef<AbortController | null>(null)
  const autoRanRef = useRef(false)
  const progressText = useMemo(() => t('health.progress', { current: progress, total: items.length }), [items.length, progress, t])

  useEffect(() => () => controllerRef.current?.abort(), [])

  const runHealthCheck = async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setRows([])
    setProgress(0)
    setPhase('loading')

    try {
      const details: Array<{ id: string; name: string; password: string }> = []
      for (const item of items) {
        if (controller.signal.aborted) return
        const detail = await loadItem(item.id)
        details.push({ id: item.id, name: item.name, password: detail.password })
      }

      if (controller.signal.aborted) return
      const reusedIds = findReusedPasswordItemIds(details)
      setPhase('checking')
      const completedRows: PasswordHealthRow[] = []
      for (const [index, detail] of details.entries()) {
        const assessment = await assessPasswordHealth(detail.password, reusedIds.has(detail.id), { signal: controller.signal })
        if (controller.signal.aborted) return
        completedRows.push({ id: detail.id, name: detail.name, assessment })
        setRows([...completedRows])
        setProgress(index + 1)
      }
      if (!controller.signal.aborted) setPhase('complete')
    } catch {
      if (!controller.signal.aborted) setPhase('error')
    }
  }

  // The report runs itself on first open; the user sees the result as soon as the check finishes.
  useEffect(() => {
    if (autoRanRef.current || items.length === 0 || phase !== 'idle') return
    autoRanRef.current = true
    void runHealthCheck()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, phase])

  const isWorking = phase === 'loading' || phase === 'checking'
  const leakedRows = rows.filter((row) => row.assessment.leakStatus === 'leaked')
  const reusedRows = rows.filter((row) => row.assessment.reused)
  const weakRows = rows.filter((row) => row.assessment.strength === 'must-change')
  const leakedCount = leakedRows.length
  const reusedCount = reusedRows.length
  const weakCount = weakRows.length

  const toggleCategory = (category: 'leaked' | 'reused' | 'weak') => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(category)) next.delete(category)
      else next.add(category)
      return next
    })
  }

  return (
    <div className="w-full space-y-6 px-[clamp(20px,4vw,48px)] pb-10 pt-8">
      {items.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t('health.emptyVault')}</p>
      ) : phase === 'complete' ? (
        rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{t('health.noResults')}</p>
        ) : (
          <>
            <div className="flex flex-col items-center gap-2 text-center">
              <h2 className="text-2xl font-semibold tracking-tight">{t('health.checkedCount', { count: rows.length })}</h2>
              <p className="max-w-xl text-sm text-muted-foreground">{t('health.localOnlyHint')}</p>
              <Button variant="outline" size="sm" type="button" onClick={() => void runHealthCheck()} disabled={isWorking}>
                {t('health.checkAgain')}
              </Button>
            </div>
            <div className="flex flex-col gap-3">
              <HealthCategoryCard title={t('health.leakedTitle', { count: leakedCount })} advice={t('health.leakedAdvice')} count={leakedCount} rows={leakedRows} tone="destructive" expanded={expanded.has('leaked')} onToggle={() => toggleCategory('leaked')} onOpenItem={onOpenItem} />
              <HealthCategoryCard title={t('health.reusedTitle', { count: reusedCount })} advice={t('health.reusedAdvice')} count={reusedCount} rows={reusedRows} tone="warning" expanded={expanded.has('reused')} onToggle={() => toggleCategory('reused')} onOpenItem={onOpenItem} />
              <HealthCategoryCard title={t('health.weakTitle', { count: weakCount })} advice={t('health.weakAdvice')} count={weakCount} rows={weakRows} tone="warning" expanded={expanded.has('weak')} onToggle={() => toggleCategory('weak')} onOpenItem={onOpenItem} />
            </div>
            <p className="text-center text-xs leading-relaxed text-muted-foreground">{t('health.privacyNote')}</p>
          </>
        )
      ) : phase === 'error' ? (
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <p className="text-sm font-medium text-destructive" role="alert">{t('health.loadFailed')}</p>
          <Button type="button" onClick={() => void runHealthCheck()}>{t('health.runHealthCheck')}</Button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 py-8 text-center" role="status" aria-live="polite">
          <span className="text-sm text-muted-foreground">{phase === 'loading' ? t('health.loadingDetails') : progressText}</span>
          {phase === 'checking' ? (
            <div className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-muted">
              <span className="block h-full bg-primary transition-all" style={{ width: `${(progress / Math.max(items.length, 1)) * 100}%` }} />
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

export function PasswordGeneratorPage({ onCopy }: PasswordGeneratorPageProps) {
  const { t } = useTranslation('vault')
  const [options, setOptions] = useState<PasswordGeneratorOptions>(DEFAULT_PASSWORD_OPTIONS)
  const [password, setPassword] = useState<string | null>(null)
  const [phase, setPhase] = useState<'idle' | 'generating' | 'generated' | 'exhausted' | 'unavailable'>('idle')
  const [notice, setNotice] = useState('')
  const [usernameOptions, setUsernameOptions] = useState<UsernameGeneratorOptions>(DEFAULT_USERNAME_OPTIONS)
  const [username, setUsername] = useState<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const classCount = CHARACTER_OPTIONS.filter(({ key }) => options[key]).length

  useEffect(() => () => controllerRef.current?.abort(), [])

  const updateLength = (length: number) => {
    setOptions((current) => ({ ...current, length }))
    setPassword(null)
    setPhase('idle')
    setNotice('')
  }

  const updateCharacterClass = (key: PasswordCharacterClass, enabled: boolean) => {
    if (!enabled && classCount <= 2) {
      setNotice(t('generator.twoClassesRequired'))
      return
    }
    setOptions((current) => ({ ...current, [key]: enabled }))
    setPassword(null)
    setPhase('idle')
    setNotice('')
  }

  const createPassword = async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setPassword(null)
    setPhase('generating')
    setNotice('')
    try {
      const result = await generateVerifiedPassword(options, { signal: controller.signal })
      if (controller.signal.aborted) return
      if (result.password) {
        setPassword(result.password)
        setPhase('generated')
      } else {
        setPhase('exhausted')
        setNotice(t('generator.exhausted', { attempts: result.attempts }))
      }
    } catch {
      if (!controller.signal.aborted) {
        setPhase('unavailable')
        setNotice(t('generator.verificationUnavailable'))
      }
    }
  }

  return (
    <div className="w-full space-y-4 px-[clamp(20px,4vw,48px)] pb-10 pt-8">
      <Card>
        <CardHeader>
          <CardTitle id="generator-panel-title">{t('generator.settingsTitle')}</CardTitle>
          <CardAction><KeyRound size={16} className="text-muted-foreground" aria-hidden="true" /></CardAction>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-2">
            <div className="text-sm font-medium">{t('generator.resultLabel')}</div>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-4 py-3">
              <span className="min-w-0 flex-1 break-all font-mono text-lg leading-snug">
                {password ?? <span className="text-muted-foreground">••••••••••••••••</span>}
              </span>
              <Button variant="ghost" size="icon" className="size-8 shrink-0" type="button" onClick={() => { if (password) onCopy(password, t('generator.passwordLabel')) }} disabled={!password} aria-label={t('generator.copy')} title={t('generator.copy')}>
                <Copy size={16} aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon" className="size-8 shrink-0" type="button" onClick={() => void createPassword()} disabled={phase === 'generating' || classCount < 2} aria-label={t('generator.generate')} title={t('generator.generate')}>
                <RefreshCw size={16} aria-hidden="true" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('generator.verifiedHint')}</p>
          </div>
          <div className="grid gap-2">
            <div className="flex items-center justify-between text-sm" id="security-password-length-label">
              <span className="font-medium">{t('generator.length')}</span><strong>{t('generator.lengthValue', { length: options.length })}</strong>
            </div>
            <Slider
              className="w-full"
              min={12}
              max={64}
              step={1}
              value={[options.length]}
              onValueChange={(values) => updateLength(values[0])}
              aria-labelledby="security-password-length-label"
              aria-valuetext={t('generator.lengthValue', { length: options.length })}
              disabled={phase === 'generating'}
            />
          </div>
          <fieldset className="grid gap-2" disabled={phase === 'generating'}>
            <legend className="text-sm font-medium">{t('generator.characterClasses')}</legend>
            <div className="grid grid-cols-2 gap-2">
              {CHARACTER_OPTIONS.map(({ key, label }) => (
                <Label className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-2 text-sm font-normal transition-colors ${options[key] ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-muted/50 hover:bg-muted'}`} key={key}>
                  <Checkbox checked={options[key]} onCheckedChange={(checked) => updateCharacterClass(key, checked === true)} />
                  {t(`generator.classes.${label}`)}
                </Label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t('generator.twoClassesRequired')}</p>
          </fieldset>
          <Button className="w-full" type="button" onClick={() => void createPassword()} disabled={phase === 'generating' || classCount < 2}>
            {phase === 'generating' ? t('generator.generating') : t('generator.generate')}
          </Button>
          {notice ? <p className={phase === 'unavailable' ? 'text-sm font-medium text-destructive' : 'text-sm text-muted-foreground'} role="status">{notice}</p> : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle id="username-panel-title">{t('username.title')}</CardTitle>
          <CardAction><User size={16} className="text-muted-foreground" aria-hidden="true" /></CardAction>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-2">
            <div className="text-sm font-medium">{t('username.resultLabel')}</div>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-4 py-3">
              <span className="min-w-0 flex-1 break-all font-mono text-lg leading-snug">
                {username ?? <span className="text-muted-foreground">••••••••••••</span>}
              </span>
              <Button variant="ghost" size="icon" className="size-8 shrink-0" type="button" onClick={() => { if (username) onCopy(username, t('username.usernameLabel')) }} disabled={!username} aria-label={t('username.copy')} title={t('username.copy')}>
                <Copy size={16} aria-hidden="true" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('username.hint')}</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Label className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-2 text-sm font-normal transition-colors ${usernameOptions.includeNumber ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-muted/50 hover:bg-muted'}`}>
              <Checkbox checked={usernameOptions.includeNumber} onCheckedChange={(checked) => setUsernameOptions((current) => ({ ...current, includeNumber: checked === true }))} />
              {t('username.includeNumber')}
            </Label>
            <Label className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-2 text-sm font-normal transition-colors ${usernameOptions.capitalize ? 'border-primary/40 bg-primary/10 text-primary' : 'border-border bg-muted/50 hover:bg-muted'}`}>
              <Checkbox checked={usernameOptions.capitalize} onCheckedChange={(checked) => setUsernameOptions((current) => ({ ...current, capitalize: checked === true }))} />
              {t('username.capitalize')}
            </Label>
          </div>
          <div className="grid gap-1.5">
            <label className="text-sm font-medium" htmlFor="security-username-separator">{t('username.separator')}</label>
            <select
              id="security-username-separator"
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={usernameOptions.separator}
              onChange={(event) => setUsernameOptions((current) => ({ ...current, separator: event.target.value as UsernameSeparator }))}
            >
              <option value="-">- ({t('username.separatorHyphen')})</option>
              <option value="_">_ ({t('username.separatorUnderscore')})</option>
              <option value="">{t('username.separatorNone')}</option>
            </select>
          </div>
          <Button className="w-full" type="button" onClick={() => setUsername(generateUsername(usernameOptions))}>
            {t('username.generate')}
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
