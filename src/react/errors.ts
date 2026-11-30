import { ConvexError, type Value } from 'convex/values'

/** A ConvexError's words: its data when a string, else its data's message; null when it has neither. */
function convexWords(err: ConvexError<Value>): string | null {
  const data = err.data as { message?: unknown } | string | null
  if (typeof data === 'string') return data
  return typeof data?.message === 'string' ? data.message : null
}

/**
 * The sentence a payer reads under a payment button: a ConvexError's own words (the app's refusals and the library's),
 * else `fallback`. Any other error is Convex's wire text in production ("[CONVEX A(…)] [Request ID: …] Server Error") or an
 * internal sentence in dev, neither fit for a payer, so it goes to the console instead.
 */
export function payerMessage(err: unknown, fallback: string): string {
  const words = err instanceof ConvexError ? convexWords(err) : null
  if (words) return words
  console.warn('payments:', err)
  return fallback
}

/** A message fit to show an admin: the ConvexError's own message, else the Error's, else `fallback`. */
export function adminMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (err instanceof ConvexError) return convexWords(err) ?? fallback
  if (!(err instanceof Error) || !err.message) return fallback
  // Uncaught server errors arrive as "[CONVEX M(fn)] [Request ID: …] Server Error\nUncaught Error: <message>\n  at …".
  return err.message.replace(/^.*Uncaught Error:\s*/s, '').split('\n')[0] || fallback
}

/**
 * @deprecated Renamed adminMessage (for admin pages); payer pages use payerMessage.
 * remove-after: 2027-03-01 once ed-market imports adminMessage instead of errorMessage.
 */
export const errorMessage = adminMessage
