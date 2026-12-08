import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { PROPOSAL_AREAS } from '../contract'
import { MEMBER_RELATIONS, type FieldDef } from '../rules/fields'
import { areaKey, fieldKey, optionKey, strings } from '../shared/strings'
import { allowFor, appsFor, requireNamedApp } from './callers'
import { checkChange, isSelf, subjectOf, type Subject } from './master'
import { canPayroll, forbidden, scopeOf, type Ctx } from './model'
import { todayOfEmployment } from './zones'

/**
 * payroll-proposal@1 (OPEN-245): another app hands in payroll master data a
 * person entered there, e.g. HR Onboarding's step for a new hire who is a
 * guest before the first day and opens neither Payroll data nor HR Core. It
 * becomes the person's own proposal; payroll of the legal entity confirms it
 * as any other (P10), nothing is applied directly.
 */

const refusal = (name: string) => `${name} may not hand in payroll data; a payroll admin allows it`

/**
 * Only for the person the employment belongs to. An app names the person its own record is about (the onboarding run's);
 * it must be the employment's account, or before the start the guest HR Core knows the person as until the account is
 * linked, so a guest filling the app's step can never hand in data for someone else. A person calls only for themself.
 */
function requireOwnPerson(ctx: Ctx, s: Subject, person: string): void {
  const account = s.employee?.account ?? s.employee?.accountGuest ?? null
  if (ctx.user.app) {
    if (!account || account !== person) throw forbidden('The employment is not this person’s: payroll data is handed in only for the person it belongs to')
    return
  }
  if (!isSelf(ctx, s) || person !== ctx.user.id) throw forbidden('Each person hands in their own payroll data only')
}

const optionsOf = (d: FieldDef): readonly string[] => (d.kind === 'members' ? MEMBER_RELATIONS : (d.values ?? []))

export const proposalFields = defineAction(
  app,
  {
    title: 'Payroll data a person may hand in',
    description:
      'payroll-proposal@1 fields: the fields the person of an employment may propose, as the country of its legal entity keeps them (tax, insurance, bank, family), each with kind, whether required, its check, when it applies, and its label and options in every language Payroll data speaks; never a value. For another app’s form, e.g. HR Onboarding’s step for a new hire. Apps a payroll admin named, the person and payroll of the legal entity.',
    effect: 'read',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }) },
    output: { country: f.string(), areas: f.json({ required: true }), fields: f.json({ required: true }) },
  },
  async (input, ctx) => {
    await requireNamedApp(ctx, 'payroll-proposal@1', refusal)
    const s = await subjectOf(ctx, input.employment)
    if (!ctx.user.app && !isSelf(ctx, s) && !(await canPayroll(ctx, s.entity.ref))) throw forbidden('Only the person and payroll of the legal entity read which payroll data the person hands in')
    const areas = PROPOSAL_AREAS.filter((area) => s.pack.fields[area].some((d) => d.self))
    return {
      country: s.entity.country,
      areas: areas.map((area) => ({ area, labels: strings.byLanguage(areaKey(area)) })),
      fields: areas.flatMap((area) =>
        s.pack.fields[area]
          .filter((d) => d.self)
          .map((d) => ({
            area,
            key: d.key,
            kind: d.kind,
            required: d.required === true,
            check: d.check ?? null,
            maxLength: d.maxLength ?? null,
            ...(d.when ? { when: { field: d.when.field, is: d.when.is.map(String) } } : {}),
            labels: strings.byLanguage(fieldKey(d.key)),
            options: optionsOf(d).map((value) => ({ value, ...strings.byLanguage(optionKey(d.kind === 'members' ? 'relation' : d.key, value)) })),
          })),
      ),
    }
  },
)

export const proposeFor = defineAction(
  app,
  {
    title: 'Hand in payroll data for a person',
    description:
      'payroll-proposal@1 propose: another app hands in payroll master data the person entered there, e.g. tax ID, insurance or bank account in HR Onboarding before the first day. Only for the person the employment belongs to (`person`), only fields that person may propose, checked by the country (tax ID, social security number and PESEL with check digits, IBAN, tax office). Nothing applies: it waits as the person’s proposal until payroll confirms it. Named apps or the person. Answers the proposal.',
    effect: 'write',
    input: {
      employment: f.string({ required: true, maxLength: 200, label: 'Employment' }),
      person: f.string({ required: true, maxLength: 200, label: 'Person', description: 'The Openbase account the employment belongs to: the person the calling app’s own record is about.' }),
      area: f.enum(PROPOSAL_AREAS, { required: true, label: 'Area' }),
      validFrom: f.date({ label: 'From', description: 'Today when empty.' }),
      changes: f.json({ required: true, label: 'Changes', description: 'The fields to set, e.g. { "taxId": "86095742719" } or { "iban": "DE89 3704 0044 0532 0130 00" }.' }),
      language: f.string({ maxLength: 10, label: 'Language', description: 'The person’s language, in which approvers read the request.' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireNamedApp(ctx, 'payroll-proposal@1', refusal)
    const s = await subjectOf(ctx, input.employment)
    requireOwnPerson(ctx, s, input.person)
    const validFrom = input.validFrom ?? (await todayOfEmployment(ctx, s.employment))
    const changes = checkChange(s, input.area, validFrom, input.changes, true)
    const p = await ctx.db.collection('proposals').insert({
      person: input.person,
      employee: s.employee?.ref ?? '',
      employment: s.employment.ref,
      legalEntity: s.entity.ref,
      country: s.entity.country,
      area: input.area,
      validFrom,
      changes,
      language: strings.for(input.language ?? null).language,
      state: 'open',
      team: (await scopeOf(ctx, s.entity.ref)).team,
    })
    return { id: p.id, state: p.state }
  },
)

export const allowProposer = defineAction(
  app,
  {
    title: 'Let an app hand in payroll data',
    description:
      'Lets another app of the workspace hand in payroll data a person entered there as the person’s proposal (payroll-proposal@1), e.g. HR Onboarding for a new hire’s tax, insurance and bank data; or takes that back. A list of its own: apps allowed the payroll facts or the exit get nothing of this. Payroll admins only.',
    effect: 'write',
    input: { app: f.string({ required: true, maxLength: 60, label: 'App' }), allowed: f.boolean({ required: true, label: 'Allowed' }) },
    output: { apps: f.json({ required: true }) },
  },
  async (input, ctx) => ({ apps: await allowFor(ctx, 'payroll-proposal@1', input.app, input.allowed) }),
)

export const proposerApps = defineAction(
  app,
  {
    title: 'Apps allowed to hand in payroll data',
    description: 'The apps of the workspace, those asking for payroll-proposal@1 first, with whether a payroll admin lets them hand in payroll data as themselves. Payroll roles only.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => ({ items: await appsFor(ctx, 'payroll-proposal@1') }),
)
