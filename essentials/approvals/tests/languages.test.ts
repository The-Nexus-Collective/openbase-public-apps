import { beforeAll, describe, expect, it } from 'vitest'
import { strings } from '../shared/strings'
import { lineIn, titleIn } from '../shared/text'
import { admin, allowCaller, as, caller, people, person, policy, unique, type Asked } from './helpers'

beforeAll(allowCaller)

describe('each reader’s language (OPEN-226)', () => {
  it('[S35] an app asks with its words per language, the period and typed lines; approvers read them in their language, with dates as they write them', async () => {
    const kind = await policy([{ mode: 'any', sources: [person('manager')] }])
    const made = await caller.action<Asked>('request', {
      subject: people.employee.id,
      requestedBy: people.employee.id,
      kind,
      target: unique('absence'),
      title: 'Vacation',
      titles: { en: 'Vacation', de: 'Urlaub', pl: 'Urlop wypoczynkowy', nb: 'Ferie' },
      period: { from: '2026-12-28', to: '2026-12-30' },
      summary: [
        { label: 'From', labels: { de: 'Von', pl: 'Od' }, value: '2026-12-28', format: 'date' },
        { label: 'Days left after', labels: { de: 'Danach übrige Tage', pl: 'Dni pozostałe potem' }, value: '12.5', format: 'number' },
        { label: 'Comment', value: 'Family', confidential: true },
      ],
    })
    const req = await admin.collection('requests').get(made.id)
    expect(req).toMatchObject({ title: 'Vacation', titles: { de: 'Urlaub' }, period: { from: '2026-12-28', to: '2026-12-30' } })
    expect(req?.summary).toEqual([
      { label: 'From', labels: { de: 'Von', pl: 'Od' }, value: '2026-12-28', format: 'date' },
      { label: 'Days left after', labels: { de: 'Danach übrige Tage', pl: 'Dni pozostałe potem' }, value: '12.5', format: 'number' },
    ])

    expect(titleIn(req!, 'de')).toBe('Urlaub: 28.12.2026 – 30.12.2026')
    expect(titleIn(req!, 'de-AT')).toContain('Urlaub: ')
    expect(titleIn(req!, 'pl')).toBe('Urlop wypoczynkowy: 28 gru 2026 – 30 gru 2026')
    expect(titleIn(req!, 'fr')).toContain('Vacation: ')
    const [from, left] = (req!.summary as Parameters<typeof lineIn>[0][]).map((l) => lineIn(l, 'de'))
    expect(from).toEqual({ label: 'Von', value: '28.12.2026' })
    expect(left).toEqual({ label: 'Danach übrige Tage', value: '12,5' })
    expect(lineIn({ label: 'Days', value: '3' }, 'nb')).toEqual({ label: 'Days', value: '3' })

    // The manager reads German: the notice names the request in German, with German dates.
    const inbox = await as('manager').notifications.list({ limit: 100 })
    expect(inbox.items.filter((n) => n.record.id === made.id).map((n) => n.title)).toEqual(['Test Employee bittet dich um Freigabe: Urlaub: 28.12.2026 – 30.12.2026'])
  })

  it('[S36] words per language and typed values are checked: a language tag, a day for a date, a number for a number', async () => {
    const base = { subject: people.employee.id, requestedBy: people.employee.id, kind: await policy([{ mode: 'any', sources: [person('manager')] }]), title: 'Vacation' }
    await expect(caller.action('request', { ...base, target: unique('a'), titles: { 'not a tag': 'x' } })).rejects.toMatchObject({ status: 400 })
    await expect(caller.action('request', { ...base, target: unique('a'), period: { from: '2026-12-30', to: '2026-12-28' } })).rejects.toMatchObject({ status: 400 })
    await expect(caller.action('request', { ...base, target: unique('a'), summary: [{ label: 'From', value: '28.12.2026', format: 'date' }] })).rejects.toMatchObject({ status: 400 })
    await expect(caller.action('request', { ...base, target: unique('a'), summary: [{ label: 'Days', value: 'three', format: 'number' }] })).rejects.toMatchObject({ status: 400 })
    // A request without them reads as before.
    const plain = await caller.action<Asked>('request', { ...base, target: unique('a'), summary: [{ label: 'Days', value: '3' }] })
    const req = await admin.collection('requests').get(plain.id)
    expect(titleIn(req!, 'de')).toBe('Vacation')
  })

  it('[S37] the trail names who asked and the app they asked through, in a sentence that reads right', () => {
    expect(strings.for('de')('trail_requested', { people: 'Elisa Marahrens', app: strings.for('de')('theApp') })).toBe('Elisa Marahrens hat über die App angefragt')
    expect(strings.for('de')('trail_requested', { people: 'Elisa Marahrens', app: 'HR Leave' })).toBe('Elisa Marahrens hat über HR Leave angefragt')
    // Names stay in the nominative in Polish: they follow a colon, never a verb that would need another case.
    expect(strings.for('pl')('trail_asked', { step: 1, people: 'Jakub Kłos' })).toBe('Etap 1: pytani: Jakub Kłos')
  })
})
