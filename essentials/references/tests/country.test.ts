import { describe, expect, it } from 'vitest'
import { strings } from '../shared/strings'
import { as, get, hr, hrCore, settle } from './helpers'

type Section = { key: string; applies: boolean }

describe('what the law asks of a reference (§ 109 GewO, OD23, OP31)', () => {
  it('[S22] a reference is simple unless the person asks for a qualified one (OD23); the person and HR can ask for one', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }])
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    const plain = await hr.action<{ reference: { type: string } }>('getReference', { id })
    expect(plain.reference.type).toBe('simple')
    const sections = await hr.action<{ sections: Section[] }>('draftSections', { id })
    expect(sections.sections.filter((s) => s.applies).map((s) => s.key)).not.toContain('expertise')
    const own = await as('employee').action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'interim', type: 'qualified', why: 'A new manager' })
    expect((await hr.action<{ reference: { type: string } }>('getReference', { id: own.id })).reference.type).toBe('qualified')
    await hr.action('updateReference', { id, type: 'qualified' })
    expect((await hr.action<{ reference: { type: string } }>('getReference', { id })).reference.type).toBe('qualified')
  })

  it('[S23] a Polish legal entity gets no Arbeitszeugnis here: no candidate, no own ask, no suggestion, and a request is refused (OP31)', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }], {}, false, 'PL')
    await expect(hr.action('requestReference', { employment: core.refs[0]!, kind: 'final' })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('requestReference', { employment: core.refs[0]!, kind: 'final' })).rejects.toMatchObject({ status: 400 })
    const { items } = await hr.action<{ items: { employment: string }[] }>('referenceCandidates', {})
    expect(items.map((c) => c.employment)).not.toContain(core.refs[0])
    const listed = await as('employee').action<{ own: { ref: string }[] }>('listReferences', {})
    expect(listed.own.map((e) => e.ref)).not.toContain(core.refs[0])
    const tab = await hr.action<{ employments: { ref: string }[] }>('referencesOf', { employee: core.person })
    expect(tab.employments).toEqual([])
    const running = await hrCore([{ exit: null }], {}, false, 'PL')
    await running.employments.raise('changed', running.refs[0]!)
    await settle()
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const moved = await fakeHolder('employment@1', { records: [{ ...running.records[0]!, manager: running.colleague }] })
    await moved.raise('changed', moved.refs[0]!)
    await settle()
    expect(await hr.collection('references').list({ where: { employment: moved.refs[0]! }, limit: 5 })).toEqual([])
  })

  it('[S24] HR reads that the electronic form is lawful with consent and a qualified signature (§ 109 (3) GewO since 2025), and that the app prints for a handwritten one', async () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale)
      expect(t('help_paper'), locale).toContain('2025')
      expect(t('paperOnly'), locale).not.toBe('paperOnly')
    }
    expect(strings.for('en')('help_paper')).toContain('qualified electronic signature')
    expect(strings.for('de')('help_paper')).toContain('qualifizierter elektronischer Signatur')
    const core = await hrCore([{ exit: '2027-03-31' }])
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    expect(await get(id)).toMatchObject({ state: 'requested' })
  })
})
