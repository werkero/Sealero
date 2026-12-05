import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VaultClient } from '../client/contracts'
import { Card, CardContent } from '../components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import { TablePagination } from '../features/admin/table-pagination'
import { useBillingPayments } from '../features/billing/queries'

function formatPaymentAmount(amountCents: number): string {
  const dollars = amountCents / 100
  return Number.isInteger(dollars) ? `$${dollars}` : `$${dollars.toFixed(2)}`
}

function formatPaymentDate(value: string, language: string): string {
  return new Date(value).toLocaleDateString(language)
}

export function OrdersPage({ vaultClient }: { vaultClient: VaultClient }) {
  const { t, i18n } = useTranslation(['billing'])
  const [cursorStack, setCursorStack] = useState<(string | null)[]>([null])
  const { data: paymentsPage, isLoading: paymentsLoading } = useBillingPayments(vaultClient, cursorStack[cursorStack.length - 1] ?? null, 100)
  const nextPage = () => {
    if (!paymentsPage?.hasMore || !paymentsPage.nextCursor) return
    setCursorStack((stack) => [...stack, paymentsPage.nextCursor as string])
  }
  const previousPage = () => {
    if (cursorStack.length < 2) return
    setCursorStack((stack) => stack.slice(0, -1))
  }
  return (
    <div className="w-full space-y-4 p-8 max-[760px]:p-4">
      <h1 className="text-3xl font-bold tracking-tight">{t('billing:payments.title')}</h1>
      <Card>
        <CardContent className="space-y-4 pt-6">
          {paymentsLoading && paymentsPage === undefined ? (
            <p className="text-sm text-muted-foreground">{t('billing:plan.loading')}</p>
          ) : paymentsPage !== undefined && paymentsPage.payments.length > 0 ? (
            <div className="overflow-x-auto">
              <Table className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t('billing:payments.amount')}</TableHead>
                    <TableHead scope="col">{t('billing:payments.date')}</TableHead>
                    <TableHead scope="col">{t('billing:payments.status')}</TableHead>
                    <TableHead scope="col">{t('billing:payments.chargeType')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paymentsPage.payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatPaymentAmount(payment.amountCents)}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{payment.paidAt ? formatPaymentDate(payment.paidAt, i18n.language) : '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                        {t(payment.status === 'succeeded' ? 'billing:payments.statusSucceeded' : payment.status === 'failed' ? 'billing:payments.statusFailed' : payment.status === 'refunded' ? 'billing:payments.statusRefunded' : 'billing:payments.statusProcessing')}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                        {t(payment.chargeType === 'new' ? 'billing:payments.chargeNew' : payment.chargeType === 'renewal' ? 'billing:payments.chargeRenewal' : 'billing:payments.chargePlanChange')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t('billing:payments.empty')}</p>
          )}
        </CardContent>
        <TablePagination
          totalText={paymentsPage === undefined ? null : ''}
          page={cursorStack.length}
          hasMore={paymentsPage?.hasMore ?? false}
          hasPrevious={cursorStack.length >= 2}
          loading={paymentsLoading}
          onPrevious={previousPage}
          onNext={nextPage}
        />
      </Card>
    </div>
  )
}
