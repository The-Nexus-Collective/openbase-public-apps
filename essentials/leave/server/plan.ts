import { createSettings, createValues, type Day, type Facts } from '../rules/core'
import { leavePackFor } from '../rules/registry'
import { listAll, type Ctx } from './model'
import { dayOf } from './zones'

/**
 * The company setting that says a legal entity keeps a leave plan. In Poland it is the law's own (art. 163 KP: a plan
 * unless the union agrees or there is none, on by default); elsewhere it is the company's practice, off until HR
 * switches it on, with no legal duty behind it (Till, 2026-12-10).
 */
export const planKeyOf = (country: string | null | undefined): string => (country === 'PL' ? 'pl.leave.plan' : 'leave.plan')

/** Whether the legal entity of these facts keeps a leave plan on a day: the company's setting, else the law's default. */
export function usesPlan(facts: Pick<Facts, 'country' | 'settings'>, on: Day): boolean {
  const key = planKeyOf(facts.country)
  const own = facts.settings.get<boolean>(key, on)
  if (own !== undefined) return own === true
  const law = leavePackFor(facts.country).values.filter((v) => v.key === key && v.validFrom <= on && (v.validUntil === null || on <= v.validUntil))
  return law.length === 1 && createValues(law).get<boolean>(key, on) === true
}

/** Whether each legal entity keeps a leave plan today, read from one list of the settings. */
export async function plansOf(ctx: Ctx, entities: readonly { ref: string; country: string | null }[]): Promise<Map<string, boolean>> {
  const rows = (await listAll(ctx, 'settings', {})).filter((r) => r.key === 'leave.plan' || r.key === 'pl.leave.plan')
  const today = await dayOf(ctx, null)
  return new Map(
    entities.map((e) => {
      const own = rows.filter((r) => r.legalEntity === e.ref).map((r) => ({ key: r.key, value: r.value as boolean, validFrom: r.validFrom }))
      return [e.ref, usesPlan({ country: e.country, settings: createSettings(own) }, today)]
    }),
  )
}
