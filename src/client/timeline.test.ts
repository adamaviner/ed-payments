// The checkout timeline: what Stripe and PayPal said about each checkout, read through payments.timeline, fed by the fake
// processors' webhooks as src/client/payments.test.ts does. Only the facts that matter are kept, never the payloads.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { app, defined } from '../testing/app.js'
import { fakePaypal, type FakePaypal } from '../testing/fakePaypal.js'
import { fakeStripe, type FakeStripe } from '../testing/fakeStripe.js'

const { api, createTest } = defined
const DAY = 24 * 60 * 60_000

let stripe: FakeStripe
let pp: FakePaypal

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2030-01-01T12:00:00Z'))
  pp = fakePaypal()
  stripe = fakeStripe({ fallback: pp.fetch })
  vi.stubGlobal('fetch', stripe.fetch)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const ENTRY_FIELDS = ['eventId', 'type', 'at', 'kind', 'amountCents', 'feeCents', 'declineCode', 'declineReason', 'pendingReason', 'refundId', 'dispute']

function setup() {
  const t = createTest()
  const status = async (id: string) => (await t.query(api.shop.status, { id }))!
  const post = async (path: string, init: RequestInit) => {
    const res = await t.fetch(path, init)
    return { status: res.status, text: await res.text() }
  }
  const timeline = (ref: { type: string; id: string } = { type: 'offering', id: 'o1' }) => t.query(api.shop.timeline, { ref })
  const stripeCheckout = async () => {
    const { checkoutId } = await t.action(api.shop.buy, { processor: 'stripe', method: 'card' })
    return { checkoutId, sessionId: (await status(checkoutId)).processorCheckoutId! }
  }
  const paypalCheckout = async () => {
    const { checkoutId } = await t.action(api.shop.buy, { processor: 'paypal', method: 'card' })
    return { checkoutId, orderId: (await status(checkoutId)).processorCheckoutId! }
  }
  return { t, status, post, timeline, stripeCheckout, paypalCheckout }
}

/** Nothing but the listed facts is kept: no payer names, emails, addresses or card details from the payloads. */
function expectNoPayload(lines: unknown) {
  const json = JSON.stringify(lines)
  for (const personal of ['Test Buyer', 'Sandbox Donor', '@example', 'customer_details', 'billing', 'address', 'fingerprint', 'payer', 'last4', 'brand']) expect(json).not.toContain(personal)
  for (const c of lines as { entries: Record<string, unknown>[] }[]) for (const e of c.entries) for (const k of Object.keys(e)) expect(ENTRY_FIELDS).toContain(k)
}

