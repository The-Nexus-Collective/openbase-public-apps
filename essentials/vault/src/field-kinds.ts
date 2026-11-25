export type Warning = 'cardDigits' | 'cardCheck' | 'cvv' | 'pin' | 'expiry' | 'iban' | 'date' | 'email' | 'phone'

const DIGITS = /^\d+$/

export function cardDigits(value: string): string | null {
  const digits = value.replace(/[\s-]/g, '')
  return DIGITS.test(digits) ? digits : null
}

export function luhn(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return sum % 10 === 0
}

const within = (digits: string, length: number, low: number, high: number) => { const n = Number(digits.slice(0, length)); return digits.length >= length && n >= low && n <= high }

export function cardBrand(value: string): string | null {
  const d = cardDigits(value)
  if (!d) return null
  if (within(d, 2, 34, 34) || within(d, 2, 37, 37)) return 'American Express'
  if (d.startsWith('4')) return 'Visa'
  if (within(d, 2, 51, 55) || within(d, 4, 2221, 2720)) return 'Mastercard'
  if (d.startsWith('6011') || d.startsWith('65') || within(d, 3, 644, 649)) return 'Discover'
  if (within(d, 4, 3528, 3589)) return 'JCB'
  if (within(d, 2, 36, 36) || within(d, 2, 38, 39) || within(d, 3, 300, 305)) return 'Diners Club'
  if (d.startsWith('62')) return 'UnionPay'
  if (d.startsWith('50') || within(d, 2, 56, 58) || d.startsWith('63') || d.startsWith('67')) return 'Maestro'
  return null
}

function groups(digits: string): string {
  const brand = cardBrand(digits)
  const sizes = brand === 'American Express' && digits.length === 15 ? [4, 6, 5] : brand === 'Diners Club' && digits.length === 14 ? [4, 6, 4] : []
  const parts: string[] = []
  let at = 0
  for (const size of sizes) { parts.push(digits.slice(at, at + size)); at += size }
  for (; at < digits.length; at += 4) parts.push(digits.slice(at, at + 4))
  return parts.join(' ')
}

export function parseExpiry(value: string): { month: number; year: number } | null {
  const text = value.trim()
  const mark = text.search(/[/.-]/)
  const split = mark >= 0 ? mark : text.search(/\s/)
  const [month, year] = split >= 0 ? [text.slice(0, split).trim(), text.slice(split + 1).trim()] : text.length === 4 || text.length === 6 ? [text.slice(0, 2), text.slice(2)] : ['', '']
  if (!/^\d{1,2}$/.test(month) || !/^(\d{2}|\d{4})$/.test(year)) return null
  const m = Number(month)
  if (m < 1 || m > 12) return null
  return { month: m, year: year.length === 2 ? 2000 + Number(year) : Number(year) }
}

function ibanText(value: string): string | null {
  const text = value.replace(/\s/g, '').toUpperCase()
  return /^[A-Z0-9]+$/.test(text) ? text : null
}

export function ibanValid(value: string): boolean {
  const text = ibanText(value)
  if (!text || text.length < 15 || text.length > 34 || !/^[A-Z]{2}\d{2}/.test(text)) return false
  let rest = 0
  for (const c of text.slice(4) + text.slice(0, 4)) {
    const n = parseInt(c, 36)
    rest = (n < 10 ? rest * 10 + n : rest * 100 + n) % 97
  }
  return rest === 1
}

export function dateValid(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1]!
}

export function emailValid(value: string): boolean {
  const at = value.indexOf('@')
  if (at < 1 || /\s/.test(value)) return false
  const domain = value.slice(at + 1).split('.')
  return !value.slice(at + 1).includes('@') && domain.length >= 2 && domain.every(Boolean)
}

export function phoneValid(value: string): boolean {
  return (value.match(/\d/g) ?? []).length >= 3 && [...value].every((c, i) => /[\d\s()./-]/.test(c) || (c === '+' && i === 0))
}

export function localDate(value: string, locale: string): string {
  return dateValid(value) ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`)) : value
}

export function displayed(kind: string | undefined, value: string): string {
  if (kind === 'cardNumber') { const d = cardDigits(value); return d ? groups(d) : value }
  if (kind === 'iban') { const text = ibanText(value); return text ? text.match(/.{1,4}/g)!.join(' ') : value }
  if (kind === 'expiry' && /^\d{2}\/\d{4}$/.test(value)) return `${value.slice(0, 3)}${value.slice(5)}`
  return value
}

export function stored(kind: string | undefined, value: string): string {
  if (kind === 'cardNumber' || kind === 'iban') return value.replace(/\s/g, '')
  if (kind === 'expiry') { const e = parseExpiry(value); return e ? `${String(e.month).padStart(2, '0')}/${e.year}` : value }
  return value
}

export function warning(kind: string | undefined, value: string): Warning | null {
  const text = value.trim()
  if (!text) return null
  if (kind === 'cardNumber') { const d = cardDigits(text); return !d ? 'cardDigits' : d.length < 12 || d.length > 19 || !luhn(d) ? 'cardCheck' : null }
  if (kind === 'cvv') return /^\d{3,4}$/.test(text) ? null : 'cvv'
  if (kind === 'pin') return DIGITS.test(text) ? null : 'pin'
  if (kind === 'expiry') return parseExpiry(text) ? null : 'expiry'
  if (kind === 'iban') return ibanValid(text) ? null : 'iban'
  if (kind === 'date') return dateValid(text) ? null : 'date'
  if (kind === 'email') return emailValid(text) ? null : 'email'
  if (kind === 'phone') return phoneValid(text) ? null : 'phone'
  return null
}
