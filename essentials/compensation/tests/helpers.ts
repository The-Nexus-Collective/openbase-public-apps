import { createTestClient, fakeHolder, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

export const eur = (amount: string) => ({ amount, currency: 'EUR' })

type Person = { first: string; last: string; job?: number | null; entity?: number; location?: number | null; pay?: Record<string, unknown> | null; hours?: { weeklyHours: number; fullTimeHours: number } | null; exitDate?: string | null; account?: string; executive?: boolean; hidden?: boolean }

/**
 * HR Core as fake holders: a job catalog of three jobs, two legal entities (German, Polish), a location of the first,
 * and people with an employment, base pay and working time each. Returns the refs the tests use. A `hidden` person is
 * one HR Core lets the caller read nothing of.
 */
/** What HR Core keeps about the German legal entity's organisation: its establishments (the first takes the Berlin location), binding and works council. */
export type Org = { establishments?: string[]; collectiveBinding?: 'none' | 'bound' | 'applying'; worksCouncil?: boolean }

export async function hrCore(staff: Person[] = [], org: Org = {}) {
  // Each contract's fake is a row of its own: the ones that name no other are set together, then each that names them.
  const [families, levels, entities, employees] = await Promise.all([
    fakeHolder('job-family@1', { records: [{ name: 'Engineering' }, { name: 'Finance' }] }),
    fakeHolder('job-level@1', {
      records: [
        { track: 'Specialist', name: 'Professional', rank: 2, grade: 'G6' },
        { track: 'Specialist', name: 'Senior', rank: 3, grade: 'G7' },
      ],
    }),
    fakeHolder('legal-entity@1', {
      records: [
        { name: 'Acme GmbH', country: 'DE', currency: 'EUR', timeZone: 'Europe/Berlin', isDefault: true, fullTimeHours: 40, collectiveBinding: org.collectiveBinding ?? 'none', worksCouncil: org.worksCouncil ?? false },
        { name: 'Acme Sp. z o.o.', country: 'PL', currency: 'PLN', timeZone: 'Europe/Warsaw', isDefault: false },
      ],
    }),
    fakeHolder('employee@1', { records: staff.map((p) => ({ id: crypto.randomUUID(), firstName: p.first, lastName: p.last, account: p.account ?? null, ...(p.hidden ? { readable: false } : {}) })) }),
  ])
  const places = async () => {
    const establishments = org.establishments?.length ? await fakeHolder('establishment@1', { records: org.establishments.map((name) => ({ name, legalEntity: entities.refs[0], validFrom: '2024-01-01' })) }) : null
    const locations = await fakeHolder('location@1', { records: [{ name: 'Berlin', legalEntity: entities.refs[0], currency: 'EUR', timeZone: 'Europe/Berlin', ...(establishments ? { establishment: establishments.refs[0] } : {}) }] })
    return { establishments, locations }
  }
  const [jobs, { establishments, locations }] = await Promise.all([
    fakeHolder('job@1', {
      records: [
        { name: 'Software Engineer', family: families.refs[0], level: levels.refs[0] },
        { name: 'Senior Software Engineer', family: families.refs[0], level: levels.refs[1] },
        { name: 'Financial Analyst', family: families.refs[1], level: levels.refs[0] },
      ],
    }),
    places(),
  ])
  const employments = await fakeHolder('employment@1', {
    records: staff.map((p, i) => ({
      id: crypto.randomUUID(),
      employee: employees.refs[i],
      legalEntity: entities.refs[p.entity ?? 0],
      location: p.location === null ? null : p.location === undefined ? null : locations.refs[p.location],
      startDate: '2024-01-01',
      exitDate: p.exitDate ?? null,
      relationship: 'employee',
      jobTitle: p.job === null || p.job === undefined ? 'Free title' : ['Software Engineer', 'Senior Software Engineer', 'Financial Analyst'][p.job],
      job: p.job === null || p.job === undefined ? null : jobs.refs[p.job],
      ...(p.executive ? { executive: true } : {}),
      ...(p.hidden ? { readable: false } : {}),
    })),
  })
  const [pay, time] = await Promise.all([
    fakeHolder('compensation@1', {
      records: staff.flatMap((p, i) => (p.pay ? [{ employment: employments.refs[i], validFrom: '2024-01-01', validTo: null, ...p.pay, ...(p.hidden ? { readable: false } : {}) }] : [])),
    }),
    fakeHolder('working-time@1', {
      records: staff.flatMap((p, i) => (p.hours ? [{ employment: employments.refs[i], validFrom: '2024-01-01', validTo: null, ...p.hours, ...(p.hidden ? { readable: false } : {}) }] : [])),
    }),
  ])
  return { jobs: jobs.refs as string[], entities: entities.refs as string[], locations: locations.refs as string[], establishments: (establishments?.refs ?? []) as string[], employees: employees.refs as string[], raise: employees.raise, employments: employments.refs as string[], pay, time }
}

/** Removes the bands, evaluations and categories earlier tests left in the shared environment. */
export async function clean(): Promise<void> {
  for (const b of await hr.collection('bands').list({ limit: 500 })) await hr.action('deleteBand', { band: b.id })
  for (const c of await hr.collection('categories').list({ limit: 500 })) await hr.action('deleteCategory', { category: c.id })
}
