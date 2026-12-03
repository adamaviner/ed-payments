import { type Method, type Payer, type Processor, type Ref } from '../core/types.js';
import type { Checkout, NewRef, OnPagePayment, Payments, RunActionCtx, StartArgs } from './index.js';
/** A new PayPal order for an on-page checkout, under the same checkout: no new start is counted. Returns its id, or null when the checkout has moved on. */
export declare function reorder(p: Payments, ctx: RunActionCtx, c: Checkout): Promise<string | null>;
/**
 * @internal The ref a start pays under (see NewRef). A replaced checkout that isn't the same attempt (another payer's
 * id, another thing, a changed email) gets a new ref rather than a refusal: the payer can still pay, and that checkout,
 * whoever's it is, is left alone (`replaces` is dropped), so a guessed id can neither close nor share another's attempt.
 */
export declare function resolveRef<A extends {
    ref: Ref | NewRef;
    purpose: string;
    payer: Payer;
    replaces?: string;
}>(p: Payments, ctx: RunActionCtx, a: A): Promise<A & {
    ref: Ref;
}>;
declare const PAID_SENTENCE: {
    readonly paid: "This is already paid.";
    readonly processing: "A payment for this is already on its way.";
    readonly verifying: "This payment is waiting for you to confirm two small deposits in your bank account. Use the link in Stripe’s email to confirm them.";
};
/**
 * @internal Refuses a start for a thing paid, on its way, or waiting for its payer to confirm micro-deposits. The last
 * carries code 'verifying' beside its sentence, so an app can word it its own way.
 */
export declare function refusePaid(status: keyof typeof PAID_SENTENCE): never;
/**
 * @internal The payer pressed again (start or startScheduleCheckout with replaces). Counted against
 * the replace limit first, so the processors aren't asked for nothing. The last press's checkout is
 * reused while it is this app's on-page checkout for the same thing, still open and in time, with the
 * same amount, processor, method, payer, description, context and return page, and the same schedule
 * (a starting schedule of the same owner, anchor day and context) or none: its client secret or order
 * goes back and no start is counted. A PayPal order PayPal has closed is replaced by a new one under
 * the same checkout. Anything else open for the same thing is closed (cancel: its start given back, a
 * starting schedule ended as never started) and null returned, for a fresh start; one for another
 * thing is left alone. A payment for the same thing that is paid or on its way is refused.
 */
export declare function reuseOrClose(p: Payments, ctx: RunActionCtx, replaces: string, want: {
    ref: Ref;
    purpose: string;
    description: string;
    amountCents: number;
    processor: Processor;
    method: Method;
    payer: Payer;
    context: unknown;
    returnPath: string;
    ui?: StartArgs<unknown>['ui'];
    limitKey?: string;
    schedule: {
        owner: Ref;
        anchorDay?: number;
    } | null;
    bankVerification?: StartArgs<unknown>['bankVerification'];
}): Promise<{
    checkoutId: string;
    onPage: OnPagePayment;
    scheduleId: string | null;
} | null>;
/** Records the processor's object on a checkout; throws when the checkout was closed meanwhile (another press replaced it), so no one is handed a payment for a closed checkout. */
export declare function attachStarted(p: Payments, ctx: RunActionCtx, checkoutId: string, processorCheckoutId: string): Promise<void>;
export {};
//# sourceMappingURL=hostedReuse.d.ts.map