// Joining a monthly membership on the app's own page (membership.start): the first payment also saves
// how the member pays. A bank account or Stripe card: Stripe's embedded Checkout, which says the
// method is saved (and shows a bank account's mandate). PayPal: its own button alone. A card that went
// to PayPal: PayPal's Card Fields. The press starts once (a second click while it starts does nothing),
// and a refusal is said in the server's words (payerMessage shows only a ConvexError's).
import type { StartedEmbedded } from '@earthdance/payments'
import { PaypalButtons, PaypalCardPayment, payerMessage, StripeEmbeddedCheckout } from '@earthdance/payments/react'
import { useAction } from 'convex/react'
import { useRef, useState } from 'react'
import { api } from '../convex/_generated/api.js'

const STRIPE_PUBLISHABLE_KEY = 'pk_test_example'

export function Membership({ email, how }: { email: string; how: 'card' | 'bank' | 'paypal' }) {
  const start = useAction(api.membership.start)
  const [started, setStarted] = useState<StartedEmbedded | null>(null)
  const starting = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const join = async () => {
    if (starting.current) return
    starting.current = true
    setBusy(true)
    setError(null)
    try {
      const s = await start({ email, how })
      if ('embedded' in s) setStarted({ checkoutId: s.checkoutId, embedded: s.embedded })
      else window.location.assign(s.redirectUrl)
    } catch (err) {
      setError(payerMessage(err, 'Joining couldn’t be started. Please try again.'))
    } finally {
      starting.current = false
      setBusy(false)
    }
  }
  if (!started) {
    return (
      <div>
        <button disabled={busy} onClick={() => void join()}>
          {busy ? 'Starting…' : 'Join for $15 a month'}
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    )
  }
  const { embedded } = started
  if (embedded.processor === 'stripe') return <StripeEmbeddedCheckout payment={embedded} publishableKey={STRIPE_PUBLISHABLE_KEY} />
  return embedded.only === 'card' ? (
    <PaypalCardPayment payment={embedded} completeReturn={api.payments.completeReturn} submitLabel="Pay $15 and join" note="Charged every month until you cancel." />
  ) : (
    <PaypalButtons payment={embedded} completeReturn={api.payments.completeReturn} />
  )
}
