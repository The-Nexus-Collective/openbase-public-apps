/**
 * Hours as other tools write a balance: decimal (`12,5`, `-3.25`) or hours
 * and minutes (`12:30`, `-3:15`, `+0:45`), with a unit after it (`h`,
 * `Std.`, `godz.`) or a sign in front. Null when the cell holds no hours.
 */
export function parseHours(cell: string): number | null {
  const s = cell
    .trim()
    .replace(/[\s  ]+/g, '')
    .replace(/(h|std\.?|stunden|hours?|godz\.?|godziny|timer|t)$/i, '')
    .replace(/^[−–]/, '-')
  if (!s) return null
  const hm = /^([+-]?)(\d{1,4}):([0-5]\d)$/.exec(s)
  if (hm) {
    const n = Number(hm[2]) + Number(hm[3]) / 60
    return Math.round((hm[1] === '-' ? -n : n) * 100) / 100
  }
  const dec = /^([+-]?)(\d{1,4})(?:[.,](\d{1,4}))?$/.exec(s)
  if (!dec) return null
  const n = Number(`${dec[2]}.${dec[3] ?? '0'}`)
  return Math.round((dec[1] === '-' ? -n : n) * 100) / 100
}
