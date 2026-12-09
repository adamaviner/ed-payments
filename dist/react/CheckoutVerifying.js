import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { cn } from './ui.js';
/** The default words; pass any of them in `words` to say it the app's way. */
export const VERIFYING_WORDS = {
    heading: 'Waiting for bank check',
    body: 'Confirm the two small deposits in your bank account to finish paying. Nothing is taken until you do, and Stripe emails you the link too.',
    link: 'Confirm the deposits',
    /** arrives and deadline as dates already written out (e.g. "Friday, December 4"). */
    dates: (arrives, deadline) => `The deposits arrive by ${arrives}. Confirm them by ${deadline}, or the payment is cancelled.`,
};
function day(ms) {
    return new Date(ms).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}
/**
 * What useCheckoutReturn's verifying state shows: a heading, what to do, Stripe's link and the dates. verification null
 * (Stripe gave none): the words without link or dates; Stripe's email still has the link.
 */
export function CheckoutVerifying({ verification, words, className }) {
    const w = { ...VERIFYING_WORDS, ...words };
    return (_jsxs("div", { className: cn('space-y-2', className), children: [_jsx("h2", { className: "text-lg font-semibold", children: w.heading }), _jsx("p", { className: "text-sm", children: w.body }), verification && (_jsxs(_Fragment, { children: [_jsx("p", { className: "text-sm text-muted-foreground", children: w.dates(day(verification.arrivesAt), day(verification.deadline)) }), _jsx("a", { className: "text-sm font-medium underline underline-offset-4", href: verification.url, target: "_blank", rel: "noreferrer", children: w.link })] }))] }));
}
//# sourceMappingURL=CheckoutVerifying.js.map