import { EmailIdenticon } from './identicon'

/**
 * Account avatar: the avatar image when the user set one, otherwise a
 * geometric identicon generated from the email address (same email always
 * yields the same pattern and hue). Decorative: the surrounding UI already
 * names the account.
 */
export function UserAvatar({ avatarUrl, email, className }: {
  displayName?: string | null
  avatarUrl?: string | null
  email: string
  className?: string
}) {
  return (
    <span className={className} aria-hidden="true">
      {avatarUrl ? (
        <img src={avatarUrl} alt="" className="size-full rounded-[inherit] object-cover" />
      ) : (
        <EmailIdenticon email={email} />
      )}
    </span>
  )
}
