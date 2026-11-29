import { orderVault, type PaypalOrder } from '../core/paypal.js';
import { type StripeSession } from '../core/stripe.js';
import type { Checkout, Payments, RunActionCtx } from './index.js';
/** Whether an order's capture took money (or is taking it); a declined or failed capture, or none, did not. */
export declare const orderPaid: (order: PaypalOrder) => boolean;
/** @internal Records a paid Stripe session, then (best effort) the fee Stripe kept. */
export declare function settleStripeSession(p: Payments, ctx: RunActionCtx, checkoutId: string, s: StripeSession): Promise<{
    closed?: Array<string>;
    outcome: "processing";
} | {
    outcome: "already_handled";
    status: "created" | "pending" | "processing" | "paid" | "failed" | "abandoned" | "refund_needed";
} | {
    closed?: Array<string>;
    outcome: "paid";
} | {
    outcome: "refund_needed";
    reason: string;
    refundId: string;
} | null>;
/** @internal Settles from a PayPal order that has a capture (COMPLETED, PENDING or DECLINED). */
export declare function settlePaypalOrder(p: Payments, ctx: RunActionCtx, checkoutId: string, order: PaypalOrder): Promise<{
    closed?: Array<string>;
    outcome: "processing";
} | {
    outcome: "already_handled";
    status: "created" | "pending" | "processing" | "paid" | "failed" | "abandoned" | "refund_needed";
} | {
    outcome: "failed";
} | {
    closed?: Array<string>;
    outcome: "paid";
} | {
    outcome: "refund_needed";
    reason: string;
    refundId: string;
} | null>;
/** @internal A method an order saved (orderVault), as the component's schedule mutations take it. */
export declare function paypalSavedArgs(saved: NonNullable<ReturnType<typeof orderVault>>): {
    paypalCustomerId: string;
    paymentTokenId: string;
    kind: "paypal" | "card";
    label: string;
    usagePattern: string | undefined;
    networkRef: {
        id: string;
        network?: string;
        date?: string;
    } | undefined;
};
/**
 * @internal Before a schedule's first payment is settled: the method it saved (Stripe's
 * setup_future_usage, PayPal's vault with purchase) becomes the schedule's, so settling starts it
 * with something to charge. A webhook's PayPal capture carries no payment_source, so the order is
 * read again. When PayPal says the save isn't finished (vault APPROVED, no token), the schedule is
 * marked as waiting for the token: VAULT.PAYMENT-TOKEN.CREATED, or the order read again by the
 * schedules worker (checkPaypalVault). Best effort: a schedule left without a method
 * fails its next charge, and the app's scheduleFailed asks the payer for another.
 */
export declare function saveForSchedule(p: Payments, ctx: RunActionCtx, checkoutId: string, from: {
    stripePaymentIntent?: string;
    paypalOrder?: PaypalOrder;
}): Promise<void>;
/**
 * @internal Captures an approved PayPal order and settles it. A second capture (a reloaded
 * return page, the webhook and the sweep racing) gets ORDER_ALREADY_CAPTURED from PayPal: the
 * order is then fetched and settled from what it says, instead of failing (fix b). A checkout
 * that is no longer waiting (abandoned, failed, settled) is never captured: with PayPal no money
 * moves until the capture, so taking it now would only mean refunding it.
 *
 * 'declined': PayPal refused the card or account the buyer chose (INSTRUMENT_DECLINED). The order
 * stays open, so on the app's page PayPal's buttons let the buyer choose another way to pay and
 * approve again; the decline is noted on the checkout. From then on only the buyer captures it
 * (`by: 'buyer'`: completeReturn, which the buttons and the return page call): the webhook and the
 * sweep leave it alone, and the sweep abandons it when it expires. Otherwise a card that went
 * through later (funds arrived, a fraud check cleared) would be charged after the buyer gave up or
 * paid another way. The buyer's captures each have their own request id (PayPal answers a repeated
 * id with its first answer, which would repeat the decline); the background's keep one per
 * checkout. An order can't be captured twice whatever the id.
 */
export declare function capturePaypal(p: Payments, ctx: RunActionCtx, checkoutId: string, orderId: string, by: 'buyer' | 'background'): Promise<'declined' | 'reordered' | undefined>;
/**
 * An on-page checkout's PayPal order took no money and won't take another card (spent, or a declined
 * capture): no money moved, so the claim goes, and the payer's next press pays a new order under the
 * same checkout (no start counted).
 */
export declare function orderSpent(p: Payments, ctx: RunActionCtx, c: Checkout): Promise<'reordered' | 'declined'>;
//# sourceMappingURL=hostedSettle.d.ts.map