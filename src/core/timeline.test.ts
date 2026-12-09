// Every event the library registers for is either reduced to a timeline note or named here as not about a payment, so a new
// event can't be left out of checkouts' timelines unnoticed (CLAUDE.md: STRIPE_EVENTS / PAYPAL_EVENTS and core/timeline.ts).
import { describe, expect, test } from 'vitest'
import { paypalEventFixtures, paypalEvent, stripeEvent, stripeEventFixtures } from '../testing/fixtures.js'
import { PAYPAL_EVENTS } from './paypal.js'
import { STRIPE_EVENTS } from './stripe.js'
import { dashboardUrl, paypalTimeline, stripeTimeline } from './timeline.js'

/** charge.refunded repeats the refund's own events; the rest are about saved methods, not payments. */
const STRIPE_NOT_ABOUT_A_PAYMENT = ['charge.refunded', 'payment_method.detached']
const PAYPAL_NOT_ABOUT_A_PAYMENT = ['VAULT.PAYMENT-TOKEN.DELETED', 'VAULT.PAYMENT-TOKEN.CREATED']
/** Events with no captured payload of their own, read from one PayPal shapes the same. */
const PAYPAL_SAME_AS: Record<string, keyof typeof paypalEventFixtures> = { 'PAYMENT.CAPTURE.DENIED': 'PAYMENT.CAPTURE.DECLINED' }

describe('every registered event', () => {
  test.each(STRIPE_EVENTS.map((type) => [type]))('Stripe %s', (type) => {
    expect(type in stripeEventFixtures).toBe(true)
    const note = stripeTimeline('test', stripeEvent(type))
    if (STRIPE_NOT_ABOUT_A_PAYMENT.includes(type)) expect(note).toBeNull()
    else expect(note?.facts.kind).toEqual(expect.any(String))
  })

  test.each(PAYPAL_EVENTS.map((type) => [type]))('PayPal %s', (type) => {
    const fixture = PAYPAL_SAME_AS[type] ?? (type as keyof typeof paypalEventFixtures)
    expect(fixture in paypalEventFixtures).toBe(true)
    const note = paypalTimeline('test', { ...paypalEvent(fixture), event_type: type }, 0)
    if (PAYPAL_NOT_ABOUT_A_PAYMENT.includes(type)) expect(note).toBeNull()
    else expect(note?.facts.kind).toEqual(expect.any(String))
  })
})

describe('dashboardUrl', () => {
  const mode = { stripeLive: false, paypalApiBase: 'https://api-m.sandbox.paypal.com' }
  test('Stripe: the payment from a PaymentIntent id only, never from a session id', () => {
    expect(dashboardUrl({ processor: 'stripe', paymentRef: 'pi_1', processorCheckoutId: 'cs_test_1' }, mode)).toBe('https://dashboard.stripe.com/test/payments/pi_1')
    expect(dashboardUrl({ processor: 'stripe', paymentRef: null, processorCheckoutId: 'pi_2' }, { ...mode, stripeLive: true })).toBe('https://dashboard.stripe.com/payments/pi_2')
    expect(dashboardUrl({ processor: 'stripe', paymentRef: 'cs_test_1', processorCheckoutId: 'cs_test_1' }, mode)).toBeNull()
    expect(dashboardUrl({ processor: 'stripe', paymentRef: null, processorCheckoutId: 'cs_test_1' }, mode)).toBeNull()
  })
})
