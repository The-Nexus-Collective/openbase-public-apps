import { describe, expect, it } from 'vitest'
import { fingerprintOf } from '../shared/synced'

describe('follow-up fingerprint', () => {
  const employment = { id: 'e1', version: 3, employee: 'p1', legalEntity: 'l1', startDate: '2026-01-01', team: 't1', teamHr: ['a'], readerApps: [], account: 'x', syncedOf: 'old' }

  it('ignores the reader lists HR Core derives, and record metadata', () => {
    const same = { ...employment, version: 4, teamHr: ['a', 'b'], exitHr: ['c'], viewers: ['d'], readerApps: ['app'], account: 'y', syncedOf: 'new', updatedAt: 'later' }
    expect(fingerprintOf('employments', same)).toBe(fingerprintOf('employments', employment))
  })

  it('changes with any field of the record itself, whatever the key order', () => {
    expect(fingerprintOf('employments', { ...employment, team: 't2' })).not.toBe(fingerprintOf('employments', employment))
    expect(fingerprintOf('employments', { ...employment, exitDate: '2026-12-31' })).not.toBe(fingerprintOf('employments', employment))
    const reordered = Object.fromEntries(Object.entries(employment).reverse())
    expect(fingerprintOf('employments', reordered)).toBe(fingerprintOf('employments', employment))
  })

  it('treats a person’s managers as their own, but not their HR or reader apps', () => {
    const person = { id: 'p1', firstName: 'Ada', lastName: 'Lovelace', managers: ['m1'], teamHr: ['h1'] }
    expect(fingerprintOf('employees', { ...person, teamHr: ['h2'], readerApps: ['app'] })).toBe(fingerprintOf('employees', person))
    expect(fingerprintOf('employees', { ...person, managers: ['m2'] })).not.toBe(fingerprintOf('employees', person))
  })
})
