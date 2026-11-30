import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// The payment step of an app's own form, whole: the method tabs the app allows (card, bank account, PayPal), the card
// fields of the processor the library's quote gives for the amount (swapped at the price line), PayPal's own button,
// the fallback to the processor's page when a script won't load, and the checkout the last press started, passed as
// `replaces` to the next. Nothing is started before a press on any tab: the app's start (around payments.startOnPage)
// runs at the press, and a press after a decline goes on the same chain of presses, which the library pays once.
//
// The app gives the words (each tab's label, button and note, a hint such as what a bank account saves) and the look
// (classNames over the library's defaults, the processors' frames styled from usePageTheme).
import { useEffect, useRef, useState } from 'react';
import { useQuery } from 'convex/react';
import { quote } from '../core/fees.js';
import { Fallback } from './embedded.js';
import { errorMessage } from './errors.js';
import { navigateTo, useLatest, useOneAtATime } from './hooks.js';
import { PaypalCaptureButton } from './paypalButtons.js';
import { StripeOnPagePayment, StripeRetryPayment, WRONG_PROCESSOR } from './stripe.js';
import { cn, ErrorNote } from './ui.js';
import { PaypalOnPagePayment } from './vault.js';
/** Said on the card tab when the server gives a card to a processor whose key the page wasn't given (stripePublishableKey / paypalClientId). */
export const NO_CARD_HERE = 'A card can’t be taken on this page just now. Choose another way to pay.';
/** The tabs this page can show: a processor needs its key, and a retry's card tab is Stripe's form, bank accounts included. */
function allowedTabs(p) {
    const stripe = !!p.stripePublishableKey;
    const paypal = !!p.paypalClientId;
    return p.tabs.filter((t) => {
        if (t.method === 'paypal')
            return paypal;
        if (t.method === 'ach')
            return stripe && !p.retry;
        return stripe || (paypal && !p.retry);
    });
}
/**
 * The card processor for the amount, as payments.quote gives it from the server's inputs (never narrowed to the keys the
 * page has, or the page would show fields the server refuses); an amount that isn't one yet keeps the last answer.
 */
function useCardProcessor(p, inputs) {
    const cardProcessors = inputs?.cardProcessors ?? [];
    let now = null;
    if (!p.retry && inputs && cardProcessors.length && Number.isInteger(p.amountCents) && p.amountCents > 0) {
        try {
            now = quote({ amountCents: p.amountCents, method: 'card', coverFee: !!p.coverFee }, inputs.fees, { cardProcessors }).processor;
        }
        catch {
            now = null;
        }
    }
    const [last, setLast] = useState(now ?? cardProcessors[0] ?? 'stripe');
    if (now && now !== last)
        setLast(now);
    return p.retry ? 'stripe' : (now ?? last);
}
/** What the payer is charged with this method: the quote's total. */
function totalFor(p, inputs, method, processor) {
    try {
        return quote({ amountCents: p.amountCents, method, coverFee: !!p.coverFee }, inputs.fees, { cardProcessors: [processor] }).totalCents;
    }
    catch {
        return p.amountCents;
    }
}
const TAB = 'flex flex-1 flex-col items-center gap-0.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50';
/**
 * The payment step of the app's own form: tabs for the methods it allows, each started only at its press. A card goes
 * to the processor the quote gives for the amount (its fields swap at the price line, clearing a half-typed card),
 * a bank account to Stripe, PayPal to PayPal's own button. A decline is said, and the next press passes the checkout
 * the last one started as `replaces`. If a script won't load, the payer is offered the processor's page (startRedirect).
 */
