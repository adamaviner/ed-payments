// The sweep (every 10 minutes): checkouts whose outcome never came back are asked about, and
// refunds left sending are checked.
import type { Scheduler } from 'convex/server'
import { getOrderOrNull, paypal } from '../core/paypal.js'
import { intentState, sessionState, stripe } from '../core/stripe.js'
import { stripeDecline } from '../core/declines.js'
import { ProcessorError } from '../core/types.js'
import type { Checkout, Payments, RunActionCtx } from './index.js'
import { recheckRefund } from './refunds.js'
import { settleIntent, sweepIntent } from './saved.js'
import { errorText } from './util.js'

/** A PayPal checkout still pending after this long is looked at by sweep (the buyer may have approved and closed the tab). */
const PAYPAL_LOOK_AFTER_MS = 5 * 60_000
/** A refund still sending after this long is checked with the processor. */
const REFUND_STUCK_MS = 10 * 60_000
/** How often a payment on its way (processing) is read again from the processor, in case its final webhook was lost. */
const PROCESSING_RECHECK_MS = 6 * 60 * 60_000

/**
 * Every 10 minutes (registerCrons). PayPal checkouts pending over 5 minutes: captured if the buyer
 * approved (they may have closed the tab: fix a), abandoned once expired. Expired Stripe sessions
 * and on-session payments: settled if paid, else ended at Stripe and abandoned. Off-session charges
 * whose outcome never came back: asked again. Payments on their way (processing): read again every six hours, so one
 * whose final webhook was lost still ends paid or failed. Refunds left sending over 10 minutes: asked about (or sent again,
 * safely, under the same key).
 */
export async function sweep(p: Payments, ctx: RunActionCtx & { scheduler: Scheduler }): Promise<{ checked: number; settled: number; abandoned: number; refunds: number; errors: number }> {
  const now = Date.now()
  const out = { checked: 0, settled: 0, abandoned: 0, refunds: 0, errors: 0 }
  const waiting = [...(await ctx.runQuery(p.component.checkouts.due, { limit: 200 })), ...(await ctx.runQuery(p.component.checkouts.offSessionDue, { before: now, limit: 100 }))]
  for (const c of waiting) {
    if (c.app !== p.app) continue
    const expired = c.expiresAt <= now
    const look = c.kind === 'offSession' ? true : expired || (c.processor === 'paypal' && c.status === 'pending' && c.createdAt <= now - PAYPAL_LOOK_AFTER_MS)
    if (!look) continue
    try {
      const before = c.status
      // A PayPal retry or on-page payment is a PayPal order like a hosted one; off-session charges and Stripe's PaymentIntents go through sweepIntent.
      const asOrder = c.kind === 'hosted' || (c.kind !== 'offSession' && c.processor === 'paypal')
      const acted = asOrder ? (await sweepOne(p, ctx, c, expired), true) : await sweepIntent(p, ctx, c, expired, now)
      if (!acted) continue
      out.checked++
      const after = (await ctx.runQuery(p.component.checkouts.get, { id: c.id }))?.status
      if (after && after !== before) {
        if (after === 'abandoned') out.abandoned++
        else out.settled++
      }
    } catch (err) {
      out.checked++
      // Past its time and gone at the processor (an account change, a deleted test object): nothing can pay it, so it
      // is closed rather than read again, and failing, at the front of every sweep.
      if (expired && err instanceof ProcessorError && err.status === 404) {
        await ctx.runMutation(p.component.checkouts.abandon, { id: c.id, now: Date.now() })
        out.abandoned++
        continue
      }
      out.errors++
      console.error(`payments: sweep of checkout ${c.id} failed: ${errorText(err)}`)
    }
  }
  for (const c of await ctx.runQuery(p.component.checkouts.processingDue, { app: p.app, before: now - PROCESSING_RECHECK_MS, limit: 50 })) {
    try {
      await ctx.runMutation(p.component.checkouts.noteChecked, { id: c.id, now })
      out.checked++
      await recheckProcessing(p, ctx, c)
      const after = (await ctx.runQuery(p.component.checkouts.get, { id: c.id }))?.status
      if (after && after !== 'processing') out.settled++
    } catch (err) {
      out.errors++
      console.error(`payments: reading processing checkout ${c.id} again failed: ${errorText(err)}`)
    }
  }
  for (const r of await ctx.runQuery(p.component.refunds.stuck, { before: now - REFUND_STUCK_MS, limit: 50 })) {
    try {
      await recheckRefund(p, ctx, r)
      out.refunds++
    } catch (err) {
      out.errors++
      console.error(`payments: checking refund ${r.id} failed: ${errorText(err)}`)
    }
  }
  return out
}

