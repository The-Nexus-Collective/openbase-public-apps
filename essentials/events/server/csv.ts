import { guestCells, matchesGuest, type Guest, type GuestFields, type GuestFilter } from '../shared/guest-list'
import { invalid } from './model'

/** One cell; text a spreadsheet would run as a formula is kept as text. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'yes' : '') : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Rows as CSV with a byte order mark, so spreadsheets read umlauts right. */
export function toCsv(rows: unknown[][]): string {
  return `\ufeff${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

export type ExportView = GuestFilter & { columns: { key: string; label: string }[] }

export function viewCsv(view: ExportView, fields: GuestFields, guests: Guest[]) {
  const keys = new Set(['name', 'companion', 'email', 'ticket', 'seats', 'code', 'variant', 'status', 'checkedIn', 'mail', 'reserved',
    ...fields.questions.map(q => 'answer_' + q.id)])
  if (!Array.isArray(view?.columns) || !view.columns.length || view.columns.length > keys.size ||
      ![view.query, view.filter, view.variant].every(value => typeof value === 'string') ||
      view.columns.some(c => !keys.delete(c?.key) || typeof c?.label !== 'string' || !c.label || c.label.length > 500)) {
    throw invalid('Invalid guest list columns')
  }
  const rows = guests.filter(g => matchesGuest(g, fields, view)).map(g => {
    const cells: Record<string, unknown> = guestCells(g, fields)
    return view.columns.map(({ key }) => cells[key])
  })
  return toCsv([view.columns.map(c => c.label), ...rows])
}
