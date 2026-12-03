import { motion, useReducedMotion } from 'motion/react'
import { useTranslation } from 'react-i18next'

/**
 * Blue seal bobbing in the center of the whole page while an entry loads,
 * with the loading text below it. A fixed overlay over the entire viewport
 * (vault sidebar included), so the loading screen shows nothing but the
 * icon and the text. The dark-mode brightening matches Brand.
 */
export function DetailLoading() {
  const { t } = useTranslation('vault')
  const reduceMotion = useReducedMotion()
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-background text-[13px] text-[#7c8796]" role="status" aria-live="polite">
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
      <span>{t('loadingEntry')}</span>
    </div>
  )
}