async function sweepOne(p: Payments, ctx: RunActionCtx, c: Checkout, expired: boolean) {
  const abandon = () => ctx.runMutation(p.component.checkouts.abandon, { id: c.id, now: Date.now() })
  if (!c.processorCheckoutId) return expired ? await abandon() : null
  if (c.processor === 'paypal') {
    const id = c.processorCheckoutId
    const order = await p.withPaypal(ctx, (call) => getOrderOrNull(call, id))
    if (order?.status === 'APPROVED') {
      let outcome: 'declined' | 'reordered' | 'failed' | undefined
      try {
        outcome = await p.capturePaypal(ctx, c.id, id, 'background')
      } catch (err) {
        // Before its time, the next sweep tries again; past it, look once more and give up rather than retry for ever.
        if (!expired) throw err
        console.warn(`payments: capturing expired PayPal order ${id} failed: ${errorText(err)}`)
        outcome = 'failed'
      }
      if (!expired || !outcome) return null
      // Declined (the buyer left without choosing another way to pay) or not capturable, and past its time.
      const now = await p.withPaypal(ctx, (call) => paypal.getOrder(call, id))
      return now.status === 'COMPLETED' ? await p.settlePaypalOrder(ctx, c.id, now) : await abandon()
    }
    if (order?.status === 'COMPLETED') return await p.settlePaypalOrder(ctx, c.id, order)
    return expired || order?.status === 'VOIDED' ? await abandon() : null
  }
  const keys = p.stripeKeys()
  const s = await stripe.retrieveSession(keys, c.processorCheckoutId, { fetch: p.fetch })
  const state = sessionState(s)
  if (state === 'paid' || state === 'processing') return await p.settleStripeSession(ctx, c.id, s)
  if (state === 'open') {
    try {
      await stripe.expireSession(keys, s.id, { fetch: p.fetch })
    } catch (err) {
      // Paid in the moment between the two calls: the next sweep (or the webhook) settles it.
      if (err instanceof ProcessorError && err.status === 400) return null
      throw err
    }
  }
  return await abandon()
}

/** A payment on its way, read again from its processor and settled through the same status-guarded paths as its webhooks. */
async function recheckProcessing(p: Payments, ctx: RunActionCtx & { scheduler: Scheduler }, c: Checkout) {
  const id = c.processorCheckoutId
  if (!id) return
  if (c.processor === 'paypal') {
    const order = await p.withPaypal(ctx, (call) => getOrderOrNull(call, id))
    if (order) await p.settlePaypalOrder(ctx, c.id, order)
    return
  }
  const keys = p.stripeKeys()
  if (c.kind === 'hosted') {
    await p.settleStripeSession(ctx, c.id, await stripe.retrieveSession(keys, id, { fetch: p.fetch }))
    return
  }
  const pi = await stripe.paymentIntent(keys, id, { fetch: p.fetch })
  if (await settleIntent(p, ctx, c, pi)) return
  const state = intentState(pi)
  if (state === 'open' || state === 'canceled') {
    const reason = pi.last_payment_error?.message ?? 'The bank payment failed.'
    await ctx.runMutation(p.component.checkouts.settleFailed, { id: c.id, reason, declined: true, processorCheckoutId: pi.id, ...stripeDecline(pi.last_payment_error), now: Date.now() })
  }
}
