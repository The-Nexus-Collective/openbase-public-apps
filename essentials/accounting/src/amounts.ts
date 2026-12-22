import { decimal, units } from '../shared/accounting'

export function display(value: string, locale: string) {
  const magnitude = value.replace(/^-/, '')
  const [whole, fraction = ''] = magnitude.split('.')
  const format = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const parts = format.formatToParts(BigInt(whole!))
  return (
    (value.startsWith('-') ? '−' : '') +
    parts.map((p) => (p.type === 'fraction' ? fraction.padEnd(2, '0') : p.value)).join('')
  )
}
export function inputUnits(value: string) {
  return /^\d{1,13}([.,]\d{1,2})?$/.test(value) ? units(value.replace(',', '.')) : null
}
export function total(a: string, b: string) {
  return decimal(units(a) + units(b))
}
