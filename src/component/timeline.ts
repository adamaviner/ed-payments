// Each checkout's timeline: what Stripe and PayPal said about it, one row per webhook event, the facts only
// (core/timeline.ts reduces the event). Recorded by events.finish once the event was acted on; read a thing's at a time.
import { v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel.js'
import { query, type MutationCtx } from './_generated/server.js'
import { checkoutStatus, method, processor, ref, timelineFacts } from './schema.js'

/** More checkouts than one thing ever has (presses, retries), and more events than one checkout ever gets. */
const CHECKOUTS = 50
export const ENTRIES = 100

export const timelineLookup = v.object({ checkoutId: v.optional(v.string()), processorCheckoutId: v.optional(v.string()), paymentRef: v.optional(v.string()) })

export const timelineNote = v.object({ app: v.string(), type: v.string(), lookup: timelineLookup, facts: v.object(timelineFacts) })

type Note = typeof timelineNote.type
type Processor = Doc<'checkouts'>['processor']

async function checkoutFor(ctx: MutationCtx, app: string, processor: Processor, lookup: Note['lookup']): Promise<Doc<'checkouts'> | null> {
  const ours = (c: Doc<'checkouts'> | null) => (c && c.app === app && c.processor === processor ? c : null)
  const tagged = lookup.checkoutId ? ctx.db.normalizeId('checkouts', lookup.checkoutId) : null
  const byTag = ours(tagged ? await ctx.db.get(tagged) : null)
  if (byTag) return byTag
  const pcid = lookup.processorCheckoutId
  if (pcid) {
    const c = await ctx.db
      .query('checkouts')
      .withIndex('by_processorCheckoutId', (q) => q.eq('processorCheckoutId', pcid))
      .first()
    if (ours(c)) return c
    const former = await ctx.db
      .query('formerOrders')
      .withIndex('by_orderId', (q) => q.eq('orderId', pcid))
      .first()
    const moved = ours(former ? await ctx.db.get(former.checkoutId) : null)
    if (moved) return moved
  }
  const pref = lookup.paymentRef
  if (!pref) return null
  return ours(
    await ctx.db
      .query('checkouts')
      .withIndex('by_paymentRef', (q) => q.eq('paymentRef', pref))
      .first(),
  )
}

/** Adds an event to its checkout's timeline, once per event; one about no checkout of this app is left out. */
export async function recordTimeline(ctx: MutationCtx, processor: Processor, eventId: string, note: Note) {
  const seen = await ctx.db
    .query('timeline')
    .withIndex('by_processor_eventId', (q) => q.eq('processor', processor).eq('eventId', eventId))
    .first()
  if (seen) return
  const c = await checkoutFor(ctx, note.app, processor, note.lookup)
  if (!c) return
  const facts = { ...note.facts }
  // Stripe's events carry no fee; the checkout has the fee its balance transaction said, read when this payment settled it.
  const samePayment = (note.lookup.paymentRef ?? c.paymentRef) === c.paymentRef
  if (facts.kind === 'paid' && facts.feeCents === undefined && c.processorFeeCents !== undefined && samePayment) facts.feeCents = c.processorFeeCents
  await ctx.db.insert('timeline', { checkoutId: c._id, processor, eventId, type: note.type, ...facts })
}

/** Deletes a checkout's timeline before the checkout goes; false when there was more than one batch of it. */
export async function deleteTimeline(ctx: MutationCtx, checkoutId: Id<'checkouts'>): Promise<boolean> {
  const rows = await ctx.db
    .query('timeline')
    .withIndex('by_checkout_at', (q) => q.eq('checkoutId', checkoutId))
    .take(ENTRIES)
  for (const r of rows) await ctx.db.delete(r._id)
  return rows.length < ENTRIES
}

const entry = v.object({ eventId: v.string(), type: v.string(), ...timelineFacts })

export const checkoutTimeline = v.object({
  checkoutId: v.string(),
  processor,
  method,
  status: checkoutStatus,
  amountCents: v.number(),
  createdAt: v.number(),
  processorCheckoutId: v.union(v.string(), v.null()),
  paymentRef: v.union(v.string(), v.null()),
  entries: v.array(entry),
})

/** One thing's checkouts of an app, newest first, each with its timeline oldest first. */
export const forRef = query({
  args: { app: v.string(), ref },
  returns: v.array(checkoutTimeline),
  handler: async (ctx, { app, ref }) => {
    const checkouts = await ctx.db
      .query('checkouts')
      .withIndex('by_app_ref_purpose_status', (q) => q.eq('app', app).eq('ref.type', ref.type).eq('ref.id', ref.id))
      .take(CHECKOUTS)
    checkouts.sort((a, b) => b.createdAt - a.createdAt)
    return await Promise.all(
      checkouts.map(async (c) => {
        const rows = await ctx.db
          .query('timeline')
          .withIndex('by_checkout_at', (q) => q.eq('checkoutId', c._id))
          .take(ENTRIES)
        return {
          checkoutId: c._id,
          processor: c.processor,
          method: c.method,
          status: c.status,
          amountCents: c.amountCents,
          createdAt: c.createdAt,
          processorCheckoutId: c.processorCheckoutId ?? null,
          paymentRef: c.paymentRef ?? null,
          entries: rows.map((r) => ({
            eventId: r.eventId,
            type: r.type,
            kind: r.kind,
            at: r.at,
            amountCents: r.amountCents,
            feeCents: r.feeCents,
            declineCode: r.declineCode,
            declineReason: r.declineReason,
            pendingReason: r.pendingReason,
            refundId: r.refundId,
            dispute: r.dispute,
          })),
        }
      }),
    )
  },
})
