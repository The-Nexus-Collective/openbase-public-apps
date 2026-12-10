import { beforeAll, describe, expect, it } from 'vitest'
import { STARTER_CATEGORIES, STARTER_LANGUAGES, STARTERS, starterLanguage } from '../shared/starter-templates'
import { welcomePlace } from '../server/starters'
import { as, people, prepared } from './helpers'

type Entered = { own: string; company: string }
type Read = { title: string; markdown: string; children: { title: string }[] }

const employee = as('employee')
const entered: Entered = { own: '', company: '' }
beforeAll(async () => {
  Object.assign(entered, await employee.action<Entered>('enter', {}))
})

describe('starter templates', () => {
  it('ship every template in every language, each in a category', () => {
    for (const s of STARTERS) {
      expect(STARTER_CATEGORIES).toContain(s.category)
      for (const lang of STARTER_LANGUAGES) expect([s.title[lang], s.description[lang], s.body[lang]].every((x) => x.trim().length > 0)).toBe(true)
    }
    expect(new Set(STARTERS.map((s) => s.id)).size).toBe(STARTERS.length)
    expect([starterLanguage('de-AT'), starterLanguage('no'), starterLanguage('fr'), starterLanguage(null)]).toEqual(['de', 'nb', 'en', 'en'])
  })

  it('[S272] makes a page from a starter template in the person\'s language, with the day and the person filled in', async () => {
    const { own } = entered
    const made = await employee.action<{ id: string; title: string }>('fromStarter', { starter: 'meeting-notes', parent: own, language: 'de-DE', today: '2027-03-04' })
    expect(made.title).toBe('Besprechungsnotizen 2027-03-04')
    const read = await employee.action<Read>('readPage', { page: made.id })
    expect(read.markdown).toContain('## Tagesordnung')
    expect(read.markdown).toContain(people.employee.name)
    await expect(employee.action('fromStarter', { starter: 'nope', parent: own })).rejects.toMatchObject({ status: 404 })
  })

  const fresh = prepared(async () => ({ place: (await employee.action<{ id: string }>('createPage', { parent: entered.own, title: 'Nowy start' })).id }))

  it('[S272] puts the starter pages in the space of a new workspace on its first entry, in the person\'s language', async () => {
    expect(welcomePlace({ company: 'space', fresh: true }, 'pl')).toBe('space')
    expect([welcomePlace({ company: 'space', fresh: false }, 'pl'), welcomePlace({ company: 'space', fresh: true }, null), welcomePlace({ company: null, fresh: true }, 'pl')]).toEqual([null, null, null])
    const { place } = fresh
    await employee.action('addStarters', { parent: place, language: 'pl', today: '2027-01-02' })
    expect((await employee.action<Read>('readPage', { page: place })).children.map((c) => c.title).sort()).toEqual(STARTERS.filter((s) => s.welcome).map((s) => s.title.pl.replace('@today', '2027-01-02')).sort())
  })

  it('adds no starter pages when someone enters a workspace whose space is already there', async () => {
    const { company } = entered
    const before = (await employee.action<Read>('readPage', { page: company })).children.length
    await employee.action('enter', { language: 'pl', today: '2027-01-02' })
    expect((await employee.action<Read>('readPage', { page: company })).children).toHaveLength(before)
  })
})
