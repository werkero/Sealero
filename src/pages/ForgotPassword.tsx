import { useState, type FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AuthShell } from '../App'
import type { VaultClient } from '../client/contracts'
import { VaultApiError } from '../client/http-vault-client'
import type { AppearancePreference } from '../features/settings/preferences'
import { Button } from '../components/ui/button'
import { Card } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'

type ForgotPasswordStep = 'email' | 'reset' | 'done'

export function ForgotPassword({ vaultClient, onNavigate, onAppearanceChange }: {
  vaultClient: VaultClient
  onNavigate: (path: string) => void
  onAppearanceChange: (preference: AppearancePreference) => void
}) {
  const { t } = useTranslation(['common', 'auth'])
  const [step, setStep] = useState<ForgotPasswordStep>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [newLoginPassword, setNewLoginPassword] = useState('')
  const [confirmNewLoginPassword, setConfirmNewLoginPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [infoKey, setInfoKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)

  const submitEmail = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorKey(null)
    setBusy(true)
    try {
      await vaultClient.forgotPassword(email)
      setStep('reset')
    } catch (error) {
      if (error instanceof VaultApiError && error.code === 'password_recovery_disabled') setErrorKey('forgotPasswordDisabled')
      else if (error instanceof VaultApiError && error.code === 'rate_limited') setErrorKey('forgotPasswordRateLimited')
      else if (error instanceof VaultApiError && error.code === 'invalid_request') setErrorKey('forgotPasswordFailed')
      else setErrorKey('forgotPasswordFailed')
    } finally {
      setBusy(false)
    }
  }

  const submitReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorKey(null)
    if (newLoginPassword.length < 8) {
      setErrorKey('registerPasswordTooShort')
      return
    }
    if (newLoginPassword !== confirmNewLoginPassword) {
      setErrorKey('registerPasswordMismatch')
      return
    }
    setBusy(true)
    try {
      await vaultClient.resetPassword(email, code, newLoginPassword)
      setStep('done')
    } catch (error) {
      if (error instanceof VaultApiError && error.code === 'password_recovery_disabled') setErrorKey('forgotPasswordDisabled')
      else if (error instanceof VaultApiError && error.code === 'invalid_auth_code') setErrorKey('forgotPasswordInvalidCode')
      else if (error instanceof VaultApiError && error.code === 'rate_limited') setErrorKey('forgotPasswordRateLimited')
      else setErrorKey('forgotPasswordResetFailed')
    } finally {
      setBusy(false)
    }
  }

  const resendCode = async () => {
    if (resendCooldown > 0) return
    setErrorKey(null)
    setInfoKey(null)
    try {
      await vaultClient.forgotPassword(email)
      setInfoKey('resendCodeSent')
      setResendCooldown(60)
      const timer = window.setInterval(() => {
        setResendCooldown((remaining) => {
          if (remaining <= 1) {
            window.clearInterval(timer)
            return 0
          }
          return remaining - 1
        })
      }, 1000)
    } catch (error) {
      if (error instanceof VaultApiError && error.code === 'password_recovery_disabled') setErrorKey('forgotPasswordDisabled')
      else if (error instanceof VaultApiError && error.code === 'rate_limited') setErrorKey('forgotPasswordRateLimited')
      else setErrorKey('resendCodeFailed')
    }
  }

  return (
    <AuthShell onNavigate={onNavigate} onAppearanceChange={onAppearanceChange}>
      <Card className="mt-[19px] gap-[0px] rounded-[16px]! pt-[clamp(24px,4vw,31px)] pb-[clamp(20px,3vw,25px)] px-[clamp(20px,4vw,34px)] [box-shadow:0_12px_42px_rgb(23_32_52/5%)] max-[700px]:p-[26px_22px_22px] max-[390px]:rounded-[14px] max-[390px]:px-[17px] dark:shadow-[0_18px_52px_rgb(0_0_0/24%)]" aria-labelledby="forgot-password-title">
        {step === 'done' ? (
          <>
            <h1 id="forgot-password-title" className="m-0 text-[clamp(24px,3vw,30px)] font-[640] tracking-[-0.05em] leading-[1.15] text-foreground">{t('auth:forgotPasswordDoneTitle')}</h1>
            <p className="mt-[9px] text-[13px] leading-[1.65] text-[#737b88] dark:text-[oklch(0.865_0.01_264.5)]">{t('auth:forgotPasswordDoneSubtitle')}</p>
            <Button className="mt-[25px] h-12 w-full rounded-[11px]! px-[18px] gap-[14px] font-[620]! text-sm! hover:-translate-y-px" type="button" onClick={() => onNavigate('/login')}>{t('auth:forgotPasswordBackToLogin')}</Button>
          </>
        ) : (
          <>
            <h1 id="forgot-password-title" className="m-0 text-[clamp(24px,3vw,30px)] font-[640] tracking-[-0.05em] leading-[1.15] text-foreground">{t('auth:forgotPasswordTitle')}</h1>
            {step === 'email' ? (
              <>
                <p className="mt-[9px] text-[13px] leading-[1.65] text-[#737b88] dark:text-[oklch(0.865_0.01_264.5)]">{t('auth:forgotPasswordSubtitle')}</p>
                <form className="mt-[25px] flex flex-col gap-4" onSubmit={submitEmail}>
                  <Label className="text-xs! font-[620]! text-[#38404c] dark:text-[oklch(0.865_0.01_264.5)]" htmlFor="forgot-password-email">{t('auth:emailLabel')}</Label>
                  <Input
                    className="h-[45px] rounded-[9px]! px-3 text-[13px]! bg-white/55 placeholder:text-[#a0a6b0] md:text-[13px]! dark:bg-white/5 dark:placeholder:text-[oklch(0.774_0.022_261.8)]"
                    id="forgot-password-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    placeholder={t('auth:emailPlaceholder')}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                  {errorKey ? <p className="mt-3 text-xs leading-[1.6] text-[#b3261e] dark:text-[#ff9d94]" role="alert">{t(`auth:${errorKey}`)}</p> : null}
                  <Button className="h-12 w-full rounded-[11px]! px-[18px] gap-[14px] font-[620]! text-sm! hover:-translate-y-px" type="submit" disabled={busy}>{t('auth:forgotPasswordSendCodeButton')}</Button>
                </form>
                <p className="mt-5 text-center text-xs text-muted-foreground"><a className="font-semibold text-primary no-underline hover:underline focus-visible:outline-3 focus-visible:outline-[#a9c3ff] focus-visible:outline-offset-[3px]" href="/login" onClick={(event) => { event.preventDefault(); onNavigate('/login') }}>{t('auth:forgotPasswordBackToLogin')}</a></p>
              </>
            ) : null}
            {step === 'reset' ? (
              <>
                <p className="mt-[9px] text-[13px] leading-[1.65] text-[#737b88] dark:text-[oklch(0.865_0.01_264.5)]">{t('auth:forgotPasswordResetSubtitle', { email })}</p>
                <form className="mt-[25px] flex flex-col gap-4" onSubmit={submitReset}>
                  <Label className="text-xs! font-[620]! text-[#38404c] dark:text-[oklch(0.865_0.01_264.5)]" htmlFor="forgot-password-code">{t('auth:verificationCodeLabel')}</Label>
                  <Input
                    className="h-[45px] rounded-[9px]! px-3 text-[13px]! bg-white/55 placeholder:text-[#a0a6b0] md:text-[13px]! dark:bg-white/5 dark:placeholder:text-[oklch(0.774_0.022_261.8)]"
                    id="forgot-password-code"
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder={t('auth:verificationCodePlaceholder')}
                    value={code}
                    onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                    required
                  />
                  <Label className="text-xs! font-[620]! text-[#38404c] dark:text-[oklch(0.865_0.01_264.5)]" htmlFor="forgot-password-new-password">{t('auth:forgotPasswordNewPasswordLabel')}</Label>
                  <div className="relative">
                    <Input
                      className="h-[45px] rounded-[9px]! pl-3 pr-12 text-[13px]! bg-white/55 placeholder:text-[#a0a6b0] md:text-[13px]! dark:bg-white/5 dark:placeholder:text-[oklch(0.774_0.022_261.8)]"
                      id="forgot-password-new-password"
                      name="new-login-password"
                      type={passwordVisible ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder={t('auth:forgotPasswordNewPasswordPlaceholder')}
                      value={newLoginPassword}
                      onChange={(event) => setNewLoginPassword(event.target.value)}
                      required
                    />
                    <button className="absolute top-1/2 right-2 -translate-y-1/2 inline-flex items-center justify-center border-0 bg-transparent p-1.5 text-xs font-[580] text-muted-foreground hover:text-primary cursor-pointer" type="button" onClick={() => setPasswordVisible((visible) => !visible)} aria-label={passwordVisible ? t('common:hide') : t('common:show')}>
                      {passwordVisible ? (
                        <EyeOff size={18} aria-hidden="true" />
                      ) : (
                        <Eye size={18} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  <Label className="text-xs! font-[620]! text-[#38404c] dark:text-[oklch(0.865_0.01_264.5)]" htmlFor="forgot-password-new-password-confirm">{t('auth:forgotPasswordNewPasswordConfirmLabel')}</Label>
                  <div className="relative">
                    <Input
                      className="h-[45px] rounded-[9px]! pl-3 pr-12 text-[13px]! bg-white/55 placeholder:text-[#a0a6b0] md:text-[13px]! dark:bg-white/5 dark:placeholder:text-[oklch(0.774_0.022_261.8)]"
                      id="forgot-password-new-password-confirm"
                      name="new-login-password-confirm"
                      type={passwordVisible ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder={t('auth:forgotPasswordNewPasswordConfirmPlaceholder')}
                      value={confirmNewLoginPassword}
                      onChange={(event) => setConfirmNewLoginPassword(event.target.value)}
                      required
                    />
                    <button className="absolute top-1/2 right-2 -translate-y-1/2 inline-flex items-center justify-center border-0 bg-transparent p-1.5 text-xs font-[580] text-muted-foreground hover:text-primary cursor-pointer" type="button" onClick={() => setPasswordVisible((visible) => !visible)} aria-label={passwordVisible ? t('common:hide') : t('common:show')}>
                      {passwordVisible ? (
                        <EyeOff size={18} aria-hidden="true" />
                      ) : (
                        <Eye size={18} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {errorKey ? <p className="mt-3 text-xs leading-[1.6] text-[#b3261e] dark:text-[#ff9d94]" role="alert">{t(`auth:${errorKey}`)}</p> : null}
                  {infoKey ? <p className="mt-3 text-xs leading-[1.6] text-[#2e7d32] dark:text-[#7ec98a]" role="status">{t(`auth:${infoKey}`)}</p> : null}
                  <Button className="h-12 w-full rounded-[11px]! px-[18px] gap-[14px] font-[620]! text-sm! hover:-translate-y-px" type="submit" disabled={busy}>{t('auth:forgotPasswordResetButton')}</Button>
                  <Button variant="outline" className="h-12 w-full rounded-[11px]! px-[18px] gap-[14px] font-[620]! text-sm! hover:-translate-y-px" type="button" onClick={resendCode} disabled={busy || resendCooldown > 0}>
                    {resendCooldown > 0 ? t('auth:resendCodeCooldown', { seconds: resendCooldown }) : t('auth:resendCode')}
                  </Button>
                </form>
              </>
            ) : null}
          </>
        )}
      </Card>
    </AuthShell>
  )
}
