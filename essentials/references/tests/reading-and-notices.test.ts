import { describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import page from '../src/pages/reference.tsx?raw'
import sectionsPage from '../src/pages/sections.tsx?raw'
import { plan, type Draftable } from '../server/compose'
import { referenceHtml } from '../server/references'
import { picks } from '../src/picks'
import { serial } from '../src/serial'
import { CATEGORIES, GRADED, paragraphsOf } from '../shared/references'
import { strings } from '../shared/strings'
import { as, hr, hrCore, people, settle } from './helpers'

/** A final text as HR Core's night run had it: paragraphs, and the tasks one per line. */
const FINAL = 'Leticia Thimm war vom 1. Februar 2020 bis zum 31. März 2027 bei Acme GmbH als Entwicklerin beschäftigt.\n\nZu den Aufgaben gehörten:\nEntwicklung des Kundenportals im Frontend und Backend\nBetreuung der Testautomatisierung\nEinarbeitung neuer Kolleginnen und Kollegen\n\nLeticia Thimm verfügt über ein umfassendes Fachwissen.'

const values = { name: 'Erik Example', start: '2020-02-01', end: '2027-03-31', jobTitle: 'Software Engineer', legalEntity: 'Acme GmbH' }
const ref = (r: Partial<Draftable> = {}): Draftable => ({ kind: 'final', type: 'qualified', template: 'employee', language: 'de', legalEntity: 'le-1', values, ...r })

describe('the final text, the opening, the wording and the notices (OPEN-293)', () => {
  it('[S25] the final text reads on screen as it prints: its paragraphs, and one task per line', () => {
    expect(paragraphsOf(FINAL)).toEqual([
      ['Leticia Thimm war vom 1. Februar 2020 bis zum 31. März 2027 bei Acme GmbH als Entwicklerin beschäftigt.'],
      ['Zu den Aufgaben gehörten:', 'Entwicklung des Kundenportals im Frontend und Backend', 'Betreuung der Testautomatisierung', 'Einarbeitung neuer Kolleginnen und Kollegen'],
      ['Leticia Thimm verfügt über ein umfassendes Fachwissen.'],
    ])
    expect(paragraphsOf('One.\r\n \r\n\r\nTwo.\n')).toEqual([['One.'], ['Two.']])
    const printed = referenceHtml({ kind: 'final', template: 'employee', language: 'de', finalText: FINAL, values }, 'Mara Manager', '2027-03-31')
    expect(printed).toContain('<p>Zu den Aufgaben gehörten:<br>Entwicklung des Kundenportals im Frontend und Backend<br>Betreuung der Testautomatisierung<br>')
    // The page draws the same paragraphs and lines, never the text as one run-on block.
    expect(page).toContain('paragraphsOf(r.finalText)')
    expect(page).not.toContain('<Text>{r.finalText}</Text>')
  })

  it('[S26] the opening takes one module: picking another replaces it, two are refused, and picks saved before keep only the last', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }])
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final', type: 'qualified' })
    await expect(hr.action('updateReference', { id, choices: { opening: ['pack:employedFinal', 'pack:confirmFinal'] } })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('choices.opening')] })
    await hr.action('updateReference', { id, choices: { opening: ['pack:confirmFinal'], closing: ['pack:regretStrong', 'pack:wishesFull'] } })
    const { text } = await hr.action<{ text: string }>('draftReference', { id })
    expect(text).toContain('Wir bestätigen gerne, dass Erik Example')
    expect(text).not.toContain('Erik Example war vom')
    // Two closing modules still combine.
    expect(text).toContain('Wir bedauern das Ausscheiden von Erik Example sehr.')
    expect(text).toContain('beruflich wie privat alles Gute')
    const legacy = plan(ref({ choices: { opening: ['pack:employedFinal', 'pack:confirmFinal'] } }), [], [])
    expect(legacy.sections.find((s) => s.key === 'opening')?.picked).toEqual(['pack:confirmFinal'])
    expect(legacy.text.match(/1\. Februar 2020/g)).toHaveLength(1)
    // Ticking another opening module on the page replaces the one picked.
    expect(picks().toggle('opening', ['pack:employedFinal'], 'pack:confirmFinal', true)).toEqual(['pack:confirmFinal'])
  })

  it('[S27] a graded part is named the same in the manager’s table and in the sections, in every language', () => {
    for (const locale of ['en', 'de', 'pl', 'nb'] as const) {
      const t = strings.for(locale) as (key: string) => string
      for (const c of GRADED) expect(t(`section_${c}`), `${locale} ${c}`).toBe(t(`category_${c}`))
    }
    expect((strings.for('de') as (key: string) => string)('section_results')).toBe('Arbeitserfolg')
    expect(CATEGORIES).toContain('results')
  })

  it('[S28] drafting right after ticking a closing formula drafts with it: HR’s changes on the page go one after another', async () => {
    const queue = serial()
    const order: string[] = []
    let saved!: () => void
    const pick = queue(() => new Promise<void>((resolve) => (saved = () => (order.push('pick saved'), resolve()))))
    const draft = queue(async () => order.push('draft read'))
    await Promise.resolve()
    expect(order).toEqual([])
    saved()
    await Promise.all([pick, draft])
    expect(order).toEqual(['pick saved', 'draft read'])
    // A failed save does not stop the next change.
    await expect(queue(() => Promise.reject(new Error('offline')))).rejects.toThrow('offline')
    await expect(queue(async () => 'next')).resolves.toBe('next')
    // The page sends the picks, the draft, the save and the final text through one queue.
    expect(page).toContain('const [queue] = useState(serial)')
    expect(page).toContain('queue(() => draft.run({ id: r.id }))')
    expect(sectionsPage).toContain('queue(() => update.run({ id: r.id, ...data }))')
  })

  it('[S32] ticking two closing formulas before the first is saved keeps both, and the draft queued after them has both', async () => {
    const core = await hrCore([{ exit: '2027-03-31' }])
    const { id } = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final', type: 'qualified' })
    // The page still shows the reference as read before either tick.
    const ticks = picks()
    const first = ticks.toggle('closing', [], 'pack:regretStrong', true)
    const second = ticks.toggle('closing', [], 'pack:wishesFull', true)
    expect(second).toEqual(['pack:regretStrong', 'pack:wishesFull'])
    expect(ticks.of('closing', [])).toEqual(second)
    const queue = serial()
    const saves = [first, second].map((closing) => queue(() => hr.action('updateReference', { id, choices: { closing } })))
    const { text } = await queue(() => hr.action<{ text: string }>('draftReference', { id }))
    await Promise.all(saves)
    expect(text).toContain('Wir bedauern das Ausscheiden von Erik Example sehr.')
    expect(text).toContain('beruflich wie privat alles Gute')
    // Read back, the reference holds the ticks; unticking builds on them, and a refused save shows what it holds.
    ticks.heldNow({ closing: second })
    expect(ticks.of('closing', second)).toEqual(second)
    expect(ticks.toggle('closing', second, 'pack:regretStrong', false)).toEqual(['pack:wishesFull'])
    ticks.forget('closing')
    expect(ticks.of('closing', second)).toEqual(second)
    expect(sectionsPage).toContain('ticks.toggle(s.key, s.picked, id, on)')
  })

  it('[S29] [S31] a reference reaches only HR of the person’s legal entity; HR named for none hears of the others', async () => {
    if (!(await hr.roleMembers('hr')).some((m) => m.userId === people.member.id)) await hr.assignRole('hr', people.member.id)
    // The member is HR of another legal entity only (Beta GmbH).
    const other = await fakeHolder('legal-entity@1', { records: [{ name: 'Beta GmbH', country: 'DE' }, { name: 'Gamma GmbH', country: 'DE' }] })
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [other.refs[0]] })
    const listed = await hr.action<{ people: { id: string; legalEntities: string[] }[] }>('listHrScopes', {})
    expect(listed.people.find((p) => p.id === people.member.id)?.legalEntities).toEqual([other.refs[0]])
    const core = await hrCore([{ exit: '2027-03-31' }])
    const first = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'final' })
    await settle()
    const about = async (persona: 'admin' | 'member', id: string) => (await as(persona).notifications.list({ limit: 100 })).items.filter((n) => n.record?.id === id)
    expect(await about('admin', first.id)).toHaveLength(1)
    expect(await about('member', first.id)).toEqual([])

    // Named HR of Acme GmbH, the member alone hears of its references.
    const acme = core.records[0]!.legalEntity as string
    await hr.action('saveHrScope', { person: people.member.id, legalEntities: [acme] })
    const second = await hr.action<{ id: string }>('requestReference', { employment: core.refs[0]!, kind: 'interim' })
    await settle()
    expect(await about('member', second.id)).toHaveLength(1)
    expect(await about('admin', second.id)).toEqual([])

    await expect(as('manager').action('saveHrScope', { person: people.member.id, legalEntities: [] })).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').action('listHrScopes', {})).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('saveHrScope', { person: people.colleague.id, legalEntities: [acme] })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('saveHrScope', { person: people.member.id, legalEntities: ['legal-entity@1:nowhere:nothing'] })).rejects.toMatchObject({ status: 400 })
  })
})
