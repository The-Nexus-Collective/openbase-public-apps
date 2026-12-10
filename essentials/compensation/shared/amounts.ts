/**
 * Amounts typed and shown in the reader's language: the SDK's text field has no money input, and a native number
 * field shows neither the thousands separator nor, in a browser of another language, the reader's decimal mark.
 */

/** An amount with two decimals as the reader's language writes it, e.g. 3.900,00 in German. */
export function amountText(amount: string | number, locale: string): string {
  const n = Number(amount)
  return Number.isFinite(n) ? new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) : ''
}

/** A number typed in the reader's language as a plain decimal ("3900.5"), or null when it is none. Group marks are dropped. */
export function readNumber(text: string, locale: string): string | null {
  const parts = new Intl.NumberFormat(locale).formatToParts(11111.1)
  const group = parts.find((p) => p.type === 'group')?.value ?? ','
  const decimal = parts.find((p) => p.type === 'decimal')?.value ?? '.'
  let s = text.trim().replace(/[\s  ']/g, '')
  if (!s) return null
  s = s.split(group).join('')
  if (decimal !== '.') s = s.replace(decimal, '.')
  return /^-?\d+(\.\d+)?$/.test(s) ? s : null
}

/** The short symbol of a currency in the reader's language (€, zł, kr), or null when it has none shorter than its code. */
export function currencySymbol(currency: string, locale: string): string | null {
  if (!/^[A-Z]{3}$/.test(currency)) return null
  const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).formatToParts(1).find((p) => p.type === 'currency')?.value ?? null
  return symbol && symbol.length <= 2 ? symbol : null
}
