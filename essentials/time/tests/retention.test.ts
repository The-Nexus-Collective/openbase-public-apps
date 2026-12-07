import { describe, expect, it } from 'vitest'
import { scenarioFacts } from '../rules/core'
import { timePackFor } from '../rules/registry'
import { retentionWith } from '../server/facts'

const pack = timePackFor('PL')
const facts = (flags: { kind: string; from: string; to: string | null }[] = []) =>
  scenarioFacts({ id: 'retention', obligations: [], title: '', fn: '', facts: { start: '2010-01-01', exit: '2015-06-30', flags }, input: {}, expect: null }, 'PL')

describe('how long Polish time records are kept (PL32, OP34)', () => {
  it('[S124] HR Core decides 10 or 50 years and the first day of destruction; HR’s flag still forces 50', () => {
    expect(retentionWith(pack, facts(), null)('entry', '2015-03-02')).toBe('2025-12-31')
    expect(retentionWith(pack, facts(), { years: 50, deleteFrom: null })('entry', '2015-03-02')).toBe('2065-12-31')
    expect(retentionWith(pack, facts(), { years: 10, deleteFrom: '2026-02-01' })('entry', '2015-03-02')).toBe('2026-01-31')
    expect(retentionWith(pack, facts(), { years: null, deleteFrom: null })('entry', '2015-03-02')).toBe('2025-12-31')
    const flagged = facts([{ kind: 'records-50-years', from: '2010-01-01', to: null }])
    expect(retentionWith(pack, flagged, { years: 10, deleteFrom: '2026-02-01' })('entry', '2015-03-02')).toBe('2065-12-31')
  })
})
