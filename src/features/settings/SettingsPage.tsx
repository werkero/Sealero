import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VaultIdentity } from '../../client/contracts'
import { VaultApiError } from '../../client/http-vault-client'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../../components/ui/card'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { UserAvatar } from '../../components/UserAvatar'

export function SettingsPage({ user, onRequestDeleteCode, onDeleteAccount, onLogout, isAdmin, autoLockMinutes, onAutoLockMinutesChange, onUpdateUserProfile, onChangeLoginPassword }: {
  user: VaultIdentity
  /** Sends the 6-digit account-deletion code to the user's email. */
  onRequestDeleteCode: () => Promise<void>
  /** Permanently deletes the account. */
  onDeleteAccount: (input: { loginPassword: string; emailCode: string; backupExportedConfirmed: boolean }) => Promise<void>
  /** Clears the local session and returns to the landing page (used after the account is deleted). */
  onLogout: () => void
  /** Whether the current user is an admin (admins cannot delete their own account). */
  isAdmin: boolean
  autoLockMinutes: number
  onAutoLockMinutesChange: (minutes: number) => Promise<boolean>
  onUpdateUserProfile: (input: { display_name?: string; avatar_url?: string }) => Promise<boolean>
  /** Changes the login password; null on success, the server error code on failure. */
  onChangeLoginPassword: (oldLoginPassword: string, newLoginPassword: string) => Promise<string | null>
}) {
  const { t } = useTranslation(['settings', 'backup', 'vault', 'common'])
  const [profileDisplayName, setProfileDisplayName] = useState(user.display_name ?? '')
  const [profileAvatarUrl, setProfileAvatarUrl] = useState(user.avatar_url ?? '')
  const [profileBusy, setProfileBusy] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [currentLoginPassword, setCurrentLoginPassword] = useState('')
  const [newLoginPassword, setNewLoginPassword] = useState('')
  const [confirmLoginPassword, setConfirmLoginPassword] = useState('')
  const [loginPasswordFormOpen, setLoginPasswordFormOpen] = useState(false)
  const [loginPasswordBusy, setLoginPasswordBusy] = useState(false)
  const [loginPasswordError, setLoginPasswordError] = useState('')
  const [loginPasswordSuccess, setLoginPasswordSuccess] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [adminDeleteDialogOpen, setAdminDeleteDialogOpen] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteCode, setDeleteCode] = useState('')
  const [deleteBackupConfirmed, setDeleteBackupConfirmed] = useState(false)
  const [deleteCodeSent, setDeleteCodeSent] = useState(false)
  const [deleteCodeCooldown, setDeleteCodeCooldown] = useState(0)
  const [deleteCodeBusy, setDeleteCodeBusy] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => {
    if (deleteCodeCooldown <= 0) return
    const timer = window.setTimeout(() => setDeleteCodeCooldown((current) => current - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [deleteCodeCooldown])

  const resetDeleteForm = useCallback(() => {
    setDeletePassword('')
    setDeleteCode('')
    setDeleteBackupConfirmed(false)
    setDeleteCodeSent(false)
    setDeleteCodeCooldown(0)
    setDeleteCodeBusy(false)
    setDeleteBusy(false)
    setDeleteError('')
  }, [])

  const deleteErrorKey = (error: unknown): string => {
    if (error instanceof VaultApiError) {
      if (error.code === 'invalid_credentials') return 'deleteAccountErrors.invalidCredentials'
      if (error.code === 'invalid_auth_code') return 'deleteAccountErrors.invalidCode'
      if (error.code === 'backup_export_required') return 'deleteAccountErrors.backupRequired'
      if (error.code === 'self_deletion_forbidden') return 'deleteAccountErrors.forbidden'
      if (error.code === 'rate_limited') return 'deleteAccountErrors.rateLimited'
    }
    return 'deleteAccountErrors.failed'
  }

  const sendDeleteCode = async () => {
    setDeleteError('')
    setDeleteCodeBusy(true)
    try {
      await onRequestDeleteCode()
      setDeleteCodeSent(true)
      setDeleteCodeCooldown(60)
    } catch (error) {
      setDeleteError(deleteErrorKey(error))
    } finally {
      setDeleteCodeBusy(false)
    }
  }

  const confirmDeleteAccount = async () => {
    setDeleteError('')
    setDeleteBusy(true)
    try {
      await onDeleteAccount({ loginPassword: deletePassword, emailCode: deleteCode, backupExportedConfirmed: deleteBackupConfirmed })
      setDeleteDialogOpen(false)
      resetDeleteForm()
      onLogout()
    } catch (error) {
      setDeleteError(deleteErrorKey(error))
    } finally {
      setDeleteBusy(false)
    }
  }
  useEffect(() => {
    setProfileDisplayName(user.display_name ?? '')
    setProfileAvatarUrl(user.avatar_url ?? '')
  }, [user.display_name, user.avatar_url])

  const profileChanged = profileDisplayName !== (user.display_name ?? '') || profileAvatarUrl !== (user.avatar_url ?? '')

  const saveProfile = useCallback(async () => {
    if (profileBusy || !profileChanged) return
    setProfileBusy(true)
    setProfileError('')
    const ok = await onUpdateUserProfile({ display_name: profileDisplayName, avatar_url: profileAvatarUrl })
    setProfileBusy(false)
    if (!ok) setProfileError('vault:saveFailed')
  }, [profileBusy, profileChanged, profileDisplayName, profileAvatarUrl, onUpdateUserProfile])

  const resetLoginPasswordForm = useCallback(() => {
    setCurrentLoginPassword('')
    setNewLoginPassword('')
    setConfirmLoginPassword('')
    setLoginPasswordError('')
    setLoginPasswordFormOpen(false)
  }, [])

  const saveLoginPassword = useCallback(async () => {
    if (loginPasswordBusy) return
    setLoginPasswordError('')
    setLoginPasswordSuccess(false)
    if (newLoginPassword.length < 8) {
      setLoginPasswordError('changeLoginPasswordTooShort')
      return
    }
    if (newLoginPassword !== confirmLoginPassword) {
      setLoginPasswordError('changeLoginPasswordMismatch')
      return
    }
    setLoginPasswordBusy(true)
    const failure = await onChangeLoginPassword(currentLoginPassword, newLoginPassword)
    setLoginPasswordBusy(false)
    if (failure) {
      setLoginPasswordError(failure === 'invalid_credentials' ? 'changeLoginPasswordWrongCurrent' : 'changeLoginPasswordFailed')
      return
    }
    resetLoginPasswordForm()
    setLoginPasswordSuccess(true)
  }, [loginPasswordBusy, currentLoginPassword, newLoginPassword, confirmLoginPassword, onChangeLoginPassword, resetLoginPasswordForm])

  return (
    <div className="w-full space-y-6 px-[clamp(20px,4vw,48px)] pb-10 pt-8">
      <Card aria-labelledby="settings-avatar-title">
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle id="settings-avatar-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:avatarTitle')}</CardTitle>
              <CardDescription>{t('settings:avatarDescription')}</CardDescription>
            </div>
            <UserAvatar displayName={user.display_name} avatarUrl={user.avatar_url} email={user.email} className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-full bg-primary text-xl font-semibold text-primary-foreground" />
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="grid gap-1.5"><span className="text-sm font-medium">{t('settings:avatarUrl')}</span><Input value={profileAvatarUrl} placeholder="https://" className="w-full max-w-[300px]" onChange={(event) => setProfileAvatarUrl(event.target.value)} /></label>
          {profileError ? <p className="text-sm font-medium text-destructive" role="alert">{t(profileError)}</p> : null}
        </CardContent>
        <CardFooter className="border-t"><span className="text-sm text-muted-foreground">{t('settings:avatarHint')}</span><Button type="button" className="ml-auto" disabled={profileBusy || !profileChanged} onClick={() => void saveProfile()}>{t('settings:save')}</Button></CardFooter>
      </Card>

      <Card aria-labelledby="settings-display-name-title">
        <CardHeader>
          <CardTitle id="settings-display-name-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:displayName')}</CardTitle>
          <CardDescription>{t('settings:displayNameDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Input value={profileDisplayName} placeholder={user.email} maxLength={64} aria-label={t('settings:displayName')} className="w-full max-w-[300px]" onChange={(event) => setProfileDisplayName(event.target.value)} />
          {profileError ? <p className="text-sm font-medium text-destructive" role="alert">{t(profileError)}</p> : null}
        </CardContent>
        <CardFooter className="border-t"><span className="text-sm text-muted-foreground">{t('settings:displayNameHint')}</span><Button type="button" className="ml-auto" disabled={profileBusy || !profileChanged} onClick={() => void saveProfile()}>{t('settings:save')}</Button></CardFooter>
      </Card>

      <Card aria-labelledby="settings-account-title">
        <CardHeader>
          <CardTitle id="settings-account-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:accountId')}</CardTitle>
          <CardDescription>{t('settings:accountIdDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="break-all font-mono text-sm">{user.id}</p>
        </CardContent>
      </Card>

      <Card aria-labelledby="settings-email-title">
        <CardHeader>
          <CardTitle id="settings-email-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:emailTitle')}</CardTitle>
          <CardDescription>{t('settings:emailDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="break-all text-sm font-medium">{user.email}</p>
        </CardContent>
      </Card>

      <Card aria-labelledby="settings-change-login-password-title">
        <CardHeader>
          <CardTitle id="settings-change-login-password-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:changeLoginPasswordTitle')}</CardTitle>
          <CardDescription>{t('settings:changeLoginPasswordDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loginPasswordFormOpen ? (
            <>
              <label className="grid gap-1.5"><span className="text-sm font-medium">{t('settings:changeLoginPasswordCurrentLabel')}</span><Input type="password" autoComplete="current-password" value={currentLoginPassword} className="w-full max-w-[300px]" onChange={(event) => setCurrentLoginPassword(event.target.value)} /></label>
              <label className="grid gap-1.5"><span className="text-sm font-medium">{t('settings:changeLoginPasswordNewLabel')}</span><Input type="password" autoComplete="new-password" value={newLoginPassword} className="w-full max-w-[300px]" onChange={(event) => setNewLoginPassword(event.target.value)} /></label>
              <label className="grid gap-1.5"><span className="text-sm font-medium">{t('settings:changeLoginPasswordConfirmLabel')}</span><Input type="password" autoComplete="new-password" value={confirmLoginPassword} className="w-full max-w-[300px]" onChange={(event) => setConfirmLoginPassword(event.target.value)} /></label>
            </>
          ) : null}
        </CardContent>
        <CardFooter className="border-t">
          {loginPasswordError ? <p className="text-sm font-medium text-destructive" role="alert">{t(`settings:${loginPasswordError}`)}</p> : null}
          {!loginPasswordError && loginPasswordSuccess ? <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400" role="status">{t('settings:changeLoginPasswordSuccess')}</p> : null}
          {loginPasswordFormOpen ? (
            <div className="ml-auto flex gap-2">
              <Button type="button" variant="outline" onClick={() => resetLoginPasswordForm()}>{t('common:cancel')}</Button>
              <Button type="button" disabled={loginPasswordBusy || !currentLoginPassword || !newLoginPassword || !confirmLoginPassword} onClick={() => void saveLoginPassword()}>{t('settings:save')}</Button>
            </div>
          ) : (
            <Button type="button" variant="outline" className="ml-auto" onClick={() => { setLoginPasswordSuccess(false); setLoginPasswordFormOpen(true) }}>{t('settings:changeLoginPasswordEdit')}</Button>
          )}
        </CardFooter>
      </Card>

      <Card aria-labelledby="settings-server-title">
        <CardHeader>
          <CardTitle id="settings-server-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:serverTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-sm font-bold text-primary-foreground" aria-hidden="true">S</span><strong className="block text-sm font-medium">{t('settings:officialCloud')}</strong></div>
        </CardContent>
        <CardFooter className="border-t"><span className="text-xs text-muted-foreground">{t('settings:v1ReadOnly')}</span><Badge variant="secondary" className="ml-auto">{t('settings:readOnly')}</Badge></CardFooter>
      </Card>

      <Card aria-labelledby="settings-autolock-title">
        <CardHeader>
          <CardTitle id="settings-autolock-title" className="scroll-mt-16 text-lg tracking-tight">{t('settings:autoLockTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="flex items-center justify-between gap-3"><label className="text-sm text-muted-foreground" htmlFor="settings-autolock-minutes">{t('settings:idleLabel')}</label><select id="settings-autolock-minutes" className="h-9 rounded-md border border-input bg-background px-3 text-sm" value={autoLockMinutes} onChange={(event) => void onAutoLockMinutesChange(Number(event.target.value))} aria-label={t('settings:autoLockTitle')}>{[5, 15, 30, 60].map((minutes) => <option key={minutes} value={minutes}>{minutes} {t('settings:minutes')}</option>)}</select></CardContent>
      </Card>

      <Card aria-labelledby="settings-delete-account-title">
        <CardHeader>
          <CardTitle id="settings-delete-account-title" className="scroll-mt-16 text-lg tracking-tight text-destructive">{t('settings:deleteAccountTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t('settings:deleteAccountDescription')}</p>
          <Button variant="destructive" type="button" className="shrink-0" onClick={() => { if (isAdmin) setAdminDeleteDialogOpen(true); else setDeleteDialogOpen(true) }}>{t('settings:deleteAccountButton')}</Button>
        </CardContent>
      </Card>

      <Dialog open={adminDeleteDialogOpen} onOpenChange={setAdminDeleteDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('settings:deleteAccountTitle')}</DialogTitle>
            <DialogDescription>{t('settings:deleteAccountErrors.forbidden')}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end">
            <Button type="button" onClick={() => setAdminDeleteDialogOpen(false)}>{t('common:close')}</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteDialogOpen} onOpenChange={(open) => { setDeleteDialogOpen(open); if (!open) resetDeleteForm() }}>
        <DialogContent className="max-h-[calc(100dvh-4rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('settings:deleteAccountTitle')}</DialogTitle>
            <DialogDescription>{t('settings:deleteAccountWarning')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <Checkbox checked={deleteBackupConfirmed} onCheckedChange={(checked) => setDeleteBackupConfirmed(checked === true)} />
              <span>{t('settings:deleteAccountBackupLabel')}</span>
            </label>
            <div className="grid gap-1.5">
              <label className="text-sm font-medium" htmlFor="settings-delete-password">{t('settings:deleteAccountLoginPassword')}</label>
              <Input id="settings-delete-password" type="password" value={deletePassword} autoComplete="current-password" onChange={(event) => setDeletePassword(event.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <label className="text-sm font-medium" htmlFor="settings-delete-code">{t('settings:deleteAccountEmailCode')}</label>
              <div className="flex gap-2">
                <Input id="settings-delete-code" value={deleteCode} inputMode="numeric" autoComplete="one-time-code" maxLength={6} onChange={(event) => setDeleteCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />
                <Button variant="outline" type="button" className="shrink-0" disabled={deleteCodeBusy || deleteCodeCooldown > 0} onClick={() => void sendDeleteCode()}>
                  {deleteCodeCooldown > 0 ? t('settings:deleteAccountResendIn', { seconds: deleteCodeCooldown }) : deleteCodeSent ? t('settings:deleteAccountResend') : t('settings:deleteAccountSendCode')}
                </Button>
              </div>
              {deleteCodeSent ? <span className="text-xs text-muted-foreground">{t('settings:deleteAccountCodeSent')}</span> : null}
            </div>
            {deleteError ? <p className="text-sm font-medium text-destructive" role="alert">{t(deleteError)}</p> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="destructive" type="button" disabled={deleteBusy || !deleteBackupConfirmed || !deletePassword || deleteCode.length !== 6} onClick={() => void confirmDeleteAccount()}>{deleteBusy ? t('settings:deleteAccountDeleting') : t('settings:deleteAccountConfirm')}</Button>
              <Button variant="outline" type="button" onClick={() => setDeleteDialogOpen(false)}>{t('backup:cancel')}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
