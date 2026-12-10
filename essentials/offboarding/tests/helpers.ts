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

type ExitInput = { exit: string | null; lastWorkingDay?: string | null; country?: 'DE' | 'PL' | 'NL' | 'SE'; account?: string | null; manager?: 'manager' | 'colleague'; workEmail?: string | null; exitType?: string; worksCouncil?: boolean; more?: Record<string, unknown> }

/**
 * HR Core as fake holders for leavers: a German, a Polish and a Dutch legal
 * entity, the person leaving (with an account or without), two possible
 * managers and the employment with its exit. Each call replaces the holders,
 * so a test sets every exit it needs at once.
 */
export async function hrCore(exits: ExitInput[], opts: { seEntity?: Record<string, unknown> } = {}) {
  const { fakeHolder } = await import('@openbase/app-sdk/testing')
  const council = (c: string) => exits.some((e) => e.worksCouncil && (e.country ?? 'DE') === c)
  const [entities] = await Promise.all([
    fakeHolder('legal-entity@1', { records: [{ name: 'Acme GmbH', country: 'DE', worksCouncil: council('DE') }, { name: 'Acme sp. z o.o.', country: 'PL', worksCouncil: council('PL') }, { name: 'Acme B.V.', country: 'NL' }, { name: 'Acme AB', country: 'SE', ...opts.seEntity }] }),
    fakeHolder('location@1', { records: [{ name: 'Berlin', country: 'DE' }] }),
  ])
  // Sweden has no pack and no other test's template: a country rule there matches only the exits a test makes.
  const [de, pl, nl, se] = entities.refs as [string, string, string, string]
  const byCountry = { DE: de, PL: pl, NL: nl, SE: se }
  const employeeRecords = [
    { id: crypto.randomUUID(), firstName: 'Mara', lastName: 'Manager', account: people.manager.id },
    { id: crypto.randomUUID(), firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
    ...exits.map((e, i) => ({ id: crypto.randomUUID(), firstName: `Leaver${i}`, lastName: 'Person', account: e.account === undefined ? people.employee.id : e.account, workEmail: e.workEmail === undefined ? `leaver${i}@acme.test` : e.workEmail })),
  ]
  const employees = await fakeHolder('employee@1', { records: employeeRecords })
  const [manager, colleague, ...leavers] = employees.refs as [string, string, ...string[]]
  const records = exits.map((e, i) => ({
    id: crypto.randomUUID(),
    employee: leavers[i],
    legalEntity: byCountry[e.country ?? 'DE'],
    startDate: '2020-01-01',
    exitDate: e.exit,
    lastWorkingDay: e.lastWorkingDay === undefined ? e.exit : e.lastWorkingDay,
    exitType: e.exit ? (e.exitType ?? 'resignation') : null,
    relationship: 'employee',
    manager: e.manager === 'colleague' ? colleague : manager,
    jobTitle: 'Engineer',
    ...e.more,
  }))
  const employments = await fakeHolder('employment@1', { records }).catch((e: { issues?: string[] }) => {
    throw new Error(JSON.stringify(e.issues))
  })
  return { de, pl, nl, se, employees, employeeRecords, employments, leavers, refs: employments.refs as string[], records }
}

/** A template with three steps: the laptop back by HR, a hand-over by the manager that blocks "Dismissal sent", a farewell mail to the leaver. */
export async function exitTemplate(rule: Record<string, string>, extra: Record<string, unknown> = {}) {
  const [laptop, handover, farewell] = (
    await Promise.all([
      hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Laptop back')), items: [{ key: 'serial', type: 'textField', label: all('Serial number'), required: true }] }),
      hr.action<{ id: string }>('saveStep', { kind: 'general', name: all('Hand-over'), items: [{ key: 'on', type: 'date', label: all('Handed over on'), required: true }] }),
      hr.action<{ id: string }>('saveStep', {
        kind: 'mail',
        name: all('Farewell'),
        mail: { mode: 'onDue', subject: all('Goodbye {{firstName}}'), body: all('Your last working day is {{lastWorkingDay}}.'), to: [{ role: 'person' }, { role: 'manager' }] },
      }),
    ])
  ).map((s) => s.id) as [string, string, string]
  const t = await hr.action<{ id: string }>('saveTemplate', {
    name: all(unique('Exit')),
    position: 0,
    rules: [rule],
    steps: [
      { key: 'laptop', step: laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'lastWorkingDay', offset: 0, unit: 'days' } },
      { key: 'handover', step: handover, responsible: [{ role: 'manager' }], deadline: { anchor: 'exit', offset: -3, unit: 'days' }, blocks: true },
      { key: 'farewell', step: farewell, responsible: [], deadline: { anchor: 'exit', offset: -7, unit: 'days' } },
    ],
    ...extra,
  })
  return { template: t.id, laptop, handover, farewell }
}
