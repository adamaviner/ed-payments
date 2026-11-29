import { ConvexError } from 'convex/values'
import { dollars } from '../core/money.js'
import type { Payer, Processor } from '../core/types.js'

/** What a PayPal checkout's lastError says once PayPal declined what the buyer chose (paypalDeclinedAt marks it; capturePaypal). */
export const PAYPAL_DECLINED = 'PayPal declined the card or account the buyer chose; waiting for them to choose another.'

/** The idempotency key of a refund's send: the same for every repeat of one attempt (component refunds.begin makes the same). */
export const refundKey = (refundId: string, attempts: number) => (attempts ? `refund-${refundId}-${attempts}` : `refund-${refundId}`)

/** A payer as recorded: the email and name trimmed, an empty name left out. */
export const cleanPayer = (p: Payer): Payer => ({ email: p.email.trim(), ...(p.name?.trim() ? { name: p.name.trim() } : {}) })

/** `url` with one more query parameter. Not encoded: Stripe's {CHECKOUT_SESSION_ID} must reach Stripe as it is, and PayPal's ids are letters and digits. */
export const withParam = (url: string, name: string, value: string) => `${url}${url.includes('?') ? '&' : '?'}${name}=${value}`

/** Whether two stored values (a checkout's context, say) are the same, field by field; a field set to undefined counts as missing, as Convex stores it. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] !== undefined)
  const xk = keys(x)
  return xk.length === keys(y).length && xk.every((k) => Object.hasOwn(y, k) && sameValue(x[k], y[k]))
}

/** What the payer's page showed at the press: OnPagePayment's start args (the processor whose fields it showed, and the total). */
export interface Shown {
  processor: Processor
  totalCents: number
}

/**
 * Refuses, with code 'quote_changed', a start whose processor or amount isn't what the payer's page showed (`shown`), so
 * no one is charged a total they weren't shown. Called before anything is counted or asked of a processor.
 */
export function refuseChangedQuote(a: { amountCents: number; processor: Processor; shown?: Shown }) {
  const s = a.shown
  if (!s) return
  const name = (x: Processor) => (x === 'stripe' ? 'Stripe' : 'PayPal')
  const changed =
    s.processor !== a.processor
      ? `this payment now goes to ${name(a.processor)}, not ${name(s.processor)}`
      : s.totalCents !== a.amountCents
        ? `the total is now ${dollars(a.amountCents)}, not the ${dollars(s.totalCents)} shown`
        : null
  if (changed) throw new ConvexError({ code: 'quote_changed', message: `The price changed: ${changed}. Reload the page to see it, then pay again.` })
}

/** A thrown error as a sentence. */
export const errorText = (err: unknown) => (err instanceof ConvexError ? dataText(err.data) : err instanceof Error ? err.message : String(err))

/** A ConvexError's data as a sentence: its message when it carries a code beside it (refuseChangedQuote's). */
const dataText = (data: unknown) => (typeof data === 'object' && data !== null && 'message' in data && typeof data.message === 'string' ? data.message : String(data))

export type RefundState = 'done' | 'pending' | 'failed'

/** Stripe's refund status in the ledger's words. */
export const stripeRefundState = (status: string | null): RefundState => (status === 'succeeded' ? 'done' : status === 'failed' || status === 'canceled' ? 'failed' : 'pending')

/** PayPal's refund status in the ledger's words. */
export const paypalRefundState = (status: string): RefundState => (status === 'COMPLETED' ? 'done' : status === 'FAILED' || status === 'CANCELLED' ? 'failed' : 'pending')
