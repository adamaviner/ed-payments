// The return page's verifying state in default words: a bank payment that waits for its payer to confirm two small
// deposits on Stripe's page. Apps word the other states themselves; this one carries a link and dates, so it comes ready.
import type { ReactNode } from 'react'
import { cn } from './ui.js'
import type { Verification } from './useCheckoutReturn.js'

/** The default words; pass any of them in `words` to say it the app's way. */
export const VERIFYING_WORDS = {
  heading: 'Waiting for bank check',
  body: 'Confirm the two small deposits in your bank account to finish paying. Nothing is taken until you do, and Stripe emails you the link too.',
  link: 'Confirm the deposits',
  /** arrives and deadline as dates already written out (e.g. "Friday, December 4"). */
  dates: (arrives: string, deadline: string) => `The deposits arrive by ${arrives}. Confirm them by ${deadline}, or the payment is cancelled.`,
}

export type VerifyingWords = typeof VERIFYING_WORDS

function day(ms: number) {
  return new Date(ms).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
}

/**
 * What useCheckoutReturn's verifying state shows: a heading, what to do, Stripe's link and the dates. verification null
 * (Stripe gave none): the words without link or dates; Stripe's email still has the link.
 */
export function CheckoutVerifying({ verification, words, className }: { verification: Verification | null; words?: Partial<VerifyingWords>; className?: string }): ReactNode {
  const w = { ...VERIFYING_WORDS, ...words }
  return (
    <div className={cn('space-y-2', className)}>
      <h2 className="text-lg font-semibold">{w.heading}</h2>
      <p className="text-sm">{w.body}</p>
      {verification && (
        <>
          <p className="text-sm text-muted-foreground">{w.dates(day(verification.arrivesAt), day(verification.deadline))}</p>
          <a className="text-sm font-medium underline underline-offset-4" href={verification.url} target="_blank" rel="noreferrer">
            {w.link}
          </a>
        </>
      )}
    </div>
  )
}
