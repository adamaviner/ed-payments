import { type Processor, type Ref } from '../core/types.js';
import type { CheckoutStatus, Payments, RunActionCtx } from './index.js';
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
export declare function completeReturn(p: Payments, ctx: RunActionCtx, { processor, token }: {
    processor: Processor;
    token: string;
}, o?: {
    limit?: (checkoutId: string) => Promise<void>;
}): Promise<{
    checkoutId: string;
    ref: Ref;
    purpose: string;
    status: CheckoutStatus;
    declined?: true;
    reordered?: true;
} | null>;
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
export declare function cancel(p: Payments, ctx: RunActionCtx, checkoutId: string, o?: {
    limitKey?: string;
    replaced?: boolean;
}): Promise<{
    status: CheckoutStatus;
} | null>;
//# sourceMappingURL=hostedReturn.d.ts.map