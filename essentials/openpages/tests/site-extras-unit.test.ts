import { describe, expect, it } from 'vitest'
import { iconHtml } from '../server/pages'
import { plainSnippet } from '../server/site'
import { foldersOf, planExport } from '../server/workspace-export'

const row = (id: string, title: string, parent: string | null = null, more: { kind?: 'page' | 'space' | 'database' | 'row'; template?: boolean; noExport?: boolean } = {}) => ({ id, slug: `s-${id}`, title, parent, ...more })

describe('planning a workspace export', () => {
  it('places every page under the page above it, with names that never clash in a folder', () => {
    const plan = planExport([row('a', 'Team', null, { kind: 'space' }), row('b', 'Notes', 'a'), row('c', 'notes', 'a'), row('d', 'Tasks', 'a', { kind: 'database' }), row('e', 'Fix it', 'd', { kind: 'row' }), row('f', 'Template', 'd', { kind: 'row', template: true })])
    expect(plan.pages.map((p) => p.path)).toEqual(['Team.md', 'Team/Notes.md', 'Team/notes 2.md', 'Team/Tasks.md', 'Team/Tasks/Fix it.md'])
    expect(plan.cut).toBe(false)
  })

  it('puts pages whose place the person cannot read at the top, leaves out spaces that may not be exported, and stops at the limit', () => {
    const plan = planExport([row('a', 'Shared alone', 'hidden'), row('b', 'Closed', null, { kind: 'space', noExport: true }), row('c', 'Inside closed', 'b'), row('d', 'Open', null, { kind: 'space' }), row('e', 'One', 'd'), row('g', 'Two', 'd')], 3)
    expect(plan.pages.map((p) => p.path)).toEqual(['Shared alone.md', 'Open.md', 'Open/One.md'])
    expect(plan.cut).toBe(true)
  })

  it('keeps the names of the pages in a folder free for the files placed there later', () => {
    const folderOf = foldersOf([{ id: 'a', slug: 'a', path: 'Team.md' }, { id: 'b', slug: 'b', path: 'Team/Notes.md' }])
    expect(folderOf('Team').file('Notes.md')).toBe('Notes 2.md')
    expect(folderOf('Team').file('photo.png')).toBe('photo.png')
  })
})

describe('the published site', () => {
  it('names the site icon in the head, escaped', () => {
    expect(iconHtml({ id: 'f1', contentType: 'image/png' }, (p) => `https://x.example${p}`)).toBe('<link rel="icon" type="image/png" href="https://x.example/api/_files/f1">')
    expect(iconHtml(null, (p) => p)).toBe('')
  })

  it('shows search matches as plain words', () => {
    expect(plainSnippet('## The **travel** rules ![map](file:x) see [the guide](/p/guide)')).toBe('The travel rules see the guide')
  })
})
