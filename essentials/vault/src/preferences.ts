import { DEFAULT_SORT, SORT_BY, type ItemSort, type SortBy } from './listing'

export const IDLE_OPTIONS = [1, 5, 10, 30, 60, 240]
export const DEFAULT_IDLE = 5
let sort: ItemSort = DEFAULT_SORT
let idle = DEFAULT_IDLE

export const savedSort = (): ItemSort => sort
export function keepSort(next: ItemSort): void { sort = next }

export const idleMinutes = (): number => idle
export function keepIdle(minutes: number): void { if (IDLE_OPTIONS.includes(minutes)) idle = minutes }

export type SavedPreferences = { sortBy: SortBy; ascending: boolean; idleMinutes: number; recent?: string | null }
export const savedPreferences = (): SavedPreferences => ({ sortBy: sort.by, ascending: sort.ascending, idleMinutes: idle })
export function applyPreferences(saved: SavedPreferences | null | undefined): void {
  if (!saved) return
  if (SORT_BY.includes(saved.sortBy) && typeof saved.ascending === 'boolean') sort = { by: saved.sortBy, ascending: saved.ascending }
  keepIdle(saved.idleMinutes)
}

export function idleText(minutes: number, locale: string): string {
  const hours = minutes % 60 === 0
  return new Intl.NumberFormat(locale, { style: 'unit', unit: hours ? 'hour' : 'minute', unitDisplay: 'long' }).format(hours ? minutes / 60 : minutes)
}
