import { useReadAction } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import { FALLBACK_ZONE, today } from '../shared/day'
import { deviceZone } from './i18n'

export type DayZones = { company: string; mine: string }

/**
 * The zones the server counts today in (`dayZones`): `company` for days of no one person, `mine` for the
 * caller's own. FALLBACK_ZONE while they load.
 */
export function useZones(): DayZones {
  const read = useReadAction<DayZones>(app, 'dayZones', { timeZone: deviceZone() }, { collections: [] })
  return read.data ?? { company: FALLBACK_ZONE, mine: FALLBACK_ZONE }
}

/** Today as the server counts it: the caller's own day, or the company's. */
export function useToday(whose: keyof DayZones): string {
  return today(useZones()[whose])
}
