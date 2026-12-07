import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Room for every settle round (see settle); the platform's default is 60 s. */
export const TEST_MS = 300_000

/**
 * Runs the waiting trigger runs and those they cause. One settle stops after
 * the platform's 20 seconds; a reply check over eight messages takes longer
 * there (publish run of 2026-12-07), so it gets up to four rounds. Runs that
 * never end still fail.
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
