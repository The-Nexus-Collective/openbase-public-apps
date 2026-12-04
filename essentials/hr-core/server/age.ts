import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { AGE_BAND_DAYS, ageBandsOf } from '../shared/age-bands'
import { addDays } from '../shared/dates'
import { forbidden, hrOfPerson, hrScope, invalid, notFound } from './model'
import { requireReader } from './time'

/**
 * Age bands of an employment's person over a range (T7, L15): Time applies
 * the rules for young workers by them, Leave reads the band on 1 January. The
 * date of birth never leaves HR Core. Apps acting as themselves read them for
 * employments HR lets them read; among people only the person and HR with the
 * personal-details right, never managers. A birthday on 29 February follows the
 * country of the employment's legal entity.
 */
export const ageBands = defineAction(
  app,
  {
    description: `The age bands of an employment's person for every day from \`from\` to \`to\` (at most ${AGE_BAND_DAYS} days), never the date of birth: runs of days with \`under\` 15, 16, 17 or 18, the lowest age the person has not reached yet, or null from 18 on. No bands when HR Core does not know the date of birth. Someone born on 29 February reaches an age on 28 February in a year without one for a Polish legal entity, on 1 March otherwise. A band boundary shows the day the person turns 15, 16, 17 or 18, so the birthday of a young worker is visible. For apps with rules for young workers; among people only the person and HR with the personal-details right.`,
    effect: 'read',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ required: true, label: 'To' }),
    },
  },
  async (input, ctx) => {
    if (input.to < input.from) throw invalid('The range ends before it starts', ['to: on or after from'])
    if (addDays(input.from, AGE_BAND_DAYS - 1) < input.to) throw invalid(`At most ${AGE_BAND_DAYS} days at a time`, ['to: within a year of from'])
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    if (ctx.user.app) requireReader(ctx, e)
    else {
      const person = await ctx.db.collection('employees').get(e.employee)
      const self = Boolean(person?.account) && person?.account === ctx.user.id
      if (!self && !(await hrOfPerson(ctx, await hrScope(ctx), e.employee, 'personalDetails'))) throw forbidden('Only the person and HR with the personal-details right read age bands')
    }
    const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: e.employee }, limit: 1 })
    const birth = details?.dateOfBirth ?? null
    if (!birth) return { employment: e.id, from: input.from, to: input.to, bands: [] }
    const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
    return { employment: e.id, from: input.from, to: input.to, bands: ageBandsOf(birth, input.from, input.to, entity?.country) }
  },
)
