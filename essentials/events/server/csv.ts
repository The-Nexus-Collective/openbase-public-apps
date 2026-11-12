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
