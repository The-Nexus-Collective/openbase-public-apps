import { createWorker, defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { rulesState } from '../rules/core/registry'
import { leavePackFor } from '../rules/registry'

export const countryRules = defineAction(
  app,
  {
    description:
      'Which leave law applies to a legal entity’s country: `reviewed` (a country pack a lawyer reviewed), `not-reviewed` (a pack that applies but is not reviewed yet), `no-rules` (a country without a pack: only the company’s own settings apply, nothing is checked against the law) or `no-country` (the legal entity has no country in HR Core).',
    effect: 'read',
    input: { country: f.string({ maxLength: 10, label: 'Country', description: 'ISO 3166-1 code of the legal entity, e.g. DE or PL.' }) },
    output: { state: f.string({ required: true }), country: f.string(), firstDay: f.date() },
  },
  async (input) => {
    const pack = leavePackFor(input.country)
    return { state: rulesState(pack, input.country), country: pack.country, firstDay: pack.country ? pack.firstDay : null }
  },
)

export default createWorker(app, { actions: { countryRules } })
