import { createTestClient, fakeHolder, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Every test file shares one environment: refs and days carry a run-unique part where it matters. */
export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

/** HR Core's legal entities as a fake holder: a German GmbH, a Polish sp. z o.o. and a Dutch B.V. without country rules. */
export async function entities() {
  const holder = await fakeHolder('legal-entity@1', {
    records: [
      { name: 'Acme GmbH', country: 'DE', fullTimeHours: 40, currency: 'EUR' },
      { name: 'Acme sp. z o.o.', country: 'PL', fullTimeHours: 40, currency: 'PLN' },
      { name: 'Acme B.V.', country: 'NL', fullTimeHours: 40, currency: 'EUR' },
    ],
  })
  const [de, pl, nl] = holder.refs as [string, string, string]
  return { holder, de, pl, nl }
}
