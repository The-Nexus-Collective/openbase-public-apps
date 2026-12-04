import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { ageReachedOn } from '../shared/age-bands'
import { ASKABLE_DETAILS, missingOf, REACHES_AGE_MONTHS, wholeMonthsIssue, type AskableDetail } from '../shared/payroll-details'
import { forbidden, hrOfPerson, hrScope, invalid, notFound, type Ctx, type Rec } from './model'
import { requireReader } from './time'

/**
 * Narrow questions about a person's private details for apps checking on
 * their own, e.g. Payroll data at night (OPEN-194): answers without values,
 * like ageBands. Apps acting as themselves ask for employments HR lets them
 * read; among people only the person and HR with the personal-details right.
 */
async function askedEmployment(ctx: Ctx, id: string): Promise<{ e: Rec<'employments'>; details: Rec<'personalDetails'> | null }> {
  const e = await ctx.db.collection('employments').get(id)
  if (!e) throw notFound('Employment')
  if (ctx.user.app) requireReader(ctx, e)
  else {
    const person = await ctx.db.collection('employees').get(e.employee)
    const self = Boolean(person?.account) && person?.account === ctx.user.id
    if (!self && !(await hrOfPerson(ctx, await hrScope(ctx), e.employee, 'personalDetails'))) throw forbidden('Only the person and HR with the personal-details right ask about personal details')
  }
  const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: e.employee }, limit: 1 })
  return { e, details: details ?? null }
}

export const missingPersonalDetails = defineAction(
  app,
  {
    description: `Which of the named fields of personal-details@1 hold no value for an employment's person: field names only, never a value. Askable: ${ASKABLE_DETAILS.join(', ')}; the disability is not, since whether one is recorded is health data. The caller decides which fields its country and case need. For apps checking on their own, e.g. before a registration is due; among people only the person and HR with the personal-details right.`,
    effect: 'read',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      fields: f.enums(ASKABLE_DETAILS, { required: true, label: 'Fields', description: 'The personal-details@1 fields to check.' }),
    },
  },
  async (input, ctx) => {
    const fields = (input.fields ?? []) as AskableDetail[]
    if (!fields.length) throw invalid('Name the fields to check', ['fields: at least one'])
    const { e, details } = await askedEmployment(ctx, input.employment)
    return { employment: e.id, missing: missingOf(details as Record<string, unknown> | null, fields) }
  },
)

export const reachesAge = defineAction(
  app,
  {
    description: `Whether an employment's person has reached \`age\` on \`from\` (\`reached\`) or reaches it on a later day up to \`to\` (\`reaches\`), never the date of birth. The range is whole calendar months, at most ${REACHES_AGE_MONTHS}, so the answer shows at most the month and year of birth, never the day. Both are null when HR Core does not know the date of birth. Someone born on 29 February reaches an age as ageBands says. For rules that end or start at an age, e.g. Poland's relief for people under 26; among people only the person and HR with the personal-details right.`,
    effect: 'read',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      age: f.number({ required: true, min: 1, max: 120, integer: true, label: 'Age' }),
      from: f.date({ required: true, label: 'From', description: 'The first day of a month.' }),
      to: f.date({ required: true, label: 'To', description: 'The last day of a month.' }),
    },
  },
  async (input, ctx) => {
    const issue = wholeMonthsIssue(input.from, input.to)
    if (issue) throw invalid('The range must be whole calendar months', [issue])
    const { e, details } = await askedEmployment(ctx, input.employment)
    const birth = details?.dateOfBirth ?? null
    const base = { employment: e.id, age: input.age, from: input.from, to: input.to }
    if (!birth) return { ...base, reached: null, reaches: null }
    const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
    const on = ageReachedOn(birth, input.age, entity?.country)
    return { ...base, reached: on <= input.from, reaches: on > input.from && on <= input.to }
  },
)
