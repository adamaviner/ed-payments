// The page the buyer comes back to, and the buyer closing a checkout they won't pay. Split from hosted.ts.
import { ConvexError } from 'convex/values'
import { getOrderOrNull, paypal } from '../core/paypal.js'
import { sessionState, stripe } from '../core/stripe.js'
import { ProcessorError, type Processor, type Ref } from '../core/types.js'
import type { CheckoutStatus, Payments, RunActionCtx } from './index.js'
import { completeIntentReturn, settleIntent } from './saved.js'
import { orderPaid, capturePaypal, settlePaypalOrder, settleStripeSession } from './hostedSettle.js'

const FINAL: ReadonlySet<CheckoutStatus> = new Set(['paid', 'refund_needed', 'failed', 'abandoned'])

/**
 * For the page the buyer comes back to (`token`: Stripe's session_id or payment_intent, or PayPal's
 * token). Returns the outcome at once if the checkout is already settled; otherwise asks the
 * processor and settles (capturing an approved PayPal order), so the page doesn't wait for a
 * webhook. Null: not ours. publicApi().completeReturn wraps this with a rate limit (`limit`, taken once the token is
 * found to be a checkout's, so a made-up token costs no one's budget). PayPal's
 * buttons call it when the buyer approves; `declined` then means PayPal refused what the buyer
 * chose and the buttons should let them choose again (the checkout is still pending). `reordered`
 * (on-page only): PayPal won't take that order again, so the checkout has a new one; start again with
 * replaces to get it.
 */
export async function completeReturn(
  p: Payments,
  ctx: RunActionCtx,
  { processor, token }: { processor: Processor; token: string },
  o: { limit?: (checkoutId: string) => Promise<void> } = {},
): Promise<{ checkoutId: string; ref: Ref; purpose: string; status: CheckoutStatus; declined?: true; reordered?: true } | null> {
  if (!token || token.length > 255) return null
  const found = await ctx.runQuery(p.component.checkouts.byProcessorId, { processorCheckoutId: token })
  if (!found && processor === 'paypal') return await reorderedReturn(p, ctx, token, o.limit)
  if (!found || found.processor !== processor || found.app !== p.app) return null
  await o.limit?.(found.id)
  let outcome: 'declined' | 'reordered' | undefined
  if (!FINAL.has(found.status) || found.status === 'abandoned') {
    if (found.kind !== 'hosted' && found.processor === 'stripe') await completeIntentReturn(p, ctx, found)
    else if (processor === 'paypal') {
      const order = await p.withPaypal(ctx, (call) => paypal.getOrder(call, token))
      if (order.status === 'APPROVED') outcome = await capturePaypal(p, ctx, found.id, token, 'buyer')
      else if (order.status === 'COMPLETED') await settlePaypalOrder(p, ctx, found.id, order)
    } else {
      await settleStripeSession(p, ctx, found.id, await stripe.retrieveSession(p.stripeKeys(), token, { fetch: p.fetch }))
    }
  }
  const now = await ctx.runQuery(p.component.checkouts.get, { id: found.id })
  return {
    checkoutId: found.id,
    ref: found.ref,
    purpose: found.purpose,
    status: now?.status ?? found.status,
    ...(outcome === 'declined' ? { declined: true as const } : outcome === 'reordered' ? { declined: true as const, reordered: true as const } : {}),
  }
}

/**
 * A PayPal order no checkout has any more: when it is one an open on-page checkout of this app moved
 * on from (re-ordered by the webhook or the sweep before the buyer came back), the buyer hears
 * declined + reordered, so the next press gets the new order. Found from the orders checkouts moved on
 * from (formerOrders), never by asking PayPal about a token anyone could make up.
 */
async function reorderedReturn(p: Payments, ctx: RunActionCtx, token: string, limit?: (checkoutId: string) => Promise<void>) {
  const c = await ctx.runQuery(p.component.checkouts.byFormerOrder, { orderId: token })
  if (!c || c.app !== p.app || c.kind !== 'onPage' || c.processor !== 'paypal' || c.processorCheckoutId === token || (c.status !== 'pending' && c.status !== 'created')) return null
  await limit?.(c.id)
  return { checkoutId: c.id, ref: c.ref, purpose: c.purpose, status: c.status, declined: true as const, reordered: true as const }
}

