import type { ReactNode } from 'react'

/**
 * Generic label/value grid for admin detail pages. Two columns on desktop,
 * one column on narrow screens. The label is the field name, the value is
 * any rendered content (text, a badge, a link).
 */
export function InfoGrid({ fields }: { fields: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-4 max-[760px]:grid-cols-1">
      {fields.map(({ label, value }, index) => (
        <div key={`${label}-${index}`}>
          <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
          <dd className="mt-1 break-all text-sm text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
