import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { EMPTY, parseContents } from '../../src/item'
import { textFor, type Language } from '../../src/strings'
import { found, localKeywords, matchesQuery, parseQuery, removedTags, renamedTags, tagTree } from '../../src/search'

type Vectors = {
  format: string
  keywords: Record<Language, string[]>
  items: Array<{ id: string; vault: string; payload: unknown }>
  queries: Array<{ language: Language; query: string; parsed: unknown; matches: string[] }>
  trees: Array<{ tags: string[][]; rows: unknown }>
  renames: Array<{ tags: string[]; from: string; to: string; result: string[] }>
  deletes: Array<{ tags: string[]; tag: string; result: string[] }>
}
const path = fileURLToPath(new URL('../../desktop/vectors/search.json', import.meta.url))
const table = JSON.parse(readFileSync(path, 'utf8')) as Vectors
const items = table.items.map((item) => ({ ...item, content: parseContents(item.payload) }))
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

it('reads the shared search table', () => {
  expect(table.format).toBe('vault-search-v1')
  expect(Object.keys(table.keywords).sort()).toEqual(['de', 'en', 'nb', 'pl'])
})

it.each(Object.entries(table.keywords))('keeps the %s filter keywords in the strings, as Vault for Mac does', (language, words) => {
  expect(localKeywords(textFor(language as Language))).toEqual(words)
})

it.each(table.queries.map((c) => [c.language, c.query, c] as const))('parses and matches %s %j as Vault for Mac does', (language, query, c) => {
  const t = textFor(language)
  const parsed = parseQuery(query, localKeywords(t))
  expect(parsed).toEqual(c.parsed)
  expect(items.filter((item) => matchesQuery(item.content, item.vault, parsed, textFor('en'))).map((item) => item.id).sort()).toEqual(c.matches)
})

it('builds nested tag trees, renames and deletes tags as Vault for Mac does', () => {
  for (const tree of table.trees) {
    expect(tagTree(tree.tags.map((tags) => ({ tags })), (a, b) => collator.compare(a, b))).toEqual(tree.rows)
  }
  for (const c of table.renames) expect(renamedTags(c.tags, c.from, c.to)).toEqual(c.result)
  for (const c of table.deletes) expect(removedTags(c.tags, c.tag)).toEqual(c.result)
})

it('finds the default type and safe custom fields without searching private types', () => {
  const item = { ...EMPTY, title: 'Synthetic account', notes: 'Team note', sections: [
    { title: 'Details', fields: [{ label: 'Department', value: 'Studio', concealed: false }, { label: 'PIN label', value: 'test-secret', concealed: false, kind: 'pin' }] },
  ] }
  expect(found(item, 'login', textFor('en'))).toBe(true)
  expect(found(item, 'studio', textFor('en'))).toBe(true)
  expect(found(item, 'pin label', textFor('en'))).toBe(true)
  expect(found(item, 'test-secret', textFor('en'))).toBe(false)
})
