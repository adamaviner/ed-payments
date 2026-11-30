// The method a starting schedule's first payment saved, and whether the schedule can still take it.
import { v, type Infer } from 'convex/values'
import type { Doc } from './_generated/dataModel.js'
import { type MutationCtx, type QueryCtx } from './_generated/server.js'
import { networkRef } from './schema.js'
import { chargeTimeOf } from '../core/schedule.js'
import { LIVE } from './scheduleView.js'
import { revivable } from './schedulePeriods.js'

export const paypalSaved = v.object({
  paypalCustomerId: v.string(),
  paymentTokenId: v.string(),
  kind: v.union(v.literal('card'), v.literal('paypal')),
  label: v.string(),
  usagePattern: v.optional(v.string()),
  networkRef: v.optional(networkRef),
})
export type PaypalSaved = Infer<typeof paypalSaved>

/**
 * Whether a schedule can still take the method its first payment saved: it is waiting for that
 * payment, was never started and is revived by it, or started while PayPal finished saving.
 */
export async function takesFirstMethod(ctx: QueryCtx, s: Doc<'schedules'>): Promise<boolean> {
  if (s.paymentMethodId) return false
  if (s.status === 'starting' || (s.paypalVaultPending && LIVE.has(s.status))) return true
  const first = s.lastCheckoutId ? await ctx.db.get(s.lastCheckoutId) : null
  return !!first && (await revivable(ctx, s, first))
}

/** The PayPal token as the owner's saved method (their PayPal customer made if they have none). Repeats change nothing. */
export async function keepPaypalMethod(ctx: MutationCtx, s: Doc<'schedules'>, paypal: PaypalSaved, now: number) {
  const owned = await ctx.db
    .query('paypalCustomers')
    .withIndex('by_owner', (q) => q.eq('app', s.app).eq('owner.type', s.owner.type).eq('owner.id', s.owner.id))
    .first()
  const customerId = owned?._id ?? (await ctx.db.insert('paypalCustomers', { app: s.app, owner: s.owner, paypalCustomerId: paypal.paypalCustomerId, createdAt: now }))
  const row = await ctx.db
    .query('paypalMethods')
    .withIndex('by_paymentTokenId', (q) => q.eq('paymentTokenId', paypal.paymentTokenId))
    .first()
  if (row) return
  await ctx.db.insert('paypalMethods', {
    customerId,
    paymentTokenId: paypal.paymentTokenId,
    kind: paypal.kind,
    label: paypal.label,
    usagePattern: paypal.usagePattern,
    networkRef: paypal.networkRef,
    createdAt: now,
  })
}

/**
 * The saved method becomes the schedule's. One that started while waiting for its PayPal token is
 * due again at its period's own time (at once if that has passed), not at the end of the wait.
 */
export async function attach(ctx: MutationCtx, s: Doc<'schedules'>, paymentMethodId: string, method: Doc<'schedules'>['method'], now: number) {
  const waited = s.paypalVaultPending !== undefined && s.status === 'active'
  await ctx.db.patch(s._id, {
    paymentMethodId,
    method,
    paypalVaultPending: undefined,
    ...(waited ? { nextChargeAt: Math.max(now, chargeTimeOf(s.period, s)) } : {}),
    updatedAt: now,
  })
}
