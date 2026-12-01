import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'

/**
 * Cursor-based pagination bar for admin tables (user list, audit log).
 *
 * Renders BELOW the table card — never inside it. Hidden entirely when the
 * list fits on a single page (no next page and no previous page), so a
 * short list shows no pagination at all.
 */
export function TablePagination({
  totalText,
  page,
  hasMore,
  hasPrevious,
  loading,
  onPrevious,
  onNext,
}: {
  /** Pre-formatted total text, e.g. "共 3 个用户"; null while the list is loading. */
  totalText: string | null
  /** 1-based current page. */
  page: number
  hasMore: boolean
  hasPrevious: boolean
  loading: boolean
  onPrevious: () => void
  onNext: () => void
}) {
  const { t } = useTranslation('admin')
  // Single page (or still loading) — nothing to paginate.
  if (totalText === null || (!hasMore && !hasPrevious)) {
    return null
  }
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs leading-relaxed text-muted-foreground">
      <span>{totalText}</span>
      <div className="flex items-center">
        <Button type="button" disabled={!hasPrevious || loading} onClick={onPrevious} aria-label={t('audit.previousPage')} variant="outline" size="icon" className="size-8 rounded-r-none">
          <ChevronLeft size={16} aria-hidden="true" />
        </Button>
        <span className="flex h-8 items-center border-y bg-background px-3 text-xs font-medium text-foreground">{t('pagination.page', { count: page })}</span>
        <Button type="button" disabled={!hasMore || loading} onClick={onNext} aria-label={t('audit.nextPage')} variant="outline" size="icon" className="size-8 rounded-l-none">
          <ChevronRight size={16} aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
