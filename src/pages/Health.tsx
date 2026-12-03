import { useMemo, useState } from 'react'
import { CheckCircle2, Clock, Database, HardDrive, Mail, Server, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import {
  AdminApiError,
  type AdminClient,
  type AdminJobRunListQuery,
} from '../client/admin'
import { Alert, AlertDescription } from '../components/ui/alert'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table'
import type {
  AdminHealthComponent,
  AdminHealthComponentName,
  AdminHealthComponentStatus,
  AdminJobRun,
} from '../features/admin/contract'
import { useHealth, useJobRuns, useJobs } from '../features/admin/queries'
import { TablePagination } from '../features/admin/table-pagination'

type AdminTFunction = TFunction<'admin', undefined>

function formatDateTime(value: string | null): string {
  if (value === null) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

/** Maps a failed admin request to display copy; the server code is kept so the cause stays visible. */
function loadErrorText(error: unknown, t: AdminTFunction): string {
  if (error instanceof AdminApiError) {
    if (error.message && error.message !== error.code) return `${t('loadFailed')} ${error.message}`
    return `${t('loadFailed')} (${error.code})`
  }
  if (error instanceof Error && error.name === 'AbortError') return ''
  return t('loadFailed')
}

const componentIcon: Record<AdminHealthComponentName, typeof Server> = {
  api: Server,
  database: Database,
  email: Mail,
  storage: HardDrive,
}

function statusTone(status: AdminHealthComponentStatus): 'secondary' | 'destructive' | 'outline' {
  return status === 'ok' ? 'secondary' : status === 'down' ? 'destructive' : 'outline'
}

/** Icon color by status; same palette as the security-center stat cards. */
function statusIconClass(status: AdminHealthComponentStatus): string {
  return status === 'ok'
    ? 'text-emerald-600 dark:text-emerald-400'
    : status === 'down'
      ? 'text-destructive'
      : 'text-amber-600 dark:text-amber-400'
}

/** Left accent bar color by status. */
function statusBorderClass(status: AdminHealthComponentStatus): string {
  return status === 'ok'
    ? 'border-l-emerald-500 dark:border-l-emerald-400'
    : status === 'down'
      ? 'border-l-destructive'
      : 'border-l-amber-500 dark:border-l-amber-400'
}

export function Health({ adminClient }: { adminClient: AdminClient }) {
  const { t } = useTranslation('admin')

  const [selectedJob, setSelectedJob] = useState<string | null>(null)
  const [runsPage, setRunsPage] = useState(1)
  const [runsCursorStack, setRunsCursorStack] = useState<readonly (string | null)[]>([null])

  const { data: health, isLoading: healthLoading, error: healthQueryError } = useHealth(adminClient)
  const healthError = healthQueryError === null ? '' : loadErrorText(healthQueryError, t)

  const { data: jobsResponse, isLoading: jobsLoading, error: jobsQueryError } = useJobs(adminClient)
  const jobs = jobsResponse?.jobs ?? []
  const jobsError = jobsQueryError === null ? '' : loadErrorText(jobsQueryError, t)

  // The runs query is memoised so the query key is stable across renders;
  // each job/page combination is cached separately.
  const runsQuery = useMemo<AdminJobRunListQuery>(() => ({
    cursor: runsCursorStack[runsPage - 1] ?? null,
    limit: 100,
  }), [runsCursorStack, runsPage])
  const { data: runs, isLoading: runsLoading, error: runsQueryError } = useJobRuns(adminClient, selectedJob, runsQuery)
  const runsError = runsQueryError === null ? '' : loadErrorText(runsQueryError, t)

  const selectJob = (jobName: string) => {
    setSelectedJob(jobName)
    setRunsPage(1)
    setRunsCursorStack([null])
  }

  const overallIcon = health === undefined
    ? Clock
    : health.status === 'ok' ? CheckCircle2 : health.status === 'down' ? XCircle : Clock
  const OverallIcon = overallIcon

  return (
    <div className="flex flex-col gap-4">
      {healthError !== '' && (
        <Alert variant="destructive"><AlertDescription>{healthError}</AlertDescription></Alert>
      )}
      {healthLoading ? (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      ) : health !== undefined && (
        <Alert variant={health.status === 'ok' ? 'default' : 'destructive'}>
          <OverallIcon className="size-4" />
          <AlertDescription>
            {health.status === 'ok'
              ? t('health.allOk')
              : health.status === 'down'
                ? t('health.someDown')
                : t('health.someDegraded')}
            {' · '}
            {t('health.checkedAt', { time: formatDateTime(health.checked_at) })}
          </AlertDescription>
        </Alert>
      )}

      {health !== undefined && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {health.components.map((component: AdminHealthComponent) => {
            const Icon = componentIcon[component.name]
            return (
              <Card key={component.name} className={`gap-0 border-l-4 p-4 ${statusBorderClass(component.status)}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium leading-snug text-muted-foreground">
                    {t(`health.component.${component.name}`)}
                  </span>
                  <Icon className={`size-5 shrink-0 ${statusIconClass(component.status)}`} />
                </div>
                <div className="mt-4 flex items-center gap-2">
                  <Badge variant={statusTone(component.status)}>
                    {t(`health.status.${component.status}`)}
                  </Badge>
                  {component.latency_ms !== null && (
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {component.latency_ms} ms
                    </span>
                  )}
                </div>
                {component.detail !== null && (
                  <p className="mt-2 text-xs leading-snug text-muted-foreground">{component.detail}</p>
                )}
              </Card>
            )
          })}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t('health.jobsTitle')}</CardTitle>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {jobsError !== '' && (
            <div className="px-6 pb-4">
              <Alert variant="destructive"><AlertDescription>{jobsError}</AlertDescription></Alert>
            </div>
          )}
          {jobsLoading ? (
            <p className="px-6 pb-6 text-sm text-muted-foreground">{t('loading')}</p>
          ) : jobs.length === 0 ? (
            <p className="px-6 pb-6 text-sm text-muted-foreground">{t('health.jobsNoRows')}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-center">{t('health.jobsName')}</TableHead>
                  <TableHead className="text-center">{t('health.jobsSchedule')}</TableHead>
                  <TableHead className="text-center">{t('health.jobsLastRun')}</TableHead>
                  <TableHead className="text-center">{t('health.jobsLastStatus')}</TableHead>
                  <TableHead className="text-center">{t('health.jobsAction')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((job) => (
                  <TableRow key={job.name}>
                    <TableCell className="text-center">
                      <span className="font-medium">{job.name}</span>
                      <span className="block text-xs text-muted-foreground">{job.description}</span>
                    </TableCell>
                    <TableCell className="text-center">{job.schedule}</TableCell>
                    <TableCell className="text-center">{formatDateTime(job.last_run?.started_at ?? null)}</TableCell>
                    <TableCell className="text-center">
                      {job.last_run === null ? '—' : (
                        <Badge variant={job.last_run.status === 'success' ? 'secondary' : 'destructive'}>
                          {t(`health.runStatus.${job.last_run.status}`)}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      <Button
                        variant={selectedJob === job.name ? 'secondary' : 'outline'}
                        size="sm"
                        onClick={() => selectJob(job.name)}
                      >
                        {t('health.jobsViewRuns')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {selectedJob !== null && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>{t('health.runsTitle', { job: selectedJob })}</CardTitle>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              {runsError !== '' && (
                <div className="px-6 pb-4">
                  <Alert variant="destructive"><AlertDescription>{runsError}</AlertDescription></Alert>
                </div>
              )}
              {runsLoading && runs === undefined ? (
                <p className="px-6 pb-6 text-sm text-muted-foreground">{t('loading')}</p>
              ) : runs === undefined || runs.items.length === 0 ? (
                <p className="px-6 pb-6 text-sm text-muted-foreground">{t('health.runsNoRows')}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-center">{t('health.runsStarted')}</TableHead>
                      <TableHead className="text-center">{t('health.runsStatus')}</TableHead>
                      <TableHead className="text-center">{t('health.runsRows')}</TableHead>
                      <TableHead className="text-center">{t('health.runsTriggeredBy')}</TableHead>
                      <TableHead className="text-center">{t('health.runsError')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {runs.items.map((run: AdminJobRun) => (
                      <TableRow key={run.id}>
                        <TableCell className="text-center">{formatDateTime(run.started_at)}</TableCell>
                        <TableCell className="text-center">
                          <Badge variant={run.status === 'success' ? 'secondary' : 'destructive'}>
                            {t(`health.runStatus.${run.status}`)}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-center">{run.rows_affected === null ? '—' : run.rows_affected}</TableCell>
                        <TableCell className="text-center">{t(`health.triggeredBy.${run.triggered_by}`)}</TableCell>
                        <TableCell className="text-center">{run.error ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <TablePagination
            totalText={runs === undefined ? null : t('health.runsTotal', { count: runs.total_count })}
            page={runsPage}
            hasMore={runs?.has_more ?? false}
            hasPrevious={runsPage > 1}
            loading={runsLoading}
            onPrevious={() => setRunsPage((page) => Math.max(1, page - 1))}
            onNext={() => {
              if (runs?.next_cursor === null || runs?.next_cursor === undefined) return
              setRunsCursorStack((stack) => [...stack, runs.next_cursor ?? null])
              setRunsPage((page) => page + 1)
            }}
          />
        </>
      )}
    </div>
  )
}
