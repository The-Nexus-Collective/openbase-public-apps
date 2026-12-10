import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { addDays, todayIn } from '../shared/dates'

/** Every test file shares one environment: names carry a run-unique suffix, and each persona's account links to one person at most. */
export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

export const today = todayIn('Europe/Berlin')
export const day = (offset: number) => addDays(today, offset)

let n = 0
const run = Date.now().toString(36)
export const unique = (word: string) => `${word} ${run}${++n}`

/**
 * For a test whose upkeep runs over every record of the suite: room for every settle round (see settle). Every import
 * test needs it: each imported row starts that upkeep, one settle may take its four rounds of 20 seconds, more than the
 * 60-second default, and on the platform's test environment a round takes far longer than on a runner (OPEN-209 publish).
 */
export const UPKEEP_MS = 180_000

/**
 * Runs the waiting trigger runs and those they cause. One settle stops after the platform's 20 seconds; upkeep over
 * every record of the shared suite (reader apps, imports of 60 people) takes longer on CI runners, so it gets up to
 * four rounds. Runs that never end still fail.
 */
export async function settle(): Promise<void> {
  let open = 0
  for (let round = 0; round < 4; round++) {
    const res = await hr.triggers.settle()
    if (res.settled) return
    open = res.open
  }
  throw new Error(`${open} trigger run(s) still open`)
}

export type Hired = { id: string; employee: string }

export async function hire(input: Record<string, unknown>): Promise<Hired> {
  const made = await hr.action<Hired>('hire', { relationship: 'employee', ...input })
  await settle()
  return made
}

export async function stateOf(employment: string): Promise<{ employment: string | undefined; person: string | undefined }> {
  const e = await hr.collection('employments').get(employment)
  const p = e ? await hr.collection('employees').get(e.employee) : null
  return { employment: e?.state, person: p?.state }
}

/** The person record of a persona's account, hired once per run of the whole suite. */
export async function personOf(persona: TestPersona, extra: Record<string, unknown> = {}): Promise<Hired> {
  const account = TEST_PEOPLE[persona].id
  const known = async (): Promise<Hired | null> => {
    const [p] = await hr.collection('employees').list({ where: { account }, limit: 1 })
    if (!p) return null
    const [e] = await hr.collection('employments').list({ where: { employee: p.id }, orderBy: { field: 'startDate', direction: 'desc' }, limit: 1 })
    return { id: e!.id, employee: p.id }
  }
  const found = await known()
  if (found) return found
  const [first, ...rest] = TEST_PEOPLE[persona].name.split(' ')
  try {
    return await hire({ firstName: first, lastName: rest.join(' '), account, startDate: day(-400), ...extra })
  } catch (err) {
    const hiredMeanwhile = await known()
    if (hiredMeanwhile) return hiredMeanwhile
    throw err
  }
}

export const week = (h: number, weekend = 0) => ({ hoursMon: h, hoursTue: h, hoursWed: h, hoursThu: h, hoursFri: h, hoursSat: weekend, hoursSun: weekend })

/** Deleted for good: gone, or erased and waiting for the next daily run, keeping only the name. */
export async function erased(employee: string): Promise<boolean> {
  const p = await hr.collection('employees').get(employee)
  return p === null || (p.state === 'erased' && !p.workEmail && !p.account)
}