/**
 * Closes a checkout the buyer started and won't pay, e.g. they pressed Edit on the app's page: the
 * Stripe session is expired at Stripe, a PayPal order is left to lapse (none of its money moves
 * until the library captures, which it won't for an abandoned checkout), and the checkout is
 * abandoned now instead of when it expires. The start it counted against the buyer's own rate limit
 * is given back (pass the `limitKey` start was given, if any). If it was paid meanwhile, it is
 * settled as paid instead. Returns how it stands; null: not this app's checkout.
 *
 * Only for a checkout id the buyer was given by start (the id is the buyer's secret; anyone holding
 * it can close the unpaid checkout, nothing more). publicApi().cancelCheckout wraps p.
 */
export async function cancel(p: Payments, ctx: RunActionCtx, checkoutId: string, o: { limitKey?: string; replaced?: boolean } = {}): Promise<{ status: CheckoutStatus } | null> {
  const c = await ctx.runQuery(p.component.checkouts.get, { id: checkoutId })
  if (!c || c.app !== p.app || (c.kind !== 'hosted' && c.kind !== 'onPage')) return null
  if (c.status !== 'created' && c.status !== 'pending') return { status: c.status }
  if (c.kind === 'onPage' && c.processor === 'stripe' && c.processorCheckoutId) {
    const keys = p.stripeKeys()
    try {
      await stripe.cancelPaymentIntent(keys, c.processorCheckoutId, { fetch: p.fetch })
    } catch (err) {
      // Not cancelable any more: paid (or on its way) in the meantime, or already canceled.
      if (!(err instanceof ProcessorError && err.status === 400)) throw err
      if (await settleIntent(p, ctx, c, await stripe.paymentIntent(keys, c.processorCheckoutId, { fetch: p.fetch })))
        return { status: (await ctx.runQuery(p.component.checkouts.get, { id: c.id }))?.status ?? c.status }
    }
  } else if (c.processor === 'stripe' && c.processorCheckoutId) {
    const keys = p.stripeKeys()
    try {
      await stripe.expireSession(keys, c.processorCheckoutId, { fetch: p.fetch })
    } catch (err) {
      // Not open any more: paid (or on its way) in the meantime, or already expired.
      if (!(err instanceof ProcessorError && err.status === 400)) throw err
      const s = await stripe.retrieveSession(keys, c.processorCheckoutId, { fetch: p.fetch })
      const state = sessionState(s)
      if (state === 'paid' || state === 'processing') {
        await settleStripeSession(p, ctx, c.id, s)
        return { status: (await ctx.runQuery(p.component.checkouts.get, { id: c.id }))?.status ?? c.status }
      }
    }
  }
  const limits = await p.limits(ctx, 'start', c.payer.email, 1, o.limitKey)
  const own = limits?.find((l) => !l.key.endsWith(':all'))
  const close = (checked: boolean) =>
    ctx.runMutation(p.component.checkouts.cancel, {
      id: c.id,
      giveBack: own && { key: own.key, windowMs: own.windowMs },
      checked: checked || undefined,
      replaced: o.replaced || undefined,
      now: Date.now(),
    })
  let r = await close(false)
  if (r.outcome === 'check_processor' && c.processorCheckoutId) {
    // A capture claimed it and never finished: PayPal says whether the money was taken.
    const orderId = c.processorCheckoutId
    const order = await p.withPaypal(ctx, (call) => getOrderOrNull(call, orderId))
    if (order && orderPaid(order)) {
      await settlePaypalOrder(p, ctx, c.id, order)
      return { status: (await ctx.runQuery(p.component.checkouts.get, { id: c.id }))?.status ?? c.status }
    }
    r = await close(true)
  }
  if (r.outcome === 'being_paid') throw new ConvexError('This payment is being paid right now, so it can’t be cancelled. Check again in a moment.')
  if (r.outcome === 'check_processor') r = await close(true)
  return { status: r.outcome === 'already_handled' ? r.status : 'abandoned' }
}
