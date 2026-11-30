import { SAVED_METHOD_OPTIONS, type SavedMethodType } from '../core/savedMethods.js';
import type { SavedMethodKind } from '../core/types.js';
/**
 * Stripe's Appearance API (https://docs.stripe.com/elements/appearance-api): a theme ('stripe',
 * 'night', 'flat'), variables and rules. Stripe's frames can't see the page's CSS or its theme, so
 * colors are literal; pass the dark ones when the page is dark.
 */
export interface StripeAppearance {
    theme?: 'stripe' | 'night' | 'flat';
    variables?: Record<string, string>;
    rules?: Record<string, Record<string, string>>;
    labels?: 'above' | 'floating';
}
/** The Elements options for a deferred intent (https://docs.stripe.com/payments/accept-a-payment-deferred). */
export interface StripeElementsOptions {
    mode: 'setup' | 'payment';
    currency: 'usd';
    amount?: number;
    setupFutureUsage?: 'off_session';
    allowedPaymentMethodTypes: SavedMethodType[];
    paymentMethodOptions: Partial<typeof SAVED_METHOD_OPTIONS>;
    appearance?: StripeAppearance;
}
export interface StripeError {
    message?: string;
    /** card_error and validation_error are the payer's to fix; anything else (api_connection_error, invalid_request_error…) may have reached Stripe. */
    type?: string;
    /** The PaymentIntent a confirm was refused for, when Stripe names it. */
    payment_intent?: {
        id?: string;
        status?: string;
    };
}
/** The Payment Element's own options: the order of the tabs, and the billing details it doesn't ask for. */
export interface ElementOptions {
    paymentMethodOrder: string[];
    fields?: {
        billingDetails: {
            name: 'never';
            email: 'never';
        };
    };
}
/** What the Payment Element starts with (https://docs.stripe.com/js/elements_object/create_payment_element): Link's email box reads the email. */
export interface DefaultValues {
    billingDetails: {
        name: string;
        email: string;
    };
}
export interface PaymentElement {
    mount(el: HTMLElement): void;
    update(o: {
        defaultValues: DefaultValues;
    }): void;
    destroy(): void;
    on(event: 'ready' | 'change' | 'loaderror', handler: (e: {
        error?: StripeError;
    }) => void): void;
}
export interface Elements {
    create(type: 'payment', o: ElementOptions & {
        defaultValues?: DefaultValues;
    }): PaymentElement;
    submit(): Promise<{
        error?: StripeError;
    }>;
    /** Since Stripe.js dahlia, a Promise settled once every element has the change. */
    update(o: {
        appearance?: StripeAppearance;
        amount?: number;
    } | InPlace): void | Promise<unknown>;
}
interface Confirm {
    elements: Elements;
    clientSecret: string;
    redirect: 'if_required';
    confirmParams: {
        return_url: string;
        payment_method_data?: {
            billing_details: Payer;
        };
    };
}
export type SetupIntent = {
    status: string;
    payment_method: string | {
        id: string;
    } | null;
};
export type PaymentIntent = {
    id?: string;
    status: string;
};
export interface StripeJs {
    elements(o: StripeElementsOptions): Elements;
    confirmSetup(o: Confirm): Promise<{
        error?: StripeError;
        setupIntent?: SetupIntent;
    }>;
    confirmPayment(o: Confirm): Promise<{
        error?: StripeError;
        paymentIntent?: PaymentIntent;
    }>;
    retrieveSetupIntent(clientSecret: string): Promise<{
        error?: StripeError;
        setupIntent?: SetupIntent;
    }>;
}
export declare const stripeJs: () => ((publishableKey: string) => StripeJs) | undefined;
/** Who is paying, as the app's own form already asked. */
export interface Payer {
    name: string;
    email: string;
}
/**
 * For saving a method of these kinds (all of them when empty), the same as the SetupIntent
 * payments.setupPaymentMethod makes for them: usage off_session, bank accounts verified at once.
 */
export declare function saveMethodElementsOptions(methods: readonly SavedMethodKind[], appearance?: StripeAppearance): StripeElementsOptions;
/** For paying amountCents on the page, the same as the PaymentIntent payments.retryOnSession makes: a card or a bank account. */
export declare function retryPaymentElementsOptions(amountCents: number, appearance?: StripeAppearance): StripeElementsOptions;
/**
 * For a new payment of amountCents made at the press (payments.start or startScheduleCheckout with ui 'onPage'): the
 * same as the PaymentIntent the library makes for it, a card or a bank account, saved for later on a schedule's first payment.
 */
export declare function onPagePaymentElementsOptions(amountCents: number, o?: {
    saveForLater?: boolean;
    methods?: readonly SavedMethodKind[];
}, appearance?: StripeAppearance): StripeElementsOptions;
/** Card first, then the bank account (SAVED_METHOD_TYPES is in that order). */
export declare const ELEMENT_OPTIONS: ElementOptions;
/** With the payer given by the app: Stripe's fields don't ask their name and email again. */
export declare const PAYER_FIELDS: ElementOptions;
export declare const defaultValuesFor: (payer: Payer) => DefaultValues;
/** The payer's name and email on the payment method at the confirm, as Stripe needs them once its fields don't ask (a bank account's name, say). */
export declare const billingFor: (payer: Payer | undefined) => {
    payment_method_data: {
        billing_details: {
            name: string;
            email: string;
        };
    };
} | {
    payment_method_data?: undefined;
};
export type Form = {
    stripe: StripeJs;
    elements: Elements;
};
/**
 * What elements.update changes on a mounted payment form (https://docs.stripe.com/js/elements_object/update), so a new
 * frequency or method keeps what the payer typed; null takes setupFutureUsage off again (Stripe.js's own types allow it).
 */
export type InPlace = Pick<StripeElementsOptions, 'allowedPaymentMethodTypes' | 'paymentMethodOptions'> & {
    setupFutureUsage: 'off_session' | null;
};
export declare const methodIdOf: (si: SetupIntent | undefined) => string | null;
export {};
//# sourceMappingURL=stripeElements.d.ts.map