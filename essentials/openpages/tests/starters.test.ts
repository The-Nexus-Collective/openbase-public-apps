import { describe, expect, it } from 'vitest'
import { STARTER_CATEGORIES, STARTER_LANGUAGES, STARTERS, starterLanguage } from '../shared/starter-templates'
import { as, people } from './helpers'

type Entered = { own: string }
type Read = { title: string; markdown: string; children: { title: string }[] }

const employee = as('employee')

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
    const { own } = await employee.action<Entered>('enter', {})
    const made = await employee.action<{ id: string; title: string }>('fromStarter', { starter: 'meeting-notes', parent: own, language: 'de-DE', today: '2027-03-04' })
    expect(made.title).toBe('Besprechungsnotizen 2027-03-04')
    const read = await employee.action<Read>('readPage', { page: made.id })
    expect(read.markdown).toContain('## Tagesordnung')
    expect(read.markdown).toContain(people.employee.name)
    await expect(employee.action('fromStarter', { starter: 'nope', parent: own })).rejects.toMatchObject({ status: 404 })
  })

  it('[S272] puts the starter pages of a new workspace in a place', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const place = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Fresh Start' })).id
    await employee.action('addStarters', { parent: place, language: 'en', today: '2027-01-02' })
    expect((await employee.action<Read>('readPage', { page: place })).children.map((c) => c.title).sort()).toEqual(['Meeting notes 2027-01-02', 'Project brief', 'Team home'].sort())
  })

  it('adds no starter pages when someone enters a workspace whose space is already there', async () => {
    const { company } = await employee.action<{ company: string }>('enter', {})
    const before = (await employee.action<Read>('readPage', { page: company })).children.length
    await employee.action('enter', { language: 'pl', today: '2027-01-02' })
    expect((await employee.action<Read>('readPage', { page: company })).children).toHaveLength(before)
  })
})
