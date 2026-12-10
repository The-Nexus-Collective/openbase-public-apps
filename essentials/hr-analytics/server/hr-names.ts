import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { namesOf, type HrNames } from '../shared/hr-names'

type Called = { status: 'ok'; result: Record<string, unknown> } | { status: 'none' }
type Caller = { call(format: string, action: string, input: Record<string, unknown>): Promise<Called> }

/** The contracts whose values HR Analytics shows, and their fields it names: none of them share a field name with other values. */
const NAMED = ['employment@1', 'org-assignment@1', 'compensation@1'] as const

/**
 * HR Core's names for the values HR Analytics shows (OPEN-267 #32): relationships and exit types of employment@1,
 * work modes of org-assignment@1, reasons of compensation@1, in one map by field.
 */
export const hrNames = defineAction(
  app,
  {
    description:
      'HR Core’s names for the values of employment@1, org-assignment@1 and compensation@1 in every language it speaks (their names action): relationships, exit types, work modes and reasons for a pay change, by field, so HR Analytics names them as HR Core does. Empty where HR Core names none; HR Analytics’ own words stand then. Not personal data: the same for everyone.',
    effect: 'read',
    api: true,
    input: {},
  },
  async (_input, ctx) => {
    const formats = ctx.formats as unknown as Caller
    const named = await Promise.all(
      NAMED.map(async (contract) => {
        try {
          const res = await formats.call(contract, 'names', {})
          return res.status === 'ok' ? namesOf(res.result.fields) : {}
        } catch {
          return {}
        }
      }),
    )
    const fields: HrNames = {}
    for (const one of named) for (const [field, values] of Object.entries(one)) fields[field] = { ...values, ...fields[field] }
    return { fields }
  },
)
