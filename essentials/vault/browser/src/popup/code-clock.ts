import type { Language } from '../../../src/strings'

export const secondsRemaining = (validUntil: number, now = Date.now()) => Math.max(0, Math.ceil((validUntil - now) / 1000))

export function groupedCode(code: string): string {
  const split = Math.floor(code.length / 2)
  return `${code.slice(0, split)} ${code.slice(split)}`
}

export function remainingText(seconds: number, language: Language): string {
  return new Intl.NumberFormat(language, { style: 'unit', unit: 'second', unitDisplay: 'short' }).format(seconds)
}

/** Repaint on second boundaries without touching the service worker until expiry. */
export function watchCode(validUntil: number, tick: (expired: boolean) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule() {
    const ms = validUntil - Date.now()
    if (ms <= 0) { tick(true); return }
    timer = setTimeout(() => {
      if (Date.now() < validUntil) tick(false)
      schedule()
    }, ms % 1000 || 1000)
  }
  schedule()
  return () => clearTimeout(timer)
}
