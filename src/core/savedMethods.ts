// What a saved method may be. One source for the server (SetupIntents, on-session PaymentIntents)
// and the browser (the Payment Element in deferred-intent mode, see src/react/stripeElements.ts): Stripe
// refuses to confirm an intent whose method types or options differ from the form's.

import type { SavedMethodKind } from './types.js'

/**
 * What a saved method may be: a card or a US bank account. Since 2026-09-30.endive PaymentIntents and
 * SetupIntents take `allowed_payment_method_types` (`payment_method_types` answers 400
 * payment_method_types_no_longer_supported); Stripe drops a listed type the account hasn't switched on.
 */
export const SAVED_METHOD_TYPES = ['card', 'us_bank_account'] as const

export type SavedMethodType = (typeof SAVED_METHOD_TYPES)[number]

/** Stripe's payment method type for a kind. */
export const stripeMethodType = (kind: SavedMethodKind): SavedMethodType => (kind === 'ach' ? 'us_bank_account' : 'card')

/**
 * Bank accounts are verified at once through Financial Connections only: micro-deposits take a day
 * or two, which would leave the payer unable to use the account when it matters.
 */
/**
 * How a new bank payment's account is verified (a start's bankVerification): instant, through Financial Connections only
 * (the default), or microdeposits, which lets a payer whose bank Stripe can't connect to type the account in and confirm
 * two small deposits days later (Stripe's automatic). A payment that also saves the method for later stays instant,
 * as saved methods are charged with nobody there to confirm anything.
 */
export type BankVerification = 'instant' | 'microdeposits'

export type BankAccountOptions = { verification_method: 'instant' | 'automatic'; financial_connections: { permissions: 'payment_method'[] } }

/** The us_bank_account options for a new payment, the same on the server's intent or session and the browser's form. */
export const bankAccountOptions = (verification: BankVerification | undefined, saveForLater?: boolean): BankAccountOptions => ({
  verification_method: verification === 'microdeposits' && !saveForLater ? 'automatic' : 'instant',
  financial_connections: { permissions: ['payment_method'] },
})

export const SAVED_METHOD_OPTIONS: { us_bank_account: { verification_method: 'instant'; financial_connections: { permissions: 'payment_method'[] } } } = {
  us_bank_account: { verification_method: 'instant', financial_connections: { permissions: ['payment_method'] } },
}
