import { beforeAll, describe, expect, it } from 'vitest'
import { holdsPhrases, phrasesOf } from '../server/search'
import { as, prepared } from './helpers'

type Entered = { own: string; company: string }
type Hits = { hits: { page: string; title: string; excerpt?: string }[] }

const employee = as('employee')

async function write(parent: string, title: string, body: string) {
  const page = await employee.action<{ id: string }>('createPage', { parent, title })
  await employee.action('editPage', { id: page.id, body })
  return page.id
}

let own: string

describe('search options', () => {
  beforeAll(async () => {
    own = (await employee.action<Entered>('enter', {})).own
  })

  it('reads words in double quotes as one exact phrase', () => {
    expect(phrasesOf('"blue whale" migration')).toEqual({ phrases: ['blue whale'], rest: 'migration' })
    expect(phrasesOf('a "half open')).toEqual({ phrases: [], rest: 'a half open' })
    expect(holdsPhrases('The Blue\nwhale sings', ['blue whale'])).toBe(true)
    expect(holdsPhrases('The whale is blue', ['blue whale'])).toBe(false)
  })

  const logs = prepared(async () => {
    const first = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Harbour Log One' })).id
    const [, third] = await Promise.all([
      write(own, 'Harbour Log Two', 'The ferry leaves at night, and the night bus waits.'),
      write(own, 'Harbour Log Three', 'Ask about the night ferry at the kiosk.'),
    ])
    await employee.action('editPage', { id: first, body: 'The night ferry leaves at eleven from pier four.' })
    return { first, third }
  })

  it('[S266] finds only pages with the exact phrase, newest first or last edited first when asked, within a time span', async () => {
    const { first, third } = logs

    const [exact, created, edited, past, titles] = await Promise.all([
      employee.action<Hits>('search', { query: '"night ferry"', within: own }),
      employee.action<Hits>('search', { query: '"night ferry"', within: own, sort: 'created' }),
      employee.action<Hits>('search', { query: '"night ferry"', within: own, sort: 'edited' }),
      employee.action<Hits>('search', { query: '"night ferry"', within: own, until: '2000-01-01T00:00:00.000Z' }),
      employee.action<Hits>('search', { query: 'ferry', titleOnly: true, within: own }),
    ])
    expect(exact.hits.map((h) => h.page).sort()).toEqual([first, third].sort())
    expect(exact.hits.find((h) => h.page === third)?.excerpt).toContain('night ferry')
    expect(created.hits.map((h) => h.page)).toEqual([third, first])
    expect(edited.hits.map((h) => h.page)).toEqual([first, third])
    expect(past.hits).toEqual([])
    expect(titles.hits).toEqual([])
  })
})
