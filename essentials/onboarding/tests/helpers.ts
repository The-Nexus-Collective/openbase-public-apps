import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Every test file shares one environment: names carry a run-unique part where it matters. */
export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

/** A text in every platform language. */
export const all = (s: string) => ({ en: s, de: `${s} (de)`, pl: `${s} (pl)`, nb: `${s} (nb)` })

let n = 0
/** A name no other test uses. */
export const unique = (s: string) => `${s} ${++n}-${Math.random().toString(36).slice(2, 7)}`
