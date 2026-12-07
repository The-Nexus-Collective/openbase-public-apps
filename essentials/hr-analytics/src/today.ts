import { useReadAction } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import { localDay } from '../shared/day'

/** Today as the reports count it: in the company's zone from HR Core; in FALLBACK_ZONE while that loads. */
export function useToday(): string {
  const zone = useReadAction<{ company: string }>(app, 'dayZones', {}, { collections: [] }).data?.company
  return localDay(zone)
}
