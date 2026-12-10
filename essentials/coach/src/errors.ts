/**
 * The text to show for a failed action. The server words its own refusals in the person's
 * language; input errors (`invalid`) and anything unexpected show the translated fallback.
 */
export function errorText(err: unknown, fallback: string): string {
  const e = err as { code?: unknown; message?: unknown } | null
  if (!e || typeof e !== 'object' || e.code === 'invalid' || typeof e.message !== 'string' || !e.message) return fallback
  return e.message
}

export function errorCode(err: unknown): string | null {
  const e = err as { code?: unknown } | null
  return typeof e?.code === 'string' ? e.code : null
}
