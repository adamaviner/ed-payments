// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { CheckoutVerifying } from './CheckoutVerifying.js'
import type { Verification } from '../client/index.js'
import type { CompleteReturnRef } from './types.js'
import { checkoutReturnToken, useCheckoutReturn } from './useCheckoutReturn.js'

type Answer = { status: string; purpose: string; ref: { type: string; id: string }; verification?: Verification } | null
const completeReturn = vi.fn<(a: { processor: string; token: string }) => Promise<Answer>>()

vi.mock('convex/react', () => ({ useAction: () => completeReturn }))

const ref = 'payments:completeReturn' as unknown as CompleteReturnRef
const paid: Answer = { status: 'paid', purpose: 'order', ref: { type: 'order', id: 'o1' } }

afterEach(() => {
  cleanup()
  completeReturn.mockReset()
})

/** A promise the test settles when it wants, so a call can be in flight across renders. */
function later<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('asks once under StrictMode, whose effects run twice', async () => {
  completeReturn.mockResolvedValue(paid)
  const { result } = renderHook(() => useCheckoutReturn(ref, { processor: 'stripe', token: 'cs_strict' }), { wrapper: StrictMode })
  expect(result.current.state).toBe('checking')
  await waitFor(() => expect(result.current.state).toBe('paid'))
  expect(completeReturn).toHaveBeenCalledTimes(1)
  expect(completeReturn).toHaveBeenCalledWith({ processor: 'stripe', token: 'cs_strict' })
  expect(result.current).toMatchObject({ purpose: 'order', ref: { type: 'order', id: 'o1' } })
})

test('two mounts of the same return while the call is in flight share it', async () => {
  const call = later<Answer>()
  completeReturn.mockReturnValue(call.promise)
  const a = renderHook(() => useCheckoutReturn(ref, { processor: 'paypal', token: 'PP-1' }))
  const b = renderHook(() => useCheckoutReturn(ref, { processor: 'paypal', token: 'PP-1' }))
  await act(async () => call.resolve({ ...paid, status: 'processing' }))
  expect(a.result.current.state).toBe('processing')
  expect(b.result.current.state).toBe('processing')
  expect(completeReturn).toHaveBeenCalledTimes(1)
})

test('re-rendering after the answer does not ask again', async () => {
  completeReturn.mockResolvedValue(paid)
  const { result, rerender } = renderHook(() => useCheckoutReturn(ref, { processor: 'stripe', token: 'cs_rerender' }))
  await waitFor(() => expect(result.current.state).toBe('paid'))
  rerender()
  rerender()
  expect(completeReturn).toHaveBeenCalledTimes(1)
})

test('no token in the address: an error, and nothing is asked', () => {
  const { result } = renderHook(() => useCheckoutReturn(ref, { processor: 'stripe', token: null }))
  expect(result.current).toMatchObject({ state: 'error', reason: 'no_token' })
  expect(completeReturn).not.toHaveBeenCalled()
})

test('maps every checkout status to a state', async () => {
  const cases: [string | null, string][] = [
    ['refund_needed', 'refund_needed'],
    ['failed', 'failed'],
    ['abandoned', 'cancelled'],
    ['pending', 'cancelled'],
    [null, 'error'],
  ]
  for (const [status, state] of cases) {
    completeReturn.mockResolvedValueOnce(status ? { ...paid, status } : null)
    const { result } = renderHook(() => useCheckoutReturn(ref, { processor: 'stripe', token: `cs_${status}` }))
    await waitFor(() => expect(result.current.state).toBe(state))
  }
  expect(completeReturn).toHaveBeenCalledTimes(cases.length)
})

test('verifying: a bank payment waiting for its payer to confirm two small deposits comes with Stripe’s link and dates', async () => {
  const verification = { url: 'https://payments.stripe.com/microdeposit/pacs_1', arrivesAt: Date.UTC(2026, 11, 4, 17), deadline: Date.UTC(2026, 11, 13, 17) }
  completeReturn.mockResolvedValue({ ...paid, status: 'verifying', verification })
  const { result } = renderHook(() => useCheckoutReturn(ref, { processor: 'stripe', token: 'pi_verifying' }))
  await waitFor(() => expect(result.current.state).toBe('verifying'))
  expect(result.current).toMatchObject({ verification, purpose: 'order', ref: { id: 'o1' } })
})

test('CheckoutVerifying says what to do with Stripe’s link and the deadline, in the app’s words when it gives them', () => {
  const verification = { url: 'https://payments.stripe.com/microdeposit/pacs_1', arrivesAt: Date.UTC(2026, 11, 4, 17), deadline: Date.UTC(2026, 11, 13, 17) }
  const shown = render(<CheckoutVerifying verification={verification} />)
  expect(shown.getByRole('heading').textContent).toBe('Waiting for bank check')
  expect(shown.container.textContent).toContain('Confirm the two small deposits in your bank account')
  expect(shown.container.textContent).toContain('December 13')
  expect(shown.getByRole('link').getAttribute('href')).toBe(verification.url)
  cleanup()
  const reworded = render(<CheckoutVerifying verification={{ ...verification }} words={{ heading: 'Almost there', link: 'Go to Stripe' }} />)
  expect(reworded.getByRole('heading').textContent).toBe('Almost there')
  expect(reworded.getByRole('link').textContent).toBe('Go to Stripe')
})

test('a failed call is an error that retry asks again', async () => {
  completeReturn.mockRejectedValueOnce(new Error('Too many tries')).mockResolvedValueOnce(paid)
  const { result } = renderHook(() => useCheckoutReturn(ref, { processor: 'stripe', token: 'cs_retry' }))
  await waitFor(() => expect(result.current).toMatchObject({ state: 'error', reason: 'request_failed' }))
  act(() => result.current.retry())
  expect(result.current.state).toBe('checking')
  await waitFor(() => expect(result.current.state).toBe('paid'))
  expect(completeReturn).toHaveBeenCalledTimes(2)
})

test('retry while another mount’s call for the same return is in flight joins it rather than asking again', async () => {
  const second = later<Answer>()
  completeReturn.mockRejectedValueOnce(new Error('Network down')).mockReturnValueOnce(second.promise)
  const a = renderHook(() => useCheckoutReturn(ref, { processor: 'paypal', token: 'PP-2' }))
  await waitFor(() => expect(a.result.current).toMatchObject({ state: 'error', reason: 'request_failed' }))
  const b = renderHook(() => useCheckoutReturn(ref, { processor: 'paypal', token: 'PP-2' }))
  act(() => a.result.current.retry())
  expect(a.result.current.state).toBe('checking')
  await act(async () => second.resolve(paid))
  expect(a.result.current.state).toBe('paid')
  expect(b.result.current.state).toBe('paid')
  expect(completeReturn).toHaveBeenCalledTimes(2)
})

test('checkoutReturnToken: Stripe’s session_id or payment_intent, PayPal’s token, else null', () => {
  expect(checkoutReturnToken('?session_id=cs_1')).toEqual({ processor: 'stripe', token: 'cs_1' })
  expect(checkoutReturnToken('?payment_intent=pi_1&payment_intent_client_secret=pi_1_secret_x&redirect_status=succeeded')).toEqual({ processor: 'stripe', token: 'pi_1' })
  expect(checkoutReturnToken(new URLSearchParams({ token: 'ORDER1', PayerID: 'P' }))).toEqual({ processor: 'paypal', token: 'ORDER1' })
  expect(checkoutReturnToken('?setup_intent_client_secret=seti_1_secret_x')).toBeNull()
  expect(checkoutReturnToken('')).toBeNull()
})
