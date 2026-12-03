import { motion, useReducedMotion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { Skeleton } from '../../components/ui/skeleton'
import { TableCell, TableRow } from '../../components/ui/table'

/**
 * Skeleton placeholders for the admin console's first-load states.
 *
 * Prefetching (see `prefetchAdminSection` in queries.ts) warms the cache
 * before a section is opened, but a genuinely cold first open still has to
 * fetch. These placeholders keep the layout's shape instead of flashing a
 * "loading" line, so the wait reads as content arriving rather than an
 * empty page. All colours come from the Skeleton's own `bg-accent` token,
 * so they work in light and dark mode.
 */

/** A few skeleton bars for a card or panel body while it loads. */
export function PanelSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-3" role="status">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={i === 0 ? 'h-4 w-1/3' : 'h-4 w-full'} />
      ))}
    </div>
  )
}

/** Skeleton rows for a table body while the first page loads. */
export function TableSkeletonRows({ rows = 5, columns }: { rows?: number; columns: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <TableRow key={i}>
          <TableCell colSpan={columns} className="px-2 py-3">
            <Skeleton className="h-4 w-full" />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}

/** Big centered splash while a lazy admin section opens: a 250px seal plus
 * the loading text, centered on the whole viewport. It is a fixed overlay
 * over the entire page (sidebar and header included), so the loading screen
 * shows nothing but the icon and the text. Same bobbing-seal pattern as the
 * vault's DetailLoading; the dark-mode brightening matches Brand. */
export function SectionLoading() {
  const { t } = useTranslation('admin')
  const reduceMotion = useReducedMotion()
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-background" role="status" aria-live="polite">
      <motion.img
        src="/sealero-logo.svg"
        alt=""
        aria-hidden="true"
        width="250"
        height="250"
        className="h-auto w-[250px] max-w-[85vw] motion-reduce:animate-none dark:brightness-[1.7] dark:saturate-[1.25]"
        animate={reduceMotion ? undefined : { y: [0, -6, 0] }}
        transition={{ duration: 2, repeat: Infinity, ease: 'easeInOut' }}
      />
      <span className="text-sm text-muted-foreground">{t('loadingPage')}</span>
    </div>
  )
}
