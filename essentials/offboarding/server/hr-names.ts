import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { namesOf } from '../shared/hr-names'
import { formats, quietly } from './hr'

/** HR Core's names for the values of employment@1 Offboarding shows: the relationship a template's rule names (OPEN-267 #32). */
export const hrNames = defineAction(
  app,
  {
    title: 'HR Core’s names',
    description:
      'HR Core’s names for the values of employment@1 in every language it speaks (employment@1 names), so a template’s rule names the relationship as HR Core does. Empty while HR Core names none; Offboarding’s own words stand then. Not personal data: the same for everyone.',
    effect: 'read',
    input: {},
    output: { fields: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    const res = await quietly(() => formats(ctx).call('employment@1', 'names', {}), { status: 'none' as const })
    return { fields: res.status === 'ok' ? namesOf(res.result.fields) : {} }
  },
)
