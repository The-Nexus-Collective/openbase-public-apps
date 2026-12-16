import { describe, expect, it } from 'vitest'
import { fingerprintOf, followedFingerprint, followingNote, noteAfterFill } from '../shared/synced'

describe('follow-up fingerprint', () => {
  const employment = { id: 'e1', version: 3, employee: 'p1', legalEntity: 'l1', startDate: '2026-01-01', team: 't1', teamHr: ['a'], readerApps: [], account: 'x', syncedOf: 'old' }

  it('ignores the reader lists HR Core derives, and record metadata', () => {
    const same = { ...employment, version: 4, teamHr: ['a', 'b'], exitHr: ['c'], viewers: ['d'], readerApps: ['app'], account: 'y', syncedOf: 'new', updatedAt: 'later' }
    expect(fingerprintOf('employments', same)).toBe(fingerprintOf('employments', employment))
  })

  it('ignores an employment’s state, which only transitions move and which raise no update', () => {
    expect(fingerprintOf('employments', { ...employment, state: 'active' })).toBe(fingerprintOf('employments', { ...employment, state: 'hired' }))
  })

  it('keeps a note through the follow-up’s own number: followed stays followed, being followed stays being followed', () => {
    const fp = fingerprintOf('employments', employment)
    const numbered = fingerprintOf('employments', { ...employment, personnelNumber: 'P-7' })
    expect(followingNote(fp)).toHaveLength(fp.length)
    expect(noteAfterFill('employments', { ...employment, syncedOf: fp }, { personnelNumber: 'P-7' })).toBe(numbered)
    expect(noteAfterFill('employments', { ...employment, syncedOf: followingNote(fp) }, { personnelNumber: 'P-7' })).toBe(followingNote(numbered))
    expect(noteAfterFill('employments', employment, { personnelNumber: 'P-7' })).toBeNull()
  })

  it('changes with any field of the record itself, whatever the key order', () => {
    expect(fingerprintOf('employments', { ...employment, team: 't2' })).not.toBe(fingerprintOf('employments', employment))
    expect(fingerprintOf('employments', { ...employment, exitDate: '2026-12-31' })).not.toBe(fingerprintOf('employments', employment))
    const reordered = Object.fromEntries(Object.entries(employment).reverse())
    expect(fingerprintOf('employments', reordered)).toBe(fingerprintOf('employments', employment))
  })

  it('ignores a person’s HR, reader apps and managers, which HR Core keeps and follows up itself, but not their own fields', () => {
    const person = { id: 'p1', firstName: 'Ada', lastName: 'Lovelace', account: 'a1', managers: ['m1'], teamHr: ['h1'] }
    expect(fingerprintOf('employees', { ...person, teamHr: ['h2'], readerApps: ['app'], managers: ['m2'] })).toBe(fingerprintOf('employees', person))
    expect(fingerprintOf('employees', { ...person, account: 'a2' })).not.toBe(fingerprintOf('employees', person))
  })

  it('notes what the follow-up wrote itself, but not a change someone else made while it ran', () => {
    const before = { ...employment, state: 'hired', personnelNumber: null }
    // Its own work: the state, a number filled in, reader lists.
    const own = { ...before, version: 6, state: 'active', personnelNumber: 'P-7', teamHr: ['b'], viewers: ['v'] }
    expect(followedFingerprint('employments', before, own)).toBe(fingerprintOf('employments', own))
    // HR moved the person to another location meanwhile: the move's own run follows it.
    expect(followedFingerprint('employments', before, { ...own, location: 'l2' })).toBeNull()
    expect(followedFingerprint('employments', { ...before, personnelNumber: 'P-1' }, { ...own, personnelNumber: 'P-2' })).toBeNull()
    const person = { id: 'p1', firstName: 'Ada', lastName: 'Lovelace', state: 'active', teamHr: ['h1'] }
    expect(followedFingerprint('employees', person, { ...person, teamHr: ['h2'] })).toBe(fingerprintOf('employees', person))
    expect(followedFingerprint('employees', person, { ...person, lastName: 'King' })).toBeNull()
    expect(followedFingerprint('employees', person, { ...person, workEmail: 'ada@example.org' })).toBeNull()
    // The person's state moves by transitions only, which HR Core derives and follows up where it moves them.
    expect(followedFingerprint('employees', person, { ...person, state: 'former' })).toBe(fingerprintOf('employees', person))
  })
})
