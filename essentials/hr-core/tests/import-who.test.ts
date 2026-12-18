import { beforeAll, describe, expect, it } from 'vitest'
import { importMessage } from '../shared/import-messages'
import { day, hire, hr, settle, unique } from './helpers'

type Run = { id: string; mapping: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }

const en = (key: Parameters<typeof importMessage>[1], value?: string) => importMessage('en', key, value)
const csv = (rows: string[][]) => rows.map((r) => r.join(';')).join('\n')
const de = unique('Lager GmbH')
const pl = unique('Magazyn Sp. z o.o.')
const number = `0${Date.now().toString(36)}`

beforeAll(async () => {
  const [gmbh, spzoo] = [await hr.action<{ id: string }>('saveLegalEntity', { name: de, country: 'DE' }), await hr.action<{ id: string }>('saveLegalEntity', { name: pl, country: 'PL' })]
  await hire({ firstName: 'Greta', lastName: 'Geschäftsführerin', personnelNumber: number, legalEntity: gmbh.id, startDate: day(-200) })
  await hire({ firstName: 'Piotr', lastName: 'Prezes', personnelNumber: number, legalEntity: spzoo.id, startDate: day(-200) })
  const walter = await hire({ firstName: 'Walter', lastName: 'Lagerist', legalEntity: gmbh.id, startDate: day(-200) })
  await hr.action('savePersonalDetails', { employee: walter.employee, dateOfBirth: '1975-06-07' })
}, 60_000)

async function dryRun(rows: string[][]): Promise<Run> {
  const file = await hr.files.upload(new Blob([csv(rows)], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name: 'org.csv' })
  const run = await hr.action<Run>('importStart', { target: 'orgHistory', file })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id })
}

const reasons = (run: Run) => run.rows.map((r) => (r.status === 'failed' ? r.reason : r.status))

describe('dated imports name a person as the HR apps do', () => {
  it('[S320] the same personnel number in a German and a Polish legal entity: refused without the legal entity, found with it', async () => {
    const run = await dryRun([['Personnel number', 'Legal entity', 'From', 'Works'], [number, '', day(-10), 'remote'], [number, 'PL', day(-10), 'remote'], [number, 'Atlantis', day(-10), 'remote']])
    expect(run.mapping).toMatchObject({ personnelNumber: 0, legalEntity: 1, validFrom: 2, workMode: 3 })
    expect(reasons(run).slice(0, 2)).toEqual([en('numberSeveral', number), 'create'])
    expect(run.rows[2]).toMatchObject({ status: 'failed', reason: expect.stringContaining('Atlantis') })
  })

  it('[S320] someone without email or number is found by first name, last name and date of birth; a name alone or nobody is refused', async () => {
    const run = await dryRun([
      ['First name', 'Last name', 'Date of birth', 'From', 'Works'],
      ['WALTER', 'lagerist', '1975-06-07', day(-10), 'hybrid'],
      ['Walter', 'Lagerist', '', day(-10), 'hybrid'],
      ['Walter', 'Nobody', '1975-06-07', day(-10), 'hybrid'],
      ['Walter', '', '1975-06-07', day(-10), 'hybrid'],
    ])
    expect(reasons(run)).toEqual(['create', en('nameNeedsBirth'), en('nameNobody'), en('nameBoth')])
  })
})
