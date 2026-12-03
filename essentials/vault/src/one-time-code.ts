import { totpCode, type TotpConfig } from './crypto/totp'

export const oneTimeCode = (config: TotpConfig, now = Date.now()) => totpCode(config, now)

export function formatOneTimeCode({ code, remaining }: ReturnType<typeof oneTimeCode>): string {
  const split = Math.floor(code.length / 2)
  return `${code.slice(0, split)} ${code.slice(split)} · ${remaining}s`
}

/** Refresh on wall-clock second boundaries, which include every code rollover. */
export function watchCodeSeconds(refresh: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const schedule = () => {
    timer = setTimeout(() => {
      refresh()
      schedule()
    }, 1000 - Date.now() % 1000)
  }
  schedule()
  return () => clearTimeout(timer)
}
