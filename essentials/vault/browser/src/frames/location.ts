export type FrameScheme = 'light' | 'dark'

export const frameUrl = (pageUrl: string, token: string, scheme?: FrameScheme) =>
  `${pageUrl}#${token}${scheme ? `/${scheme}` : ''}`

export function frameIdentity(hash: string): { token: string; scheme: FrameScheme } {
  const match = /^(.*)\/(light|dark)$/.exec(hash.slice(1))
  return { token: match?.[1] ?? hash.slice(1), scheme: match?.[2] === 'dark' ? 'dark' : 'light' }
}

export const hasFrameUrl = (url: string | undefined, pageUrl: string, token: string) =>
  url === frameUrl(pageUrl, token) || url === frameUrl(pageUrl, token, 'light') || url === frameUrl(pageUrl, token, 'dark')
