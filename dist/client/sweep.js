import { getOrderOrNull, paypal } from '../core/paypal.js';
import { intentState, sessionState, stripe } from '../core/stripe.js';
import { stripeDecline } from '../core/declines.js';
import { ProcessorError } from '../core/types.js';
import { recheckRefund } from './refunds.js';
import { settleIntent, sweepIntent } from './saved.js';
import { serverErrorText } from './util.js';
import { capturePaypal, settlePaypalOrder, settleStripeSession } from './hostedSettle.js';
/** A PayPal checkout still pending after this long is looked at by sweep (the buyer may have approved and closed the tab). */
const PAYPAL_LOOK_AFTER_MS = 5 * 60_000;
/** A refund still sending after this long is checked with the processor. */
const REFUND_STUCK_MS = 10 * 60_000;
/**
 * How often a payment on its way (processing), or one waiting for its payer to confirm micro-deposits (verifying), is read
 * again from the processor: a final webhook may be lost, and Stripe names none for deposits it stopped waiting for.
 */
const PROCESSING_RECHECK_MS = 6 * 60 * 60_000;
/** See Payments.sweep. */
export async function sweep(p, ctx) {
    const now = Date.now();
    const out = { checked: 0, settled: 0, abandoned: 0, refunds: 0, errors: 0 };
    const waiting = [...(await ctx.runQuery(p.component.checkouts.due, { limit: 200 })), ...(await ctx.runQuery(p.component.checkouts.offSessionDue, { before: now, limit: 100 }))];
    for (const c of waiting) {
        if (c.app !== p.app)
            continue;
        const expired = c.expiresAt <= now;
        const look = c.kind === 'offSession' ? true : expired || (c.processor === 'paypal' && c.status === 'pending' && c.createdAt <= now - PAYPAL_LOOK_AFTER_MS);
        if (!look)
            continue;
        try {
            const before = c.status;
            // A PayPal retry or on-page payment is a PayPal order like a hosted one; off-session charges and Stripe's PaymentIntents go through sweepIntent.
            const asOrder = c.kind === 'hosted' || (c.kind !== 'offSession' && c.processor === 'paypal');
            const acted = asOrder ? (await sweepOne(p, ctx, c, expired), true) : await sweepIntent(p, ctx, c, expired, now);
            if (!acted)
                continue;
            out.checked++;
            const after = (await ctx.runQuery(p.component.checkouts.get, { id: c.id }))?.status;
            if (after && after !== before) {
                if (after === 'abandoned')
                    out.abandoned++;
                else
                    out.settled++;
            }
        }
        catch (err) {
            out.checked++;
            // Past its time and gone at the processor (an account change, a deleted test object): nothing can pay it, so it
            // is closed rather than read again, and failing, at the front of every sweep.
            if (expired && err instanceof ProcessorError && err.status === 404) {
                await ctx.runMutation(p.component.checkouts.abandon, { id: c.id, reason: 'expired', now: Date.now() });
                out.abandoned++;
                continue;
            }
            out.errors++;
            console.error(`payments: sweep of checkout ${c.id} failed: ${serverErrorText(err)}`);
        }
    }
    for (const c of await ctx.runQuery(p.component.checkouts.processingDue, { app: p.app, before: now - PROCESSING_RECHECK_MS, limit: 50 })) {
        try {
            await ctx.runMutation(p.component.checkouts.noteChecked, { id: c.id, now });
            out.checked++;
            await recheckProcessing(p, ctx, c);
            const after = (await ctx.runQuery(p.component.checkouts.get, { id: c.id }))?.status;
            if (after && after !== c.status)
                out.settled++;
        }
        catch (err) {
            out.errors++;
            console.error(`payments: reading ${c.status} checkout ${c.id} again failed: ${serverErrorText(err)}`);
        }
    }
    for (const r of await ctx.runQuery(p.component.refunds.stuck, { before: now - REFUND_STUCK_MS, limit: 50 })) {
        try {
            await recheckRefund(p, ctx, r);
            out.refunds++;
        }
        catch (err) {
            out.errors++;
            console.error(`payments: checking refund ${r.id} failed: ${serverErrorText(err)}`);
        }
    }
    return out;
}
async function sweepOne(p, ctx, c, expired) {
    const abandon = () => ctx.runMutation(p.component.checkouts.abandon, { id: c.id, reason: 'expired', now: Date.now() });
    if (!c.processorCheckoutId)
        return expired ? await abandon() : null;
    if (c.processor === 'paypal') {
        const id = c.processorCheckoutId;
        const order = await p.withPaypal(ctx, (call) => getOrderOrNull(call, id));
        if (order?.status === 'APPROVED') {
            let outcome;
            try {
                outcome = await capturePaypal(p, ctx, c.id, id, 'background');
            }
            catch (err) {
                // Before its time, the next sweep tries again; past it, look once more and give up rather than retry for ever.
                if (!expired)
                    throw err;
                console.warn(`payments: capturing expired PayPal order ${id} failed: ${serverErrorText(err)}`);
                outcome = 'failed';
            }
            if (!expired || !outcome)
                return null;
            // Declined (the buyer left without choosing another way to pay) or not capturable, and past its time.
            const now = await p.withPaypal(ctx, (call) => paypal.getOrder(call, id));
            return now.status === 'COMPLETED' ? await settlePaypalOrder(p, ctx, c.id, now) : await abandon();
        }
        if (order?.status === 'COMPLETED')
            return await settlePaypalOrder(p, ctx, c.id, order);
        return expired || order?.status === 'VOIDED' ? await abandon() : null;
    }
    const keys = p.stripeKeys();
    const s = await stripe.retrieveSession(keys, c.processorCheckoutId, { fetch: p.fetch });
    const state = sessionState(s);
    if (state === 'paid' || state === 'processing')
        return await settleStripeSession(p, ctx, c.id, s);
    if (state === 'open') {
        try {
            await stripe.expireSession(keys, s.id, { fetch: p.fetch });
        }
        catch (err) {
            // Paid in the moment between the two calls: the next sweep (or the webhook) settles it.
            if (err instanceof ProcessorError && err.status === 400)
                return null;
            throw err;
        }
    }
    return await abandon();
}
/**
 * A payment on its way, or waiting on micro-deposits, read again from its processor and settled through the same
 * status-guarded paths as its webhooks. A verifying one back to needing a method, or canceled, has run out (the
 * component fails it as verification_expired).
 */
async function recheckProcessing(p, ctx, c) {
    const id = c.processorCheckoutId;
    if (!id)
        return;
    if (c.processor === 'paypal') {
        const order = await p.withPaypal(ctx, (call) => getOrderOrNull(call, id));
        if (order)
            await settlePaypalOrder(p, ctx, c.id, order);
        return;
    }
    const keys = p.stripeKeys();
    if (c.kind === 'hosted') {
        await settleStripeSession(p, ctx, c.id, await stripe.retrieveSession(keys, id, { fetch: p.fetch }));
        return;
    }
    const pi = await stripe.paymentIntent(keys, id, { fetch: p.fetch });
    if (await settleIntent(p, ctx, c, pi))
        return;
    const state = intentState(pi);
    if (state === 'open' || state === 'canceled') {
        const reason = pi.last_payment_error?.message ?? 'The bank payment failed.';
        await ctx.runMutation(p.component.checkouts.settleFailed, {
            id: c.id,
            reason,
            declined: true,
            processorCheckoutId: pi.id,
            ...stripeDecline(pi.last_payment_error),
            verificationExpired: c.status === 'verifying',
            now: Date.now(),
        });
    }
}
//# sourceMappingURL=sweep.js.map