describe('Stripe', () => {
  test('paid: the session completed, with the amount and the fee Stripe kept, a link to the payment, and a repeat delivery kept once', async () => {
    const { post, status, timeline, stripeCheckout } = setup()
    const { checkoutId, sessionId } = await stripeCheckout()
    expect(await timeline()).toMatchObject([{ checkoutId, processor: 'stripe', status: 'pending', entries: [] }])
    const hook = await stripe.pay(sessionId)
    await post('/stripe/webhook', hook)
    await post('/stripe/webhook', hook)
    const pi = (await status(checkoutId)).paymentRef!
    const lines = await timeline()
    expect(lines).toEqual([
      expect.objectContaining({
        checkoutId,
        processor: 'stripe',
        status: 'paid',
        paymentRef: pi,
        dashboardUrl: `https://dashboard.stripe.com/test/payments/${pi}`,
        entries: [{ eventId: expect.stringMatching(/^evt_/), type: 'checkout.session.completed', at: expect.any(Number), kind: 'paid', amountCents: 2500, feeCents: 103 }],
      }),
    ])
    expectNoPayload(lines)
  })

  test('failed: a declined card keeps its decline code and Stripe’s reason; the next try’s payment follows it', async () => {
    const { t, post, status, timeline } = setup()
    const started = await t.action(api.shop.buyOnPage, { processor: 'stripe', method: 'card' })
    const pi = (await status(started.checkoutId)).processorCheckoutId!
    await post('/stripe/webhook', await stripe.confirm(pi, 'insufficient'))
    vi.setSystemTime(Date.now() + 60_000)
    await post('/stripe/webhook', await stripe.confirm(pi, 'ok'))
    const lines = await timeline()
    expect(lines).toHaveLength(1)
    expect(lines[0].entries).toEqual([
      expect.objectContaining({ type: 'payment_intent.payment_failed', kind: 'failed', amountCents: 2500, declineCode: 'insufficient_funds', declineReason: 'Your card has insufficient funds.' }),
      expect.objectContaining({ type: 'payment_intent.succeeded', kind: 'paid', amountCents: 2500 }),
    ])
    expect(lines[0].entries[0].at).toBeLessThan(lines[0].entries[1].at)
    expectNoPayload(lines)
  })

  test('refunded: each refund with its id and amount, once, though Stripe also sends charge.refunded', async () => {
    const { post, status, timeline, stripeCheckout } = setup()
    const { checkoutId, sessionId } = await stripeCheckout()
    await post('/stripe/webhook', await stripe.pay(sessionId))
    const { refund, created, charge } = await stripe.refundInDashboard((await status(checkoutId)).paymentRef!, 700)
    await post('/stripe/webhook', charge)
    await post('/stripe/webhook', created)
    const lines = await timeline()
    expect(lines[0].entries.map((e) => e.kind)).toEqual(['paid', 'refunded'])
    expect(lines[0].entries[1]).toMatchObject({ type: 'refund.created', refundId: refund.id, amountCents: 700 })
    expectNoPayload(lines)
  })

  test('disputed: opened and closed, with the dispute’s id, status, reason and outcome', async () => {
    const { post, status, timeline, stripeCheckout } = setup()
    const { checkoutId, sessionId } = await stripeCheckout()
    await post('/stripe/webhook', await stripe.pay(sessionId))
    const pi = (await status(checkoutId)).paymentRef!
    await post('/stripe/webhook', await stripe.dispute(pi, 'created'))
    await post('/stripe/webhook', await stripe.dispute(pi, 'closed', 'lost'))
    const lines = await timeline()
    expect(lines[0].entries.slice(1)).toEqual([
      expect.objectContaining({ type: 'charge.dispute.created', kind: 'disputed', amountCents: 2500, dispute: expect.objectContaining({ id: `dp_${pi}`, status: 'needs_response' }) }),
      expect.objectContaining({ type: 'charge.dispute.closed', kind: 'dispute_closed', amountCents: 2500, dispute: expect.objectContaining({ id: `dp_${pi}`, status: 'lost' }) }),
    ])
    expectNoPayload(lines)
  })

  test('a bank payment that bounced, and a session that expired', async () => {
    const { t, post, timeline } = setup()
    const bank = await t.action(api.shop.buy, { processor: 'stripe', method: 'ach', refId: 'bank' })
    const sessionId = (await t.query(api.shop.status, { id: bank.checkoutId }))!.processorCheckoutId!
    await post('/stripe/webhook', await stripe.pay(sessionId))
    await post('/stripe/webhook', await stripe.settleBank(sessionId, false))
    expect((await timeline({ type: 'offering', id: 'bank' }))[0].entries.map((e) => [e.type, e.kind])).toEqual([
      ['checkout.session.completed', 'pending'],
      ['checkout.session.async_payment_failed', 'failed'],
    ])
    const gone = await t.action(api.shop.buy, { processor: 'stripe', method: 'card', refId: 'gone' })
    await post('/stripe/webhook', await stripe.expire((await t.query(api.shop.status, { id: gone.checkoutId }))!.processorCheckoutId!))
    expect((await timeline({ type: 'offering', id: 'gone' }))[0]).toMatchObject({ status: 'abandoned', dashboardUrl: null, entries: [{ kind: 'expired' }] })
  })
})

