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

/** Generic skeleton for a whole lazy-loaded section (Suspense fallback). */
export function SectionSkeleton() {
  return (
    <div className="space-y-4" role="status">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-64 w-full" />
    </div>
  )
}