export function OnPagePayment(props) {
    return props.retry ? _jsx(Picker, { props: props, inputs: null }) : _jsx(NewPicker, { props: props });
}
/** A new payment quotes with the server's inputs, fetched once and followed as they change. */
function NewPicker({ props }) {
    const inputs = useQuery(props.quoteInputs, {});
    return _jsx(Picker, { props: props, inputs: inputs ?? null });
}
function Picker({ props, inputs }) {
    const { classNames: c = {}, onMethodChange } = props;
    const tabs = allowedTabs(props);
    const [chosen, setChosen] = useState(props.method);
    const wanted = props.method ?? chosen;
    const tab = tabs.find((t) => t.method === wanted) ?? tabs[0];
    const cardProcessor = useCardProcessor(props, inputs);
    const lastRef = useRef(undefined);
    const [load, setLoad] = useState('loading');
    if (!tab)
        return null;
    const method = tab.method;
    const processor = method === 'card' ? cardProcessor : method === 'ach' ? 'stripe' : 'paypal';
    const choose = (m) => {
        setChosen(m);
        onMethodChange?.(m);
    };
    return (_jsxs("div", { className: cn('flex flex-col gap-3', c.root), children: [tabs.length > 1 && (_jsx("div", { role: "tablist", className: cn('flex gap-1 rounded-lg bg-muted p-1', c.tabList), children: tabs.map((t) => {
                    const selected = t.method === method;
                    return (_jsxs("button", { type: "button", role: "tab", "aria-selected": selected, disabled: props.disabled, className: cn(TAB, selected ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground', c.tab, selected && c.selectedTab), onClick: () => choose(t.method), children: [_jsx("span", { children: t.label }), t.hint && _jsx("span", { className: cn('text-xs font-normal text-muted-foreground', c.hint), children: t.hint })] }, t.method));
                }) })), _jsx("div", { role: tabs.length > 1 ? 'tabpanel' : undefined, className: c.panel, children: props.retry ? (_jsx(RetryPanel, { p: props, tab: tab, onLoad: setLoad })) : inputs ? (_jsx(NewPanel, { p: props, inputs: inputs, tab: tab, processor: processor, lastRef: lastRef, onLoad: setLoad })) : (_jsx("p", { className: "text-sm text-muted-foreground", children: "Loading\u2026" })) }), !props.retry && inputs && props.startRedirect && (load === 'slow' || load === 'failed') && (_jsx(RedirectFallback, { p: props, inputs: inputs, method: method, processor: processor, lastRef: lastRef, load: load, className: c.fallback }))] }));
}
function NewPanel({ p, inputs, tab, processor, lastRef, onLoad, }) {
    const latest = useLatest(p.start);
    const { method } = tab;
    const totalCents = totalFor(p, inputs, method, processor);
    const start = async () => {
        const started = await latest.current({ method, processor, totalCents, replaces: lastRef.current });
        lastRef.current = started.checkoutId;
        return started.onPage;
    };
    if (method === 'paypal' && p.paypalClientId) {
        const order = async () => {
            const onPage = await start();
            if (onPage.processor !== 'paypal' || onPage.clientId !== p.paypalClientId)
                throw new Error(WRONG_PROCESSOR);
            return onPage;
        };
        return _jsx(PaypalCaptureButton, { clientId: p.paypalClientId, order: order, ...buttonProps(p, tab), onLoad: onLoad }, "paypal-button");
    }
    if (method === 'card' && !(processor === 'paypal' ? p.paypalClientId : p.stripePublishableKey))
        return _jsx(NoCardHere, { processor: processor });
    if (processor === 'paypal' && p.paypalClientId) {
        return (_jsx(PaypalOnPagePayment, { clientId: p.paypalClientId, start: start, completeReturn: p.completeReturn, submitLabel: tab.submitLabel, note: tab.note, navigate: p.navigate, disabled: p.disabled, payer: p.payer, style: p.paypalStyle, onLoad: onLoad }, "paypal-card"));
    }
    if (!p.stripePublishableKey)
        return null;
    return (_jsx(StripeOnPagePayment, { publishableKey: p.stripePublishableKey, amountCents: totalCents, methods: [method === 'ach' ? 'ach' : 'card'], saveForLater: p.saveForLater, payer: p.payer, start: start, submitLabel: tab.submitLabel, note: tab.note, navigate: p.navigate, disabled: p.disabled, appearance: p.appearance, onLoad: onLoad }, "stripe"));
}
function NoCardHere({ processor }) {
    useEffect(() => console.error(`payments: the server gives this card to ${processor}, but OnPagePayment has no ${processor === 'paypal' ? 'paypalClientId' : 'stripePublishableKey'}.`), [processor]);
    return _jsx(ErrorNote, { error: NO_CARD_HERE });
}
function RetryPanel({ p, tab, onLoad }) {
    const latest = useLatest(p.retry.start);
    if (tab.method === 'paypal' && p.paypalClientId) {
        const clientId = p.paypalClientId;
        const order = async () => {
            const started = await latest.current({ method: 'paypal' });
            if (!('embedded' in started) || started.embedded.clientId !== clientId)
                throw new Error(WRONG_PROCESSOR);
            return started.embedded;
        };
        return _jsx(PaypalCaptureButton, { clientId: clientId, order: order, ...buttonProps(p, tab), onLoad: onLoad }, "paypal-button");
    }
    if (!p.stripePublishableKey)
        return null;
    const createPayment = async () => {
        const started = await latest.current({ method: tab.method });
        if (!('clientSecret' in started))
            throw new Error(WRONG_PROCESSOR);
        return started.clientSecret;
    };
    return (_jsx(StripeRetryPayment, { publishableKey: p.stripePublishableKey, amountCents: p.retry.amountCents, createPayment: createPayment, onPaid: p.retry.onPaid, submitLabel: tab.submitLabel, note: tab.note, disabled: p.disabled, payer: p.payer, appearance: p.appearance, returnUrl: p.retry.returnUrl, onLoad: onLoad }, "stripe"));
}
const buttonProps = (p, tab) => ({
    completeReturn: p.completeReturn,
    paypalOnly: true,
    navigate: p.navigate,
    disabled: p.disabled,
    style: p.paypalButtonStyle,
    note: tab.note,
});
/** The fallback that starts the same payment as a redirect (the app's startRedirect) and goes to the processor's page. */
function RedirectFallback({ p, inputs, method, processor, lastRef, load, className, }) {
    const { busy, run } = useOneAtATime();
    const [error, setError] = useState(null);
    const redirect = () => run(async () => {
        if (!p.startRedirect)
            return;
        setError(null);
        try {
            const started = await p.startRedirect({ method, processor, totalCents: totalFor(p, inputs, method, processor), replaces: lastRef.current });
            lastRef.current = started.checkoutId;
            navigateTo(p.leave, started.redirectUrl);
        }
        catch (err) {
            setError(errorMessage(err, 'The payment couldn’t be started. Please try again.'));
        }
    });
    return _jsx(Fallback, { load: load, processor: processor, onFallback: () => void redirect(), disabled: busy || p.disabled, error: error, className: className });
}
//# sourceMappingURL=onPagePayment.js.map