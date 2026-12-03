import { useMemo } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { AdminOverviewTrendDay, AdminSecurityTrendDay } from './contract'

/** New-users bars use the theme primary (brand blue, theme-aware). */
const NEW_USERS_COLOR = 'var(--primary)'
/** Active-users line green (the old hand-rolled chart used #15966a). */
const ACTIVE_USERS_COLOR = 'oklch(0.6 0.14 162)'
/** Muted gray for the regular-user donut slice. */
const REGULAR_USER_COLOR = 'var(--muted-foreground)'
/** Failed-logins bars use the theme destructive (red, theme-aware). */
const FAILED_LOGINS_COLOR = 'var(--destructive)'
/** Reuse-alerts line amber. */
const REUSE_ALERTS_COLOR = 'oklch(0.7 0.15 70)'

type TooltipEntry = {
  readonly name?: string
  readonly value?: number | string
  readonly color?: string
  readonly dataKey?: string | number
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  readonly active?: boolean
  readonly payload?: readonly TooltipEntry[]
  readonly label?: string | number
}) {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-foreground">{label}</p>
      {payload.map((entry) => (
        <p key={String(entry.dataKey)} className="flex items-center gap-1.5 text-muted-foreground">
          <span className="inline-block size-2 shrink-0 rounded-full" style={{ background: entry.color }} aria-hidden="true" />
          {entry.name}: <span className="font-medium tabular-nums text-foreground">{entry.value}</span>
        </p>
      ))}
    </div>
  )
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 } as const

/**
 * Main trend chart: bars are new users per day, the line is active users.
 * Replaces the hand-rolled SVG chart. Axis/grid colors read theme tokens
 * so the chart works in light and dark mode.
 */
export function OverviewTrendChart({
  days,
  newUsersLabel,
  activeUsersLabel,
}: {
  readonly days: readonly AdminOverviewTrendDay[]
  readonly newUsersLabel: string
  readonly activeUsersLabel: string
}) {
  return (
    <div className="h-[300px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={[...days]} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => value.slice(5)}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
          />
          <YAxis allowDecimals={false} width={32} tick={axisTick} tickLine={false} axisLine={false} />
          <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--muted)', fillOpacity: 0.4 }} />
          <Bar dataKey="new_users" name={newUsersLabel} fill={NEW_USERS_COLOR} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Line
            type="monotone"
            dataKey="active_users"
            name={activeUsersLabel}
            stroke={ACTIVE_USERS_COLOR}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Percent change of current vs previous; null when the previous value is 0. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null
  return ((current - previous) / previous) * 100
}

/**
 * Security trend chart: two overlapping areas — failed logins per day
 * (red) and refresh-token reuse alerts (amber). The reuse area is drawn
 * on top with a stronger fill: it is the rarer, more critical signal.
 */
export function SecurityTrendChart({
  days,
  failedLoginsLabel,
  reuseAlertsLabel,
}: {
  readonly days: readonly AdminSecurityTrendDay[]
  readonly failedLoginsLabel: string
  readonly reuseAlertsLabel: string
}) {
  return (
    <div className="h-[300px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={[...days]} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
          <XAxis
            dataKey="date"
            tickFormatter={(value: string) => value.slice(5)}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
          />
          <YAxis allowDecimals={false} width={32} tick={axisTick} tickLine={false} axisLine={false} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--border)' }} />
          <Area type="monotone" dataKey="failed_logins" name={failedLoginsLabel} stroke={FAILED_LOGINS_COLOR} strokeWidth={2} fill={FAILED_LOGINS_COLOR} fillOpacity={0.12} dot={false} activeDot={{ r: 4 }} />
          <Area type="monotone" dataKey="reuse_alerts" name={reuseAlertsLabel} stroke={REUSE_ALERTS_COLOR} strokeWidth={2} fill={REUSE_ALERTS_COLOR} fillOpacity={0.3} dot={false} activeDot={{ r: 4 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

/**
 * Cumulative total-users series for the total-users sparkline: the total on
 * each day is today's total minus the new users registered after that day.
 */
export function cumulativeTotals(days: readonly AdminOverviewTrendDay[], totalUsers: number): readonly number[] {
  let after = 0
  const totals: number[] = []
  for (let i = days.length - 1; i >= 0; i -= 1) {
    totals[i] = totalUsers - after
    after += days[i].new_users
  }
  return totals
}

/** Small area sparkline for a metric card. */
export function MetricSparkline({ values, color }: { readonly values: readonly number[]; readonly color: string }) {
  const data = useMemo(() => values.map((value, index) => ({ index, value })), [values])
  if (data.length < 2) return null
  return (
    <div className="h-24 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <Area type="monotone" dataKey="value" stroke={color} strokeWidth={1.5} fill={color} fillOpacity={0.12} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Small bar sparkline for a metric card (e.g. cumulative total users). */
export function MetricBarSparkline({ values, color }: { readonly values: readonly number[]; readonly color: string }) {
  const data = useMemo(() => values.map((value, index) => ({ index, value })), [values])
  if (data.length < 2) return null
  return (
    <div className="h-24 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
          <Bar dataKey="value" fill={color} radius={[2, 2, 0, 0]} maxBarSize={12} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export interface RoleSlice {
  readonly key: 'superAdmin' | 'admin' | 'user'
  readonly label: string
  readonly value: number
}

/**
 * Role-distribution donut. The total sits in the centre; the legend below
 * lists each role with its count. Slices: super admin = primary, admin =
 * green, regular user = muted gray.
 */
export function RoleDonut({ slices }: { readonly slices: readonly RoleSlice[] }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0)
  const colors: Record<RoleSlice['key'], string> = {
    superAdmin: NEW_USERS_COLOR,
    admin: ACTIVE_USERS_COLOR,
    user: REGULAR_USER_COLOR,
  }
  return (
    <div>
      <div className="relative mx-auto h-[200px] w-full max-w-[260px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip content={<ChartTooltip />} />
            <Pie
              data={[...slices]}
              dataKey="value"
              nameKey="label"
              innerRadius={62}
              outerRadius={88}
              paddingAngle={2}
              strokeWidth={0}
            >
              {slices.map((slice) => (
                <Cell key={slice.key} fill={colors[slice.key]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums text-foreground">{total}</span>
        </div>
      </div>
      <ul className="mt-2 space-y-1.5">
        {slices.map((slice) => (
          <li key={slice.key} className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: colors[slice.key] }} aria-hidden="true" />
            <span className="flex-1">{slice.label}</span>
            <span className="font-medium tabular-nums text-foreground">{slice.value}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
