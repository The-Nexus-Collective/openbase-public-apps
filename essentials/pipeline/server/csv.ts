/** RFC 4180, plus what spreadsheet exports send: a UTF-8 BOM, CR or LF line ends, blanks before a quote. Blank rows are dropped. */
export function parseCsv(raw: string): string[][] {
  const input = raw.startsWith('\uFEFF') ? raw.slice(1) : raw
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let i = 0

  while (i < input.length) {
    const ch = input[i]!

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      field += ch
      i += 1
      continue
    }

    if (ch === '"' && field.trim().length === 0) {
      field = ''
      inQuotes = true
      i += 1
      continue
    }

    if (ch === ',') {
      row.push(field)
      field = ''
      i += 1
      continue
    }

    if (ch === '\r' || ch === '\n') {
      row.push(field)
      field = ''
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row)
      }
      row = []
      if (ch === '\r' && input[i + 1] === '\n') {
        i += 2
      } else {
        i += 1
      }
      continue
    }

    field += ch
    i += 1
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    if (row.some((cell) => cell.trim().length > 0)) {
      rows.push(row)
    }
  }

  return rows
}
