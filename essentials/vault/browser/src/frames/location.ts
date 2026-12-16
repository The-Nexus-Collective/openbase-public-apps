export type FrameScheme = 'light' | 'dark'

export const frameUrl = (pageUrl: string, token: string, scheme?: FrameScheme) =>
  `${pageUrl}#${token}${scheme ? `/${scheme}` : ''}`

export function frameIdentity(hash: string): { token: string; scheme: FrameScheme } {
  const match = /^(.*)\/(light|dark)$/.exec(hash.slice(1))
  return { token: match?.[1] ?? hash.slice(1), scheme: match?.[2] === 'dark' ? 'dark' : 'light' }
}

export const hasFrameUrl = (url: string | undefined, pageUrl: string, token: string) =>
  url === frameUrl(pageUrl, token) || url === frameUrl(pageUrl, token, 'light') || url === frameUrl(pageUrl, token, 'dark')

export type FramePage = 'menu.html' | 'offer.html' | 'passkey.html'

const labels = {
  en: ['Vault fill options', 'Vault save prompt', 'Vault passkey prompt'],
  de: ['Vault-Ausfülloptionen', 'Vault-Speicherabfrage', 'Vault-Passkey-Abfrage'],
  pl: ['Opcje wypełniania w Vault', 'Zapisywanie w Vault', 'Klucze dostępu w Vault'],
  nb: ['Vaults utfyllingsvalg', 'Lagring i Vault', 'Tilgangsnøkler i Vault'],
} as const

export function frameLabel(page: FramePage, locale: string): { language: keyof typeof labels; title: string } {
  const preferred = locale.toLowerCase().split(/[-_]/)[0]
  const language = preferred === 'de' || preferred === 'pl' ? preferred : preferred === 'nb' || preferred === 'no' || preferred === 'nn' ? 'nb' : 'en'
  return { language, title: labels[language][page === 'menu.html' ? 0 : page === 'offer.html' ? 1 : 2] }
}

export const inlineUnlockIdPattern = /^[a-zA-Z0-9_-]{16,100}$/
export const inlineUnlockHash = (id: string) => `#inline-unlock=${id}`
export function inlineUnlockId(hash: string): string | null {
  const match = /^#inline-unlock=(.*)$/.exec(hash)?.[1]
  return match && inlineUnlockIdPattern.test(match) ? match : null
}
