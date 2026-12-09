import type { ReactNode } from 'react';
import type { Verification } from './useCheckoutReturn.js';
/** The default words; pass any of them in `words` to say it the app's way. */
export declare const VERIFYING_WORDS: {
    heading: string;
    body: string;
    link: string;
    /** arrives and deadline as dates already written out (e.g. "Friday, December 4"). */
    dates: (arrives: string, deadline: string) => string;
};
export type VerifyingWords = typeof VERIFYING_WORDS;
/**
 * What useCheckoutReturn's verifying state shows: a heading, what to do, Stripe's link and the dates. verification null
 * (Stripe gave none): the words without link or dates; Stripe's email still has the link.
 */
export declare function CheckoutVerifying({ verification, words, className }: {
    verification: Verification | null;
    words?: Partial<VerifyingWords>;
    className?: string;
}): ReactNode;
//# sourceMappingURL=CheckoutVerifying.d.ts.map