import { beforeAll, describe, expect, it } from 'vitest'
import { day, hire, hr, unique, type Hired } from './helpers'

type Answer = { items: { key: string; found: string; employment?: string }[]; birthDates: boolean }
const identify = (list: Record<string, string>[]) => hr.action<Answer>('identifyEmployments', { people: list })
const found = (a: Answer) => Object.fromEntries(a.items.map((i) => [i.key, i.employment ?? i.found]))

const de = unique('Lager GmbH')
const pl = unique('Magazyn Sp. z o.o.')
const number = `0${Date.now().toString(36)}`
let inDe: Hired
let inPl: Hired

beforeAll(async () => {
  const [gmbh, spzoo] = [await hr.action<{ id: string }>('saveLegalEntity', { name: de, country: 'DE' }), await hr.action<{ id: string }>('saveLegalEntity', { name: pl, country: 'PL' })]
  inDe = await hire({ firstName: 'Greta', lastName: 'Geschäftsführerin', personnelNumber: number, legalEntity: gmbh.id, startDate: day(-200) })
  inPl = await hire({ firstName: 'Piotr', lastName: 'Prezes', personnelNumber: number, legalEntity: spzoo.id, startDate: day(-200) })
}, 60_000)

describe('identify: personnel numbers are unique only within a legal entity', () => {
  it('[S319] the same personnel number in a German and a Polish legal entity is several without the legal entity, one with it', async () => {
    const a = await identify([
      { key: 'alone', personnelNumber: number },
      { key: 'de', personnelNumber: number, legalEntity: de.toUpperCase() },
      { key: 'pl', personnelNumber: number, legalEntity: pl },
      { key: 'elsewhere', personnelNumber: number, legalEntity: 'Atlantis Ltd' },
    ])
    expect(found(a)).toEqual({ alone: 'several', de: inDe.id, pl: inPl.id, elsewhere: 'unknownEntity' })
  })
})
