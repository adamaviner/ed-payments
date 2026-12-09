import { type Processor, type Ref } from '../core/types.js';
import type { CheckoutStatus, Payments, RunActionCtx, Verification } from './index.js';
/** See Payments.completeReturn. `limit`: publicApi's rate limit, taken once the token is found to be a checkout's, so a made-up token costs no one's budget. */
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
    verification?: Verification;
} | null>;
/** See Payments.cancel. `replaced`: closed by a later press (replaces), so a starting schedule of it ends without telling the app. */
export declare function cancel(p: Payments, ctx: RunActionCtx, checkoutId: string, o?: {
    limitKey?: string;
    replaced?: boolean;
}): Promise<{
    status: CheckoutStatus;
} | null>;
//# sourceMappingURL=hostedReturn.d.ts.map