import { describe, expect, it } from 'vitest'
import { scenarioFacts } from '../rules/core'
import { timePackFor } from '../rules/registry'
import { retentionWith } from '../server/facts'

const pack = timePackFor('PL')
const facts = (start: string, flags: { kind: string; from: string; to: string | null }[] = []) =>
  scenarioFacts({ id: 'retention', obligations: [], title: '', fn: '', facts: { start, exit: '2015-06-30', flags }, input: {}, expect: null }, 'PL')

describe('how long Polish time records are kept (PL32, OP34)', () => {
  it('[S124] by the day the employment began: from 2019 ten years after the exit year and never before HR Core’s first day of destruction; before 2019 three years from the exit, whatever HR Core keeps the file for; HR’s flag forces 50', () => {
    const since2019 = scenarioFacts({ id: 'retention', obligations: [], title: '', fn: '', facts: { start: '2019-02-01', exit: '2020-06-30' }, input: {}, expect: null }, 'PL')
    expect(retentionWith(pack, since2019, null)('entry', '2020-03-02')).toBe('2030-12-31')
    expect(retentionWith(pack, since2019, { years: 10, deleteFrom: '2031-02-01' })('entry', '2020-03-02')).toBe('2031-01-31')
    expect(retentionWith(pack, facts('2010-01-01'), null)('entry', '2015-03-02')).toBe('2018-06-30')
    expect(retentionWith(pack, facts('2010-01-01'), { years: 50, deleteFrom: '2065-07-31' })('entry', '2015-03-02')).toBe('2018-06-30')
    const flagged = facts('2010-01-01', [{ kind: 'records-50-years', from: '2010-01-01', to: null }])
    expect(retentionWith(pack, flagged, { years: 10, deleteFrom: '2026-02-01' })('entry', '2015-03-02')).toBe('2065-06-30')
  })
})