describe('PayPal', () => {
  test('paid: approved, then the capture completed with PayPal’s fee, and a link to the payment on PayPal', async () => {
    const { post, status, timeline, paypalCheckout } = setup()
    const { checkoutId, orderId } = await paypalCheckout()
    await post('/paypal/webhook', pp.approve(orderId))
    vi.setSystemTime(Date.now() + 60_000)
    await post('/paypal/webhook', pp.captureEvent(orderId))
    const capture = (await status(checkoutId)).paymentRef!
    const lines = await timeline()
    expect(lines).toEqual([
      expect.objectContaining({
        checkoutId,
        processor: 'paypal',
        paymentRef: capture,
        dashboardUrl: `https://www.sandbox.paypal.com/activity/payment/${capture}`,
        entries: [
          expect.objectContaining({ type: 'CHECKOUT.ORDER.APPROVED', kind: 'approved', amountCents: 2500 }),
          expect.objectContaining({ type: 'PAYMENT.CAPTURE.COMPLETED', kind: 'paid', amountCents: 2500, feeCents: 103 }),
        ],
      }),
    ])
    expectNoPayload(lines)
  })

  test('failed: a declined capture keeps the processor’s response code', async () => {
    const { post, timeline, paypalCheckout } = setup()
    const { checkoutId, orderId } = await paypalCheckout()
    await post(
      '/paypal/webhook',
      pp.event('PAYMENT.CAPTURE.DECLINED', {
        custom_id: `test:${checkoutId}`,
        processor_response: { response_code: '5120' },
        supplementary_data: { related_ids: { order_id: orderId } },
      }),
    )
    const lines = await timeline()
    expect(lines[0].entries).toEqual([expect.objectContaining({ type: 'PAYMENT.CAPTURE.DECLINED', kind: 'failed', amountCents: 5000, declineCode: '5120' })])
    expectNoPayload(lines)
  })

  test('refunded and disputed: the refund’s id and amount; the dispute opened and resolved', async () => {
    const { post, status, timeline, paypalCheckout } = setup()
    const { checkoutId, orderId } = await paypalCheckout()
    await post('/paypal/webhook', pp.approve(orderId))
    const capture = (await status(checkoutId)).paymentRef!
    const { refund, hook } = pp.refundInDashboard(capture, 700)
    await post('/paypal/webhook', await hook)
    await post('/paypal/webhook', await pp.dispute(capture, 'CREATED'))
    await post('/paypal/webhook', await pp.dispute(capture, 'RESOLVED'))
    const lines = await timeline()
    expect(lines[0].entries.map((e) => e.kind)).toEqual(['approved', 'refunded', 'disputed', 'dispute_closed'])
    expect(lines[0].entries[1]).toMatchObject({ type: 'PAYMENT.CAPTURE.REFUNDED', refundId: refund.id, amountCents: 700 })
    expect(lines[0].entries[2]).toMatchObject({ type: 'CUSTOMER.DISPUTE.CREATED', amountCents: 1000, dispute: { id: `PP-D-${capture}`, status: 'OPEN' } })
    expect(lines[0].entries[3]).toMatchObject({ type: 'CUSTOMER.DISPUTE.RESOLVED', dispute: { id: `PP-D-${capture}`, status: 'RESOLVED' } })
    expectNoPayload(lines)
  })
})

describe('reading and keeping', () => {
  test('one thing’s checkouts, newest first, each with its own entries; another thing’s are left out', async () => {
    const { t, post, status, timeline } = setup()
    const first = await t.action(api.shop.buy, { processor: 'stripe', method: 'card' })
    await post('/stripe/webhook', await stripe.expire((await status(first.checkoutId)).processorCheckoutId!))
    vi.setSystemTime(Date.now() + 60_000)
    const second = await t.action(api.shop.buy, { processor: 'stripe', method: 'card' })
    await post('/stripe/webhook', await stripe.pay((await status(second.checkoutId)).processorCheckoutId!))
    const other = await t.action(api.shop.buy, { processor: 'stripe', method: 'card', refId: 'o2' })
    await post('/stripe/webhook', await stripe.pay((await status(other.checkoutId)).processorCheckoutId!))
    const lines = await timeline()
    expect(lines.map((c) => [c.checkoutId, c.entries.map((e) => e.kind)])).toEqual([
      [second.checkoutId, ['paid']],
      [first.checkoutId, ['expired']],
    ])
  })

  test('a checkout given up on goes with its timeline at the nightly cleanup; a paid one keeps it', async () => {
    const { t, post, status, timeline } = setup()
    const gone = await t.action(api.shop.buy, { processor: 'stripe', method: 'card', refId: 'gone' })
    await post('/stripe/webhook', await stripe.expire((await status(gone.checkoutId)).processorCheckoutId!))
    const kept = await t.action(api.shop.buy, { processor: 'stripe', method: 'card', refId: 'kept' })
    await post('/stripe/webhook', await stripe.pay((await status(kept.checkoutId)).processorCheckoutId!))
    await t.run(async (ctx) => await ctx.runMutation(app.components.payments.maintenance.cleanup, { now: Date.now() + 365 * DAY }))
    expect(await timeline({ type: 'offering', id: 'gone' })).toEqual([])
    expect((await timeline({ type: 'offering', id: 'kept' }))[0].entries.map((e) => e.kind)).toEqual(['paid'])
  })
})
