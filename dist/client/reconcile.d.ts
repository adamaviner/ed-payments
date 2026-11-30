import type { Payments, RunActionCtx } from './index.js';
export interface ReconcileResult {
    /** Payments compared. */
    checked: number;
    opened: number;
    resolved: number;
    /** Refunds found at a processor that the ledger was missing, now recorded. */
    refundsRecorded: number;
    /** Whether PayPal's Transaction Search ran (false when PayPal refuses it or PayPal isn't set up). */
    searched: boolean;
    /** A list stopped at its page cap before its end (logged, saying which): payments past it weren't compared. */
    truncated: boolean;
    errors: number;
}
export declare function reconcile(p: Payments, ctx: RunActionCtx, days: number): Promise<ReconcileResult>;
//# sourceMappingURL=reconcile.d.ts.map