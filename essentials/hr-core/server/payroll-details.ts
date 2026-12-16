import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { ageReachedOn } from '../shared/age-bands'
import { contractKindOf, fixedTermsOf } from '../shared/exits'
import { cleanCheckups, sameJobTitle } from '../shared/legal-facts'
import { extraLeaveOf, SEVERE_DEGREE } from '../shared/disability'
import { afterPolishFile, polishFileYears } from '../shared/retention'
import { ASKABLE_DETAILS, missingOf, REACHES_AGE_MONTHS, wholeMonthsIssue, type AskableDetail } from '../shared/payroll-details'
import { forbidden, hrOfPerson, hrScope, invalid, listAll, notFound, type Ctx, type Rec } from './model'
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

export const workPermitOn = defineAction(
  app,
  {
    description:
      'Whether an employment’s person needs a work or residence permit (`needed`: HR Core records one for them) and whether it is valid on `on` (`valid`; null when none is needed, true when it has no end). Never its kind or its end. For a start step that checks the right to work (DE, PL); among people only the person and HR with the personal-details right.',
    effect: 'read',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      on: f.date({ required: true, label: 'On' }),
    },
  },
  async (input, ctx) => {
    const { e, details } = await askedEmployment(ctx, input.employment)
    const needed = Boolean(details?.workPermit?.trim())
    const until = details?.workPermitValidUntil ?? null
    return { employment: e.id, on: input.on, needed, valid: needed ? !until || until >= input.on : null }
  },
)

/** A degree from which a disability is severe (§ 2 (2) SGB IX), unless the employment agency gave equal status. */

export const severeDisabilityOn = defineAction(
  app,
  {
    description:
      'Whether an employment’s person counts as severely disabled on `on` (a degree of 50 or more, or equal status, valid that day): yes or no, never the degree. For the special protection against dismissal (§ 168 SGB IX) in an exit step. Only HR of the person with the personal-details right, in an action they run; never managers or an app acting as itself, since it is health data.',
    effect: 'read',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      on: f.date({ required: true, label: 'On' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) throw forbidden('This is health data; only HR asks, in an action they run')
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    if (!(await hrOfPerson(ctx, await hrScope(ctx), e.employee, 'personalDetails'))) throw forbidden('Only HR of this person with the personal-details right asks')
    const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: e.employee }, limit: 1 })
    const until = details?.disabilityValidUntil ?? null
    const recognised = (details?.disabilityDegree ?? 0) >= SEVERE_DEGREE || Boolean(details?.disabilityEqualStatus)
    return { employment: e.id, on: input.on, severe: recognised && (!until || until >= input.on) }
  },
)

export const fixedTermsFor = defineAction(
  app,
  {
    description:
      'The kind of contract of an employment and the fixed-term contracts of the same person with the same legal entity as art. 25¹ KP counts them: how many (each extension another) and their days in total; trial contracts not counted. For the fixed-term checks of the Polish packs; apps acting as themselves for employments HR lets them read, among people the person and HR of the person.',
    effect: 'read',
    api: true,
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }) },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    if (ctx.user.app) requireReader(ctx, e)
    else {
      const person = await ctx.db.collection('employees').get(e.employee)
      const self = Boolean(person?.account) && person?.account === ctx.user.id
      if (!self && !(await hrOfPerson(ctx, await hrScope(ctx), e.employee))) throw forbidden('Only the person and HR of the person read the contract terms')
    }
    const same = (await ctx.db.collection('employments').list({ where: { employee: e.employee, legalEntity: e.legalEntity }, limit: 200 })) as Rec<'employments'>[]
    return { employment: e.id, contractKind: contractKindOf(e), ...fixedTermsOf(same) }
  },
)

export const jobFactsFor = defineAction(
  app,
  {
    description:
      'What HR Core knows about the job of an employment, from the job title list: whether it is food work (`foodWork`: § 42 IfSG, the Polish sanitary-epidemiological certificate) and the occasions of its occupational check-ups (`checkups`, ArbMedVV). Facts of the job, never of the person. `foodWork` null and `checkupsSet` false when the job title is not in the list or HR left the value open, so the reader leaves it to HR. For the start steps of the packs; apps acting as themselves for employments HR lets them read, among people whoever may read the employment.',
    effect: 'read',
    api: true,
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }) },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    if (ctx.user.app) requireReader(ctx, e)
    const title = e.jobTitle?.trim()
    const job = title ? (await listAll(ctx, 'jobTitles')).find((j) => sameJobTitle(j.name, title)) : undefined
    const checkups = Array.isArray(job?.checkups) ? cleanCheckups(job.checkups.filter((c): c is string => typeof c === 'string')) : null
    return { employment: e.id, foodWork: job?.foodWork ?? null, checkupsSet: checkups !== null, checkups: checkups ?? [] }
  },
)

export const polishRetentionFor = defineAction(
  app,
  {
    description:
      'How long the employee documentation of an employment is kept in Poland (PL32): 10 years, or 50 for an employment begun before 1999, or 1999–2018 unless HR marked the ZUS OSW and RIA reports filed; null outside Poland. With the first day it may go once the employment ended, after the period and the month in which the former employee may collect it (art. 94⁷ KP): 50 years count from the day it ended, 10 from the end of the year it ended, or of the year the RIA report was filed. For apps keeping their own records of it; apps acting as themselves for employments HR lets them read, among people whoever may read the employment.',
    effect: 'read',
    api: true,
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }) },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    if (ctx.user.app) requireReader(ctx, e)
    const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
    if (entity?.country !== 'PL') return { employment: e.id, years: null, deleteFrom: null }
    return { employment: e.id, years: polishFileYears(e), deleteFrom: e.exitDate ? afterPolishFile({ ...e, exitDate: e.exitDate }) : null }
  },
)

export const extraLeaveFor = defineAction(
  app,
  {
    description:
      'Whether an employment’s person is owed extra leave for a disability on `on`, and from when: Germany a degree of 50 or more, not equal status alone (§ 208, § 151 (3) SGB IX), from its recognition; Poland a moderate or severe degree, one year after its recognition (art. 19 of the act on vocational rehabilitation); elsewhere never. Yes or no and a date, never the degree or the class. For HR Leave; apps acting as themselves once HR names them for facts from health data, among people HR of the person with the personal-details right.',
    effect: 'read',
    api: true,
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }), on: f.date({ required: true, label: 'On' }) },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    if (ctx.user.app) {
      requireReader(ctx, e)
      if (!(await healthGrant(ctx)).includes(ctx.user.app.id)) throw forbidden(`${ctx.user.app.name} may not ask facts from health data: HR names the apps that may in HR Core`)
    } else if (!(await hrOfPerson(ctx, await hrScope(ctx), e.employee, 'personalDetails'))) throw forbidden('Only HR of this person with the personal-details right asks')
    const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: e.employee }, limit: 1 })
    const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
    return { employment: e.id, ...extraLeaveOf(entity?.country ?? null, details ?? null, input.on) }
  },
)

/** The apps HR lets ask yes-or-no facts drawn from health data as themselves. */
export async function healthGrant(ctx: Ctx): Promise<string[]> {
  const [grant] = await ctx.db.collection('readerGrants').list({ limit: 1 })
  return [...(grant?.healthApps ?? [])].sort()
}
