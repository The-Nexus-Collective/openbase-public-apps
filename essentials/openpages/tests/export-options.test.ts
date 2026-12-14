import { describe, expect, it } from 'vitest'
import type { Exported } from '../server/exporting'
import { withComments, withoutFiles } from '../src/exporting'
import { asArchive, withRetries } from '../src/import-notion'

const exported: Exported = {
  pages: [{ id: 'p1', title: 'Trip', path: 'Trip.md', markdown: '# Trip\n\n![Map](Trip/map.png)\n\nSee [the plan](Trip/plan.pdf) and [the site](https://example.com).\n' }],
  tables: [],
  files: [
    { path: 'Trip/map.png', file: 'f1', name: 'map.png' },
    { path: 'Trip/plan.pdf', file: 'f2', name: 'plan.pdf' },
  ],
}

describe('export choices', () => {
  it('leaves out files and images, keeping the words of links to them', () => {
    const bare = withoutFiles(exported)
    expect(bare.files).toEqual([])
    expect(bare.pages[0]!.markdown).toBe('# Trip\n\nSee the plan and [the site](https://example.com).\n')
  })

  it('adds the comments of each page with their replies under them', () => {
    const comments = new Map([
      [
        'p1',
        [
          { id: 'c1', author: 'u1', text: 'Is @[Ann](person:u2) coming?', at: '2026-01-01T10:00:00Z', quote: 'the plan', thread: null },
          { id: 'c2', author: null, text: 'Yes', at: '2026-01-01T11:00:00Z', quote: null, thread: 'c1' },
        ],
      ],
    ])
    const out = withComments(exported, comments, { heading: 'Comments', someone: 'Someone', name: (id) => (id === 'u1' ? 'Bo' : '?'), date: (iso) => iso.slice(0, 10) })
    expect(out.pages[0]!.markdown).toContain('## Comments\n\n- **Bo** · 2026-01-01 · “the plan”: Is @Ann coming?\n  - **Someone** · 2026-01-01: Yes\n')
  })

  it('wraps a single file in an archive to bring it in, and keeps an archive as it is', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 3, 4])
    expect(await asArchive('export.zip', zip)).toBe(zip)
    expect([...(await asArchive('notes.enex', new Uint8Array([1]))).slice(0, 2)]).toEqual([0x50, 0x4b])
  })

  it('tries an import step again after a passing failure, and gives up after the last wait', async () => {
    let calls = 0
    const flaky = async () => {
      calls++
      if (calls < 3) throw new Error('HTTP 503')
      return 'done'
    }
    expect(await withRetries(flaky, [0, 0, 0])).toBe('done')
    expect(calls).toBe(3)
    await expect(withRetries(() => Promise.reject(new Error('HTTP 503')), [0, 0])).rejects.toThrow('HTTP 503')
  })
})
