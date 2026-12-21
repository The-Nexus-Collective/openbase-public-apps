import type { BookResult, SlotsResult } from '../shared/types'
import { siteUrl, type Ctx } from './model'

/** Flat free start times, the answer `booking@1.slots` requires. */
export function slotsContractAnswer(result: SlotsResult): { slots: string[] } {
  return { slots: result.days.flatMap((day) => day.slots) }
}

/** Booking id and manage link, the answer `booking@1.book` requires. */
export async function bookContractAnswer(ctx: Pick<Ctx, 'db'>, booked: BookResult): Promise<{ id: string; manageUrl?: string }> {
  const base = await siteUrl(ctx)
  const manageUrl = base && booked.token ? `${base}/m/${booked.token}` : null
  return manageUrl ? { id: booked.booking.id, manageUrl } : { id: booked.booking.id }
}
