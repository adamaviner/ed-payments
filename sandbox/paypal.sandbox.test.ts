// Real calls to the PayPal sandbox with the library's own wire code: a token, an order made and read
// (and the same one back for the same request id), a capture before approval refused, the signature
// check answering FAILURE for a made-up signature, Transaction Search, and the webhook CLI (its
// sandbox webhook removed again). Also on-page payments through the whole library (its test app):
// the order made at the press, the card put on it here as Card Fields would, a declined card and the next press. Run by `npm run test:sandbox`, only with sandbox keys.
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { paypalWebhook } from '../src/cli/webhooks.js'
import {
  PAYPAL_EVENTS,
  PAYPAL_SANDBOX_API,
  ProcessorError,
  approveUrl,
  captureFee,
  orderCapture,
  paymentTokenLabel,
  paypal,
  paypalCall,
  paypalToken,
  searchTransactions,
  verifyPaypalWebhook,
  type PaypalSetupToken,
} from '../src/core/index.js'
import { keyDiff } from '../src/testing/drift.js'
import { fixture, paypalObjectFixtures } from '../src/testing/fixtures.js'
import { api, cardSource, endSandbox, harness, paypalAs, run as appRun, useSandbox } from './harness.js'

const keys = { clientId: process.env.SANDBOX_PAYPAL_CLIENT_ID ?? '', clientSecret: process.env.SANDBOX_PAYPAL_CLIENT_SECRET ?? '', apiBase: PAYPAL_SANDBOX_API }
if (!keys.clientId || !keys.clientSecret) throw new Error('The sandbox suite needs PayPal sandbox keys.')
const o = { fetch: (input: string, init?: RequestInit) => fetch(input, init) }
const run = Date.now().toString(36)
/** What PayPal knows about a card's BIN depends on the card (the fixtures' is another test card). */
const BIN_FIELDS = ['.payment_source.card.bin_details', '.payment_source.card.available_networks']

async function call() {
  const { token } = await paypalToken(keys, Date.now(), o)
  return { apiBase: keys.apiBase, token, fetch: o.fetch }
}

