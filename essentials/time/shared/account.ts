/**
 * What of a month's overtime lines the account credits (T11): with deficits
 * counted the month's sum, else only the hours above target; a positive
 * month less the hours the salary covers, never below zero.
 */
export function creditedHours(lines: readonly { date: string; hours: number }[], settingsOf: (month: string) => { countDeficits: boolean; coveredHours: number }): number {
  const months = new Map<string, { date: string; hours: number }[]>()
  for (const l of lines) months.set(l.date.slice(0, 7), [...(months.get(l.date.slice(0, 7)) ?? []), l])
  let total = 0
  for (const [month, list] of months) {
    const s = settingsOf(month)
    const sum = s.countDeficits ? list.reduce((t, l) => t + l.hours, 0) : list.reduce((t, l) => t + Math.max(0, l.hours), 0)
    total += sum > 0 ? Math.max(0, sum - s.coveredHours) : sum
  }
  return Math.round(total * 100) / 100
}

const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay()
  return w === 0 ? 7 : w
}

/** Counting per week (T11): the daily lines of a running account become one per week, on its Sunday or the span's last day. */
export function perWeek(lines: readonly { date: string; hours: number }[], to: string): { date: string; hours: number; kind: string; supplement: number }[] {
  const byWeek = new Map<string, number>()
  for (const l of lines) {
    const d = new Date(`${l.date}T12:00:00Z`)
    d.setUTCDate(d.getUTCDate() + 7 - isoWeekday(l.date))
    const sunday = d.toISOString().slice(0, 10)
    const date = sunday > to ? to : sunday
    byWeek.set(date, Math.round(((byWeek.get(date) ?? 0) + l.hours) * 100) / 100)
  }
  return [...byWeek.entries()].filter(([, h]) => h !== 0).map(([date, hours]) => ({ date, hours, kind: 'week', supplement: 0 }))
}
