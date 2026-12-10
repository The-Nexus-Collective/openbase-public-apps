import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { quietly } from '../shared/hr'
import { namesOf } from '../shared/hr-names'
import type { PayrollNames } from '../shared/export-words'
import type { Ctx } from './model'

type Called = { status: 'ok'; result: Record<string, unknown> } | { status: 'none' }
type Caller = { call(format: string, action: string, input: Record<string, unknown>): Promise<Called> }

/** The contracts whose values Payroll data shows, by the name it keeps their names under. */
const NAMED = { employment: 'employment@1', compensation: 'compensation@1', payComponent: 'pay-component@1' } as const

/** What HR Core names of the contracts Payroll data shows; a contract it names nothing of is empty. */
export async function hrNamesOf(ctx: Ctx): Promise<Required<PayrollNames>> {
  const formats = ctx.formats as unknown as Caller
  const named = await Promise.all(
    Object.entries(NAMED).map(async ([key, contract]) => {
      const res = await quietly(() => formats.call(contract, 'names', {}), { status: 'none' } as Called)
      return [key, res.status === 'ok' ? namesOf(res.result.fields) : {}] as const
    }),
  )
  return Object.fromEntries(named) as Required<PayrollNames>
}

/**
 * HR Core's names for the values Payroll data shows (OPEN-267 #32): relationships and exit types of employment@1,
 * pay intervals of compensation@1, kinds and recurrences of pay-component@1.
 */
export const hrNames = defineAction(
  app,
  {
    description:
      'HR Core’s names for the values of employment@1, compensation@1 and pay-component@1 in every language it speaks (their names action): relationships, exit types, pay intervals, kinds and recurrences of pay components, so Payroll data names them as HR Core does. A contract HR Core names nothing of is empty; Payroll data’s own words stand then. Not personal data: the same for everyone.',
    api: true,
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => hrNamesOf(ctx),
)
