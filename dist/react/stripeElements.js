// What the library's Stripe forms tell Stripe.js: the parts of Stripe.js they use, and the Elements options for each
// form. The options come from the same constants as the server's intents (core/savedMethods.ts), because Stripe refuses
// to confirm an intent whose method types or options differ from the form's.
import { SAVED_METHOD_OPTIONS, SAVED_METHOD_TYPES, stripeMethodType } from '../core/savedMethods.js';
export const stripeJs = () => window.Stripe;
/** The method options for these types only, e.g. none for a card alone. */
const optionsFor = (types) => Object.fromEntries(Object.entries(SAVED_METHOD_OPTIONS).filter(([type]) => types.includes(type)));
/**
 * For saving a method of these kinds (all of them when empty), the same as the SetupIntent
 * payments.setupPaymentMethod makes for them: usage off_session, bank accounts verified at once.
 */
export function saveMethodElementsOptions(methods, appearance) {
    const types = methods.length ? methods.map(stripeMethodType) : [...SAVED_METHOD_TYPES];
    return { mode: 'setup', currency: 'usd', setupFutureUsage: 'off_session', allowedPaymentMethodTypes: types, paymentMethodOptions: optionsFor(types), appearance };
}
/** For paying amountCents on the page, the same as the PaymentIntent payments.retryOnSession makes: a card or a bank account. */
export function retryPaymentElementsOptions(amountCents, appearance) {
    const types = [...SAVED_METHOD_TYPES];
    return { mode: 'payment', currency: 'usd', amount: amountCents, allowedPaymentMethodTypes: types, paymentMethodOptions: optionsFor(types), appearance };
}
/**
 * For a new payment of amountCents made at the press (payments.start or startScheduleCheckout with ui 'onPage'): the
 * same as the PaymentIntent the library makes for it, a card or a bank account, saved for later on a schedule's first payment.
 */
export function onPagePaymentElementsOptions(amountCents, o = {}, appearance) {
    const types = o.methods?.length ? o.methods.map(stripeMethodType) : [...SAVED_METHOD_TYPES];
    const options = { mode: 'payment', currency: 'usd', amount: amountCents, allowedPaymentMethodTypes: types, paymentMethodOptions: optionsFor(types), appearance };
    return o.saveForLater ? { ...options, setupFutureUsage: 'off_session' } : options;
}
/** Card first, then the bank account (SAVED_METHOD_TYPES is in that order). */
export const ELEMENT_OPTIONS = { paymentMethodOrder: [...SAVED_METHOD_TYPES] };
/** With the payer given by the app: Stripe's fields don't ask their name and email again. */
export const PAYER_FIELDS = { ...ELEMENT_OPTIONS, fields: { billingDetails: { name: 'never', email: 'never' } } };
export const defaultValuesFor = (payer) => ({ billingDetails: { name: payer.name, email: payer.email } });
/** The payer's name and email on the payment method at the confirm, as Stripe needs them once its fields don't ask (a bank account's name, say). */
export const billingFor = (payer) => (payer ? { payment_method_data: { billing_details: { name: payer.name, email: payer.email } } } : {});
export const methodIdOf = (si) => (typeof si?.payment_method === 'string' ? si.payment_method : (si?.payment_method?.id ?? null));
//# sourceMappingURL=stripeElements.js.map