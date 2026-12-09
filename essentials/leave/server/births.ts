import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isDay } from '../rules/core'
import { countDays, totalOf } from '../shared/counting'
import { prepareAbsence, queueSync, typesOf } from './absences'
import { stateOf } from './account'
import { employmentOn, employmentsOf, plannedDays } from './hr'
import { dayOf } from './zones'
import { giveBackFor } from './hr-desk'
import { conflict, invalid, notFound, requireHealth } from './model'

export const saveBirth = defineAction(
  app,
  {
    title: 'Save birth for maternity',
    description:
      'Records or updates a birth for maternity protection (DE) or maternity leave (PL): the expected and, once known, the actual date, how many children, premature, a child with a disability, weeks in hospital. The country rules compute the period and how long the person is protected against dismissal; HR Leave books the maternity absence, or moves it when the actual birth is entered, and gives back approved leave it covers. HR for leave; health data.',
    effect: 'write',
    input: {
      birth: f.ref('births', { label: 'Birth', description: 'The record to update; leave out to record a new one.' }),
      person: f.person({ label: 'Person' }),
      expectedBirth: f.date({ required: true, label: 'Expected birth' }),
      actualBirth: f.date({ label: 'Birth' }),
      children: f.number({ integer: true, min: 1, max: 9, label: 'Children at once' }),
      premature: f.boolean({ label: 'Premature' }),
      disabled: f.boolean({ label: 'Child with a disability' }),
      hospitalWeeks: f.number({ integer: true, min: 0, max: 52, label: 'Weeks in hospital' }),
      veryPremature: f.boolean({ label: 'Before week 28 or at most 1000 g' }),
      startOn: f.date({ label: 'Leave starts' }),
    },
    output: { id: f.string({ required: true }), absence: f.string(), from: f.date(), to: f.date(), protectedUntil: f.date(), notes: f.json() },
  },
  async (input, ctx) => {
    await requireHealth(ctx)
    const births = ctx.db.collection('births')
    const before = input.birth ? await births.get(input.birth) : null
    if (input.birth && !before) throw notFound('Birth')
    const person = before?.person ?? input.person
    if (!person) throw invalid('Name the person', ['person: required'])
    if (!isDay(input.expectedBirth) || (input.actualBirth && !isDay(input.actualBirth))) throw invalid('Not a day', ['expectedBirth, actualBirth: YYYY-MM-DD'])
    const employment = before ? (await employmentsOf(ctx, person)).find((e) => e.ref === before.employment) : employmentOn(await employmentsOf(ctx, person), input.expectedBirth)
    if (!employment) throw conflict('No employment at HR Core covers the expected birth')
    const state = await stateOf(ctx, employment)
    if (!state.pack.maternity) throw conflict('The country rules of this legal entity compute no maternity period: book the absence by hand')
    const m = state.pack.maternity({
      facts: state.facts,
      birth: {
        expected: input.expectedBirth,
        actual: input.actualBirth ?? null,
        children: input.children ?? 1,
        premature: Boolean(input.premature),
        disabled: Boolean(input.disabled),
        hospitalWeeks: input.hospitalWeeks ?? 0,
        veryPremature: Boolean(input.veryPremature),
        from: input.startOn ?? null,
      },
    })
    const type = (await typesOf(ctx, state.facts.country)).find((t) => t.source === 'statutory' && t.category === 'maternity')
    if (!type) throw conflict('No maternity type in the country rules')
    const absences = ctx.db.collection('absences')
    let absence = before?.absence ? await absences.get(before.absence) : null
    if (absence) {
      // The actual birth moves the period: the days are counted again, the absence keeps its decision.
      const plan = await plannedDays(ctx, employment.ref, m.span.from, m.span.to)
      const days = countDays({ unit: state.unit, plan, from: m.span.from, to: m.span.to, half: 'none', takes: false })
      absence = await absences.update(absence.id, { startDate: m.span.from, endDate: m.span.to, days, amount: totalOf(days) })
    } else {
      const { data } = await prepareAbsence({ type: type.key, startDate: m.span.from, endDate: m.span.to, person, employment: employment.ref }, ctx)
      absence = await absences.insert(data)
    }
    const data = {
      person,
      employment: employment.ref,
      expectedBirth: input.expectedBirth,
      actualBirth: input.actualBirth ?? null,
      children: input.children ?? 1,
      premature: Boolean(input.premature),
      disabled: Boolean(input.disabled),
      hospitalWeeks: input.hospitalWeeks ?? 0,
      veryPremature: Boolean(input.veryPremature),
      startOn: input.startOn ?? null,
      absence: absence.id,
      periodFrom: m.span.from,
      periodTo: m.span.to,
      protectedUntil: m.protectedUntil,
      notes: [...m.notes],
    }
    // The day it was recorded, on the workspace's clock: a pregnancy protects from then on (OD20, OPEN-259).
    const saved = before ? await births.update(before.id, data) : await births.insert({ ...data, recordedOn: await dayOf(ctx, employment) })
    // Leave not taken because of the protection is kept (§ 24 MuSchG; art. 165 KP): approved leave it covers goes back.
    await giveBackFor(ctx, absence, employment)
    await queueSync(ctx, employment.ref)
    return { id: saved.id, absence: absence.id, from: m.span.from, to: m.span.to, protectedUntil: m.protectedUntil, notes: [...m.notes] }
  },
)