describe('orders', () => {
  test('made, made again under the same request id (the same order), read, and not captured before approval', async () => {
    const c = await call()
    const input = { customId: `sandbox:${run}`, description: 'Sandbox', amountCents: 2500, returnUrl: 'https://example.org/ok', cancelUrl: 'https://example.org/no' }
    const order = await paypal.createOrder(c, input, `sb-${run}`)
    expect(order.status).toBe('PAYER_ACTION_REQUIRED')
    expect(approveUrl(order)).toMatch(/^https:\/\/www\.sandbox\.paypal\.com\//)
    expect((await paypal.createOrder(c, input, `sb-${run}`)).id).toBe(order.id)
    const read = await paypal.getOrder(c, order.id)
    expect(read.purchase_units?.[0]?.custom_id).toBe(`sandbox:${run}`)
    // The fixture's order was made with a brand name and an invoice id; this one has neither.
    expect(keyDiff(read, fixture(paypalObjectFixtures.orderUnapproved), { ignore: ['.purchase_units[n].payee.display_data', '.purchase_units[n].invoice_id'] })).toEqual([])
    await expect(paypal.captureOrder(c, order.id, `sb-cap-${run}`)).rejects.toMatchObject({ status: 422, code: 'ORDER_NOT_APPROVED' })
  })

  test('a card declined at the capture: 201 with the order COMPLETED and its capture DECLINED; the order then takes no other card, declines again, and reads as CREATED', async () => {
    const c = await call()
    const input = { customId: `sandbox:${run}-d`, description: 'Sandbox', amountCents: 2500, returnUrl: 'https://example.org/ok', cancelUrl: 'https://example.org/no', embedded: true }
    const order = await paypal.createOrder(c, input, `sb-${run}-d`)
    const card = (name: string) => ({ payment_source: { card: { number: '4111111111111111', expiry: '2030-12', name, security_code: '123' } } })
    await paypalCall(c.apiBase, c.token, 'POST', `/v2/checkout/orders/${order.id}/confirm-payment-source`, card('CCREJECT-REFUSED'), o)
    const captured = await paypal.captureOrder(c, order.id, `sb-cap-d-${run}`)
    expect([captured.status, orderCapture(captured)?.status]).toEqual(['COMPLETED', 'DECLINED'])
    expect(keyDiff(captured, fixture(paypalObjectFixtures.orderCardCaptureDeclined), { ignore: BIN_FIELDS })).toEqual([])
    await expect(paypalCall(c.apiBase, c.token, 'POST', `/v2/checkout/orders/${order.id}/confirm-payment-source`, card('Sandbox Donor'), o)).rejects.toMatchObject({
      status: 422,
      code: 'ORDER_ALREADY_CAPTURED',
    })
    expect(orderCapture(await paypal.captureOrder(c, order.id, `sb-cap-d2-${run}`))?.status).toBe('DECLINED')
    expect((await paypal.getOrder(c, order.id)).status).toBe('CREATED')
  })

  test('an order for the buttons (no payment_source) is made and waits for the buyer', async () => {
    const c = await call()
    const input = {
      customId: `sandbox:${run}-b`,
      description: 'Sandbox',
      amountCents: 2500,
      returnUrl: 'https://example.org/ok',
      cancelUrl: 'https://example.org/no',
      brandName: 'Sandbox',
      embedded: true,
    }
    const order = await paypal.createOrder(c, input, `sb-${run}-b`)
    expect(order.status).toBe('CREATED')
    expect((await paypal.getOrder(c, order.id)).purchase_units?.[0]?.custom_id).toBe(`sandbox:${run}-b`)
  })
})

test('the signature check asks PayPal and gets FAILURE for a made-up signature', async () => {
  const c = await call()
  const headers = new Headers({
    'paypal-auth-algo': 'SHA256withRSA',
    'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-360caa42-fca2a594-a5cafa77',
    'paypal-transmission-id': `sb-${run}`,
    'paypal-transmission-sig': 'bm90IGEgc2lnbmF0dXJl',
    'paypal-transmission-time': new Date().toISOString(),
  })
  const body = JSON.stringify({ id: `WH-${run}`, event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: {} })
  expect(await verifyPaypalWebhook({ ...keys, webhookId: process.env.SANDBOX_PAYPAL_WEBHOOK_ID || 'SANDBOXMADEUP0000' }, c.token, headers, body, o)).toBe(false)
})

test('a webhook id that isn’t letters and digits gets 400 INVALID_REQUEST naming /webhook_id, not FAILURE (fakePaypal’s malformedWebhookId)', async () => {
  const c = await call()
  const headers = new Headers({
    'paypal-auth-algo': 'SHA256withRSA',
    'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-360caa42-fca2a594-a5cafa77',
    'paypal-transmission-id': `sb-${run}-typo`,
    'paypal-transmission-sig': 'bm90IGEgc2lnbmF0dXJl',
    'paypal-transmission-time': new Date().toISOString(),
  })
  const body = JSON.stringify({ id: `WH-${run}`, event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: {} })
  const err = await verifyPaypalWebhook({ ...keys, webhookId: 'WH-SANDBOX-TYPO' }, c.token, headers, body, o).catch((e: unknown) => e)
  expect(err).toBeInstanceOf(ProcessorError)
  expect(err).toMatchObject({ status: 400, code: 'must match "^[a-zA-Z0-9]+$"', message: expect.stringMatching(/\/webhook_id/) })
})

test('Transaction Search answers, or refuses with 403 when the app lacks it', async () => {
  const c = await call()
  try {
    const res = await searchTransactions(c, { start: Date.now() - 24 * 60 * 60_000, end: Date.now() - 60_000, page: 1 })
    expect(res.totalPages).toBeGreaterThanOrEqual(0)
    const raw = (await (
      await fetch(`${c.apiBase}/v1/reporting/transactions?start_date=${new Date(Date.now() - 30 * 86_400_000).toISOString()}&end_date=${new Date().toISOString()}&fields=all&page_size=2`, {
        headers: { Authorization: `Bearer ${c.token}` },
      })
    ).json()) as unknown
    expect(keyDiff({ ...(raw as object), transaction_details: [] }, { ...fixture(paypalObjectFixtures.transactionSearch), transaction_details: [] })).toEqual([])
  } catch (err) {
    if (!(err instanceof ProcessorError) || err.status !== 403) throw err
    console.info('test:sandbox: Transaction Search isn’t enabled on this PayPal app (403); the comparison skips that direction.')
  }
})

test('the webhook CLI creates the sandbox webhook with the library’s events, leaves it, and removes it', async () => {
  const url = `https://example.org/ed-payments-sandbox-${run}/paypal/webhook`
  const made = await paypalWebhook(keys, { url, fetch: o.fetch })
  try {
    expect(made.action).toBe('created')
    const c = await call()
    const list = await paypal.listWebhooks(c)
    expect(keyDiff({ ...list, webhooks: [] }, { ...fixture(paypalObjectFixtures.webhooksList), webhooks: [] })).toEqual([])
    const w = (list.webhooks ?? []).find((x) => x.url === url)
    expect(w?.event_types.map((e) => e.name).sort()).toEqual([...PAYPAL_EVENTS].sort())
    expect(keyDiff(w, fixture(paypalObjectFixtures.webhooksList).webhooks[0])).toEqual([])
    expect((await paypalWebhook(keys, { url, fetch: o.fetch })).action).toBe('unchanged')
  } finally {
    expect((await paypalWebhook(keys, { url, fetch: o.fetch, remove: true })).action).toBe('removed')
  }
})

describe('the vault', () => {
  test('setup tokens as the library asks for them: a card waits for its details, a PayPal account for the buyer to approve', async () => {
    const c = await call()
    const base = { merchantCustomerId: `sandbox.user.${run}`, description: 'Sandbox bids', returnUrl: 'https://example.org/ok', cancelUrl: 'https://example.org/no' }
    const card = await paypal.createSetupToken(c, { ...base, kind: 'card' }, `sb-setup-card-${run}`)
    expect(card.customer?.merchant_customer_id).toBe(`sandbox.user.${run}`)
    expect(card.status).not.toBe('APPROVED')
    const account = await paypal.createSetupToken(c, { ...base, kind: 'paypal', customerId: card.customer?.id }, `sb-setup-pp-${run}`)
    expect(account.status).toBe('PAYER_ACTION_REQUIRED')
    expect(account.customer?.id).toBe(card.customer?.id)
  })

  test('a card saved (its details sent here as Card Fields would), checked, charged with nobody present, and deleted', async () => {
    const c = await call()
    // Card Fields put the card on the setup token in the browser; the test sends it straight away.
    // (4111…: the sandbox started refusing 4005…, used many times on 2026-11-21, with PAYER_CANNOT_PAY.)
    // Without experience_context PayPal neither checks the card nor approves the token (CREATED).
    const setup = await paypalCall<PaypalSetupToken>(
      c.apiBase,
      c.token,
      'POST',
      '/v3/vault/setup-tokens',
      {
        customer: { merchant_customer_id: `sandbox.user.${run}` },
        payment_source: {
          card: {
            number: '4111111111111111',
            expiry: '2030-12',
            name: 'Sandbox Bidder',
            security_code: '123',
            verification_method: 'SCA_WHEN_REQUIRED',
            experience_context: { return_url: 'https://example.org/ok', cancel_url: 'https://example.org/no' },
          },
        },
      },
      { ...o, requestId: `sb-setup-${run}` },
    )
    expect(setup.status).toBe('APPROVED')
    const saved = await paypal.createPaymentToken(c, setup.id, `sb-save-${run}`)
    expect(saved.payment_source?.card?.verification_status).toBe('VERIFIED')
    expect(keyDiff(saved, fixture(paypalObjectFixtures.vaultPaymentTokenCard), { ignore: BIN_FIELDS })).toEqual([])
    expect(paymentTokenLabel(saved)).toEqual({ kind: 'card', label: 'Visa •••• 1111' })
    const input = { customId: `sandbox:${run}-v`, description: 'Sandbox bid', amountCents: 3000, kind: 'card' as const, vaultId: saved.id }
    const order = await paypal.chargeVaulted(c, input, `sb-charge-${run}`)
    expect(order.status).toBe('COMPLETED')
    expect(keyDiff(order, fixture(paypalObjectFixtures.vaultOrderCaptured), { ignore: BIN_FIELDS })).toEqual([])
    const capture = orderCapture(order)!
    expect(capture.status).toBe('COMPLETED')
    expect(captureFee(capture)).toBeGreaterThan(0)
    expect((await paypal.chargeVaulted(c, input, `sb-charge-${run}`)).id).toBe(order.id)
    await paypal.refundCapture(c, capture.id, { amountCents: 3000, customId: `sandbox:${run}-v` }, `sb-refund-${run}`)
    await paypal.deletePaymentToken(c, saved.id)
    await paypal.deletePaymentToken(c, saved.id)
  })

  test('a card whose check fails is refused when saved', async () => {
    const c = await call()
    const refused = paypalCall(
      c.apiBase,
      c.token,
      'POST',
      '/v3/vault/setup-tokens',
      {
        payment_source: {
          card: {
            number: '4005519200000004',
            expiry: '2030-12',
            name: 'CCREJECT-REFUSED',
            security_code: '123',
            verification_method: 'SCA_WHEN_REQUIRED',
            experience_context: { return_url: 'https://example.org/ok', cancel_url: 'https://example.org/no' },
          },
        },
      },
      { ...o, requestId: `sb-setup-bad-${run}` },
    )
    await expect(refused).rejects.toMatchObject({ status: 422, code: 'INVALID_PAYMENT_SOURCE' })
  })
})

describe('on-page payments through the library', () => {
  beforeAll(useSandbox)
  afterAll(endSandbox)

  test('the order is made at the press for Card Fields, a card is put on it as they would, and the return captures it', async () => {
    const { t } = harness()
    const started = await t.action(api.shop.buyOnPage, { processor: 'paypal', method: 'card', amountCents: 2500 })
    if (started.onPage.processor !== 'paypal') throw new Error('expected a PayPal on-page payment')
    expect(started.onPage).toMatchObject({ clientId: keys.clientId, returnUrl: `https://app.example.org/checkout/o1/return?token=${started.onPage.orderId}` })
    const pp = await paypalAs()
    expect(((await (await pp('GET', `/v2/checkout/orders/${started.onPage.orderId}`)).json()) as { status: string }).status).toBe('CREATED')
    expect((await pp('POST', `/v2/checkout/orders/${started.onPage.orderId}/confirm-payment-source`, cardSource(`Sandbox Donor ${appRun}`))).status).toBe(200)
    expect(await t.action(api.shop.back, { processor: 'paypal', token: started.onPage.orderId })).toEqual({ checkoutId: started.checkoutId, status: 'paid' })
    const paid = (await (await pp('GET', `/v2/checkout/orders/${started.onPage.orderId}`)).json()) as { payment_source?: { card?: { name?: string } } }
    expect(paid.payment_source?.card?.name).toBe(`Sandbox Donor ${appRun}`)
  })

  test('Card Fields without their name field (the page knows the payer): the payer’s name from the start is the paid card’s', async () => {
    const { t } = harness()
    const started = await t.action(api.shop.buyOnPage, { processor: 'paypal', method: 'card', amountCents: 2500, name: 'Ada Sandbox Lovelace' })
    if (started.onPage.processor !== 'paypal') throw new Error('expected a PayPal on-page payment')
    const pp = await paypalAs()
    const { name: _typed, ...card } = cardSource('').payment_source.card
    expect((await pp('POST', `/v2/checkout/orders/${started.onPage.orderId}/confirm-payment-source`, { payment_source: { card } })).status).toBe(200)
    expect(await t.action(api.shop.back, { processor: 'paypal', token: started.onPage.orderId })).toEqual({ checkoutId: started.checkoutId, status: 'paid' })
    const order = (await (await pp('GET', `/v2/checkout/orders/${started.onPage.orderId}`)).json()) as { payment_source?: { card?: { name?: string } } }
    expect(order.payment_source?.card?.name).toBe('Ada Sandbox Lovelace')
  })

  test('a declined card: the return says declined and re-ordered, the old order takes no other card, and the next press (replaces) pays the new order on the same checkout', async () => {
    const { t } = harness()
    const pp = await paypalAs()
    const first = await t.action(api.shop.buyOnPage, { processor: 'paypal', method: 'card', amountCents: 2500 })
    if (first.onPage.processor !== 'paypal') throw new Error('expected a PayPal on-page payment')
    const orderId = first.onPage.orderId
    expect((await pp('POST', `/v2/checkout/orders/${orderId}/confirm-payment-source`, cardSource('CCREJECT-REFUSED'))).status).toBe(200)
    expect(await t.action(api.shop.back, { processor: 'paypal', token: orderId })).toEqual({ checkoutId: first.checkoutId, status: 'pending', declined: true, reordered: true })
    const another = await pp('POST', `/v2/checkout/orders/${orderId}/confirm-payment-source`, cardSource(`Sandbox Donor ${appRun}`))
    expect([another.status, ((await another.json()) as { details: { issue: string }[] }).details[0].issue]).toEqual([422, 'ORDER_ALREADY_CAPTURED'])

    const next = await t.action(api.shop.buyOnPage, { processor: 'paypal', method: 'card', amountCents: 2500, replaces: first.checkoutId })
    if (next.onPage.processor !== 'paypal') throw new Error('expected a PayPal on-page payment')
    expect(next).toMatchObject({ checkoutId: first.checkoutId, reused: true })
    expect(next.onPage.orderId).not.toBe(orderId)
    expect((await pp('POST', `/v2/checkout/orders/${next.onPage.orderId}/confirm-payment-source`, cardSource(`Sandbox Donor ${appRun}`))).status).toBe(200)
    expect(await t.action(api.shop.back, { processor: 'paypal', token: next.onPage.orderId })).toMatchObject({ checkoutId: next.checkoutId, status: 'paid' })
    expect(await t.query(api.host.orders, {})).toHaveLength(1)
  })
})
