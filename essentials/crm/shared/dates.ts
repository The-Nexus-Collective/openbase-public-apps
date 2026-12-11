export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function isDate(value: unknown): value is string {
  return typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Whether a dated entry with optional bounds is active on `date`. */
export function isActiveOn(entry: { validFrom?: string | null; validTo?: string | null }, date: string): boolean {
  if (entry.validFrom && entry.validFrom > date) return false
  if (entry.validTo && entry.validTo < date) return false
  return true
}

/** Latest entry in a dated series in effect on `date`. */
export function inEffect<T extends { validFrom: string; validTo?: string | null; recordedAt?: string | null }>(entries: readonly T[], date: string): T | null {
  let best: T | null = null
  for (const e of entries) {
    if (e.validFrom > date) continue
    if (e.validTo && e.validTo < date) continue
    if (!best) {
      best = e
      continue
    }
    if (e.validFrom > best.validFrom) {
      best = e
      continue
    }
    if (e.validFrom === best.validFrom && (e.recordedAt ?? '') >= (best.recordedAt ?? '')) {
      best = e
    }
  }
  return best
}
