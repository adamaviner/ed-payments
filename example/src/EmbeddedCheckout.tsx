// Paying for an item on the app's own page. The app starts the checkout (shop.buyHere) when the buyer
// presses Continue, then shows PayPal's buttons or Stripe's embedded Checkout for it, whichever processor the
// server's quote chose. Either ends on /items/:id/thanks (CheckoutReturn.tsx), as a redirect would. If the
// processor's script doesn't load, the same purchase is started as a redirect (shop.buy). Each press starts
// once (a second click while it starts does nothing), and a refusal is said in the server's words.
import type { StartedEmbedded } from '@earthdance/payments'
import { PaypalButtons, payerMessage, StripeEmbeddedCheckout } from '@earthdance/payments/react'
import { useAction } from 'convex/react'
import { useRef, useState } from 'react'
import { api } from '../convex/_generated/api.js'

/** The app's Stripe publishable key, from its build (the same account as STRIPE_SECRET_KEY). */
const STRIPE_PUBLISHABLE_KEY = 'pk_test_example'

/** Runs one start at a time (a ref, so two clicks in one tick start once), keeping what went wrong to say. */
function useStart() {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (fn: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(payerMessage(err, 'The payment couldn’t be started. Please try again.'))
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return { busy, error, run }
}

export function EmbeddedCheckout({ itemId, email, card }: { itemId: string; email: string; card: boolean }) {
  const buyHere = useAction(api.shop.buyHere)
  const buy = useAction(api.shop.buy)
  const [started, setStarted] = useState<StartedEmbedded | null>(null)
  const { busy, error, run } = useStart()
  const redirect = () =>
    void run(async () => {
      const { redirectUrl } = await buy({ itemId, email, card })
      window.location.assign(redirectUrl)
    })

  if (!started) {
    return (
      <div>
        <button disabled={busy} onClick={() => void run(async () => setStarted(await buyHere({ itemId, email, card })))}>
          {busy ? 'Starting…' : 'Continue'}
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    )
  }
  const { embedded } = started
  return (
    <div>
      {embedded.processor === 'paypal' ? (
        <PaypalButtons payment={embedded} completeReturn={api.payments.completeReturn} onFallback={redirect} />
      ) : (
        <StripeEmbeddedCheckout payment={embedded} publishableKey={STRIPE_PUBLISHABLE_KEY} onFallback={redirect} />
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
