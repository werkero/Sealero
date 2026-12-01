import { useTranslation } from 'react-i18next'
import { cn } from 'cn'
import { Badge } from '../../components/ui/badge'

/**
 * Permission keys rendered as small chips. Shows the first `max` keys and a
 * "+N" chip for the rest, so a role with many permissions stays compact.
 * Super-admin roles pass `all` instead and render a single "all permissions"
 * badge.
 */
export function PermissionChips({ keys, all = false, max = 3, className }: { keys: readonly string[]; all?: boolean; max?: number; className?: string }) {
  const { t } = useTranslation('admin')
  if (all) {
    return <Badge>{t('roles.allPermissions')}</Badge>
  }
  if (keys.length === 0) {
    return <span className="text-xs text-muted-foreground">{t('roles.noPermissions')}</span>
  }
  const shown = keys.slice(0, max)
  const rest = keys.length - shown.length
  return (
    <span className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {shown.map((key) => (
        <Badge key={key} variant="outline" className="font-mono font-normal">{key}</Badge>
      ))}
      {rest > 0 ? <Badge variant="secondary">+{rest}</Badge> : null}
    </span>
  )
}
