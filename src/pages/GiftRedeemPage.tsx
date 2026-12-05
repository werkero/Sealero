import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { VaultClient } from '../client/contracts'
import { VaultApiError } from '../client/http-vault-client'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardDescription } from '../components/ui/card'
import { Input } from '../components/ui/input'
import { Label } from '../components/ui/label'
import { useRedeemGiftCode } from '../features/billing/queries'

export function GiftRedeemPage({ vaultClient }: { vaultClient: VaultClient }) {
  const { t } = useTranslation(['billing'])
  const [searchParams] = useSearchParams()
  const [giftCode, setGiftCode] = useState('')
  const [giftPrefilled, setGiftPrefilled] = useState(false)
  const [giftMessage, setGiftMessage] = useState<{ text: string; error: boolean } | null>(null)
  const redeemMutation = useRedeemGiftCode(vaultClient)

  // `?gift=CODE` fills the redeem box (never auto-submits) and shows a hint.
  useEffect(() => {
    const code = searchParams.get('gift')
    if (code) {
      setGiftCode(code)
      setGiftPrefilled(true)
    }
    // Only on mount: the user may edit the box afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const redeem = async () => {
    const code = giftCode.trim()
    if (!code) return
    setGiftMessage(null)
    try {
      const redeemed = await redeemMutation.mutateAsync(code)
      const planName = redeemed.planCode.charAt(0).toUpperCase() + redeemed.planCode.slice(1)
      setGiftMessage({ text: t('billing:gift.redeemed', { plan: planName }), error: false })
      setGiftCode('')
    } catch (error) {
      const code = error instanceof VaultApiError ? error.code : null
      const key = code === 'gift_code_invalid' ? 'billing:gift.invalid'
        : code === 'gift_code_expired' ? 'billing:gift.expired'
          : code === 'already_subscribed' ? 'billing:gift.alreadySubscribed'
            : 'billing:gift.failed'
      setGiftMessage({ text: t(key), error: true })
    }
  }

  return (
    <div className="w-full space-y-4 p-8 max-[760px]:p-4">
      <h1 className="text-3xl font-bold tracking-tight">{t('billing:gift.title')}</h1>
      <Card>
        <CardContent className="grid gap-3 pt-6">
          <CardDescription>{t('billing:gift.desc')}</CardDescription>
          <div className="grid gap-1.5">
            <Label htmlFor="gift-code">{t('billing:gift.codeLabel')}</Label>
            <Input id="gift-code" type="text" autoComplete="off" placeholder={t('billing:gift.codePlaceholder')} value={giftCode} onChange={(event) => setGiftCode(event.target.value)} disabled={redeemMutation.isPending} className="w-full max-w-[300px]" />
          </div>
          {giftPrefilled ? <p className="text-xs text-muted-foreground">{t('billing:gift.desc')}</p> : null}
          <div>
            <Button type="button" onClick={() => void redeem()} disabled={redeemMutation.isPending || giftCode.trim() === ''}>
              {t('billing:gift.redeem')}
            </Button>
          </div>
          {giftMessage ? (
            <p className={giftMessage.error ? 'text-sm font-medium text-destructive' : 'text-sm font-medium text-emerald-600 dark:text-emerald-400'} role={giftMessage.error ? 'alert' : 'status'}>
              {giftMessage.text}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
