/** Plain shapes of the shell's table, so this stays testable without the UI runtime. */
type Column = { key: string; label: string; type?: string }
type Row = { id: string } & Record<string, string | number | boolean | string[] | null | undefined>

// \s covers the narrow and no-break spaces Intl puts in figures.
const FIGURE = /^[−+-]?\d[\d.,\s]*(%|h)?$/

/** On a phone a row is one card: its first column the title, the others one line without headers. The SDK names the people. */
export function phoneRows(columns: Column[], rows: Row[]): Row[] {
  return rows.map((row) => {
    const out: Row = { ...row }
    columns.forEach((c, i) => {
      const value = row[c.key]
      // A bare figure in that line says nothing without its header.
      if (i > 0 && c.type !== 'person' && (typeof value === 'number' || (typeof value === 'string' && FIGURE.test(value.trim())))) out[c.key] = `${c.label}: ${value}`
    })
    return out
  })
}
