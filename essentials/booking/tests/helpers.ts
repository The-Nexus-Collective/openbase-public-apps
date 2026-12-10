import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

export const hasPlatform = Boolean((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.OPENBASE_TEST_URL)

export const people = TEST_PEOPLE

export const as = (persona: TestPersona | 'visitor') => createTestClient(app, { as: persona })

/**
 * Runs waiting trigger runs and those they cause in up to 4 rounds
 * (matching essentials/outreach/tests/helpers.ts).
 */
export async function settle(): Promise<void> {
  const client = createTestClient(app, { as: 'admin' })
  let open = 0
  for (let round = 0; round < 4; round++) {
    const res = await client.triggers.settle()
    if (res.settled) return
    open = res.open
  }
  throw new Error(`${open} trigger run(s) still open`)
}

export type Failure = { status?: number; code?: string; message?: string }

export async function expectFailure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to fail')
}
