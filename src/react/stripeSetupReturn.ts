// The page Stripe sends a payer back to when saving a method with StripeSaveMethod needed a redirect.
import { useEffect, useState, useSyncExternalStore } from 'react'
import { loadScript, STRIPE_JS } from './embedded.js'
import { methodIdOf, stripeJs, type SetupIntent } from './stripeElements.js'

/**
 * How a save that needed a redirect ended. none: the address isn't a return from one. saved: Stripe
 * saved the method (savedMethods lists it from now on). processing: Stripe is still confirming it (some
 * bank accounts). failed: it wasn't saved. unknown: Stripe couldn't say, so the method may be saved:
 * don't invite the payer to save another before checking.
 */
export type StripeSetupReturn = { state: 'none' } | { state: 'checking' } | { state: 'saved'; paymentMethodId: string } | { state: 'processing' } | { state: 'failed' } | { state: 'unknown' }

const subscribeToHistory = (changed: () => void) => {
  window.addEventListener('popstate', changed)
  return () => window.removeEventListener('popstate', changed)
}

const setupSecretIn = (search: string) => new URLSearchParams(search).get('setup_intent_client_secret')

const setupAnswer = (si: SetupIntent | undefined): StripeSetupReturn => {
  const paymentMethodId = methodIdOf(si)
  if (si?.status === 'succeeded' && paymentMethodId) return { state: 'saved', paymentMethodId }
  if (si?.status === 'processing') return { state: 'processing' }
  return si ? { state: 'failed' } : { state: 'unknown' }
}

/**
 * For the page Stripe sends a payer back to when saving a method with StripeSaveMethod needed a
 * redirect (rare: cards and instantly verified bank accounts finish on the page). Asks Stripe how the
 * SetupIntent in the address ended. Whatever the app's onSaved was going to do with the method (place a
 * bid, say) didn't happen, since the page that would have done it is gone: say so, and let the payer
 * finish with the saved method, which the app's own savedMethods call now offers.
 *
 * Pass `search` from the app's router (e.g. Next's useSearchParams().toString()); it is followed as it
 * changes. Without it the address is read from window.location (none on the server, so a server
 * render and the first client render agree), again on back and forward.
 */
export function useStripeSetupReturn(publishableKey: string, search?: string): StripeSetupReturn {
  const addressSearch = useSyncExternalStore(
    subscribeToHistory,
    () => window.location.search,
    () => '',
  )
  const secret = setupSecretIn(search ?? addressSearch)
  const [answered, setAnswered] = useState<{ secret: string; answer: StripeSetupReturn } | null>(null)
  useEffect(() => {
    if (!secret) return undefined
    let live = true
    const settle = (answer: StripeSetupReturn) => live && setAnswered({ secret, answer })
    const ask = async () => {
      await loadScript(STRIPE_JS, 'Stripe')
      const make = stripeJs()
      if (!make) return settle({ state: 'unknown' })
      const { error, setupIntent } = await make(publishableKey).retrieveSetupIntent(secret)
      settle(error ? { state: 'unknown' } : setupAnswer(setupIntent))
    }
    ask().catch(() => settle({ state: 'unknown' }))
    return () => {
      live = false
    }
  }, [secret, publishableKey])
  if (!secret) return { state: 'none' }
  return answered?.secret === secret ? answered.answer : { state: 'checking' }
}
