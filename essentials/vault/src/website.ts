export function website(input: string): URL | null {
  const text = input.trim()
  if (!text || /[\u0000-\u0020\u007f\\]/u.test(text)) return null
  const declared = /^[a-z][a-z0-9+.-]*:/i.exec(text)?.[0]
  const impliedHostPort = /^(?:localhost|[^:/?#]+\.[^:/?#]+):\d+(?:[/?#]|$)/i.test(text)
  if (declared && !/^https?:\/\//i.test(text) && !impliedHostPort) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    return ['https:', 'http:'].includes(url.protocol) && url.hostname && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}
