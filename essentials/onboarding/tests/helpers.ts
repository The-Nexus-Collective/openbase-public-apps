import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { addDays } from '../engine'
import { localDay } from '../shared/day'

/** Every test file shares one environment: names carry a run-unique part where it matters. */
export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

/** A text in every platform language. */
export const all = (s: string) => ({ en: s, de: `${s} (de)`, pl: `${s} (pl)`, nb: `${s} (nb)` })

let n = 0
/** A name no other test uses. */
export const unique = (s: string) => `${s} ${++n}-${Math.random().toString(36).slice(2, 7)}`

/** A day from today as the app counts it: the fake HR Core names no zone, so Europe/Berlin. */
export const day = (offset: number) => addDays(localDay(null), offset)

/**
 * Runs every waiting trigger. Test files run side by side on the platform, so another file's triggers may still be
 * queued when one settle returns: settle again until nothing is open, a few times, before calling it a failure.
 */
export async function settle(): Promise<void> {
  let open = 0
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await hr.triggers.settle()
    if (res.settled) return
    open = res.open
  }
  throw new Error(`${open} trigger run(s) still open`)
}

type HireInput = { start: string; country?: 'DE' | 'PL' | 'NL' | 'SE'; account?: string | null; relationship?: string; manager?: 'manager' | 'colleague'; workEmail?: string | null; contractEndDate?: string }

/**
 * HR Core as fake holders for one hire: a German, a Polish and a Dutch legal
 * entity, the new hire (with an account or without), two possible managers and
 * the employment. Each call replaces the holders, so a test sets every hire it
 * needs at once.
 */
export async function hrCore(hires: HireInput[], opts: { entity?: Record<string, unknown>; plEntity?: Record<string, unknown>; seEntity?: Record<string, unknown> } = {}) {
  const { fakeHolder } = await import('@openbase/app-sdk/testing')
  const [entities] = await Promise.all([
    fakeHolder('legal-entity@1', { records: [{ name: 'Acme GmbH', country: 'DE', ...opts.entity }, { name: 'Acme sp. z o.o.', country: 'PL', ...opts.plEntity }, { name: 'Acme B.V.', country: 'NL' }, { name: 'Acme AB', country: 'SE', ...opts.seEntity }] }),
    fakeHolder('location@1', { records: [{ name: 'Berlin', country: 'DE' }] }),
  ])
  // Sweden has no pack and no other test's template: a country rule there matches only the hires a test makes.
  const [de, pl, nl, se] = entities.refs as [string, string, string, string]
  const byCountry = { DE: de, PL: pl, NL: nl, SE: se }
  const employeeRecords = [
    { id: crypto.randomUUID(), firstName: 'Mara', lastName: 'Manager', account: people.manager.id },
    { id: crypto.randomUUID(), firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
    ...hires.map((h, i) => ({ id: crypto.randomUUID(), firstName: `New${i}`, lastName: 'Hire', account: h.account === undefined ? people.employee.id : h.account, workEmail: h.workEmail === undefined ? `new${i}@acme.test` : h.workEmail })),
  ]
  const employees = await fakeHolder('employee@1', { records: employeeRecords })
  const [manager, colleague, ...newHires] = employees.refs as [string, string, ...string[]]
  const records = hires.map((h, i) => ({
    id: crypto.randomUUID(),
    employee: newHires[i],
    legalEntity: byCountry[h.country ?? 'DE'],
    startDate: h.start,
    relationship: h.relationship ?? 'employee',
    manager: h.manager === 'colleague' ? colleague : manager,
    jobTitle: 'Engineer',
    ...(h.contractEndDate ? { contractEndDate: h.contractEndDate } : {}),
  }))
  const employments = await fakeHolder('employment@1', { records }).catch((e: { issues?: string[] }) => { throw new Error(JSON.stringify(e.issues)) })
  return { de, pl, nl, se, employees, employeeRecords, employments, newHires, refs: employments.refs as string[], records }
}

/** A template for a country with three steps: the laptop by HR, the safety instruction by the manager, a mail to the new hire. */
export async function officeTemplate(rule: Record<string, string>, extra: Record<string, unknown> = {}) {
  const [laptop, safety, hello] = (
    await Promise.all([
      hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Laptop')), items: [{ key: 'serial', type: 'textField', label: all('Serial number'), required: true }] }),
      hr.action<{ id: string }>('saveStep', { kind: 'general', name: all('Safety instruction'), items: [{ key: 'given', type: 'date', label: all('Given on'), required: true }] }),
      hr.action<{ id: string }>('saveStep', {
        kind: 'mail',
        name: all('Hello'),
        mail: { mode: 'onDue', subject: all('Welcome {{firstName}}'), body: all('See you on {{startDate}} in {{location}}.'), to: [{ role: 'person' }, { role: 'manager' }] },
      }),
    ])
  ).map((s) => s.id) as [string, string, string]
  const t = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Office')),
    position: 0,
    rules: [rule],
    steps: [
      { key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: -3, unit: 'days' } },
      { key: 'safety', step: safety, responsible: [{ role: 'manager' }], deadline: { anchor: 'firstWork', offset: 0, unit: 'days' }, blocks: true },
      { key: 'hello', step: hello, responsible: [], deadline: { anchor: 'start', offset: -7, unit: 'days' } },
    ],
    ...extra,
  })
  return { template: t.id, laptop, safety, hello }
}

type PackStep = { key: string; step: string; blocks?: boolean }
const packs: Partial<Record<'DE' | 'PL', Promise<{ template: string; steps: PackStep[]; legal: Set<string> }>>> = {}

export const countryPack = (country: 'DE' | 'PL') =>
  (packs[country] ??= (async () => {
    const seeded = await hr.action<{ template: string }>('seedCountryPack', { country })
    const [template, library] = await Promise.all([hr.collection('templates').get(seeded.template), hr.collection('library').list({ where: { country }, limit: 100 })])
    return { template: seeded.template, steps: template!.steps as PackStep[], legal: new Set(library.filter((s) => s.legal).map((s) => s.id)) }
  })())

export async function packTemplate(country: 'DE' | 'PL', keep: string[] | ((s: PackStep) => boolean)) {
  const { steps, legal } = await countryPack(country)
  const keeps = typeof keep === 'function' ? keep : (s: PackStep) => keep.map((c) => c.replace(/\./g, '-')).includes(s.key)
  const kept = steps.filter(keeps)
  const dropped = Object.fromEntries(steps.filter((s) => !kept.includes(s) && legal.has(s.step)).map((s) => [s.step, 'Not part of this scenario']))
  return { template: (await hr.action<{ id: string }>('saveTemplate', { name: all(unique(`Lean ${country}`)), rules: [{ country }], steps: kept, dropped })).id }
}
