/** Plain shapes of the shell's table, so this stays testable without the UI runtime. */
type Column = { key: string; label: string; type?: string }
type Row = { id: string } & Record<string, string | number | boolean | string[] | null | undefined>

export const MEMBER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// \s covers the narrow and no-break spaces Intl puts in figures.
const FIGURE = /^[−+-]?\d[\d.,\s]*(%|h)?$/

/** On a phone a row is one card: its first column the title, the others one line without headers. */
export function phoneRows(columns: Column[], rows: Row[], name: (id: string) => string): Row[] {
  return rows.map((row) => {
    const out: Row = { ...row }
    columns.forEach((c, i) => {
      const value = row[c.key]
      // A person column may carry a name; the phone draws the cell as text, so it gets the name rather than the id.
      if (c.type === 'person' && typeof value === 'string' && MEMBER.test(value)) out[c.key] = name(value)
      // A bare figure in that line says nothing without its header.
      else if (i > 0 && (typeof value === 'number' || (typeof value === 'string' && FIGURE.test(value.trim())))) out[c.key] = `${c.label}: ${value}`
    })
    return out
  })
}
