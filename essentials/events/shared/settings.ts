/** The shared mailboxes the app noted, one per line as "name: address, address". */
export function parseSenders(text: string | null | undefined): Array<{ name: string; addresses: string[] }> {
  return (text ?? '')
    .split('\n')
    .map((line) => {
      const at = line.lastIndexOf(': ')
      return at < 0 ? null : { name: line.slice(0, at).trim(), addresses: line.slice(at + 2).split(',').map((a) => a.trim()).filter(Boolean) }
    })
    .filter((m): m is { name: string; addresses: string[] } => !!m && m.addresses.length > 0)
}

export function siteBase(value: string) {
  try {
    const url = new URL(value.trim())
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url
  } catch {
    // A malformed setting must not prevent the editor from opening.
  }
  return null
}

export function publicEventUrl(siteUrl: string | null | undefined, base: string, slug: string): string {
  const path = `e/${encodeURIComponent(slug)}`
  const url = siteUrl && siteBase(siteUrl)
  if (!url) return new URL(path, base).href
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${path}`
  return url.href
}
