import { useTranslation } from 'react-i18next'
import { cn } from 'cn'
import { Badge } from '../../components/ui/badge'
import type { AdminUserListItem } from './contract'

type UserBadgeSource = Pick<AdminUserListItem, 'is_admin' | 'is_super_admin' | 'disabled_at' | 'email_verified_at'>

/**
 * Role + status badges for a user. Only non-default states get a badge, so a
 * plain verified user shows nothing and problem states stand out.
 * Shared by the user list and the user detail header.
 */
export function UserBadges({ user, className }: { user: UserBadgeSource; className?: string }) {
  const { t } = useTranslation('admin')
  return (
    <span className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {user.is_super_admin ? <Badge>{t('users.roleSuperAdmin')}</Badge> : user.is_admin ? <Badge variant="secondary">{t('users.roles.admin')}</Badge> : null}
      {user.disabled_at !== null ? <Badge variant="destructive">{t('users.status.disabled')}</Badge> : null}
      {user.email_verified_at === null ? <Badge variant="outline">{t('users.verified.unverified')}</Badge> : null}
    </span>
  )
}
