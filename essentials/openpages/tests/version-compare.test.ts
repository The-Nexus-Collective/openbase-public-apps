import { beforeAll, describe, expect, it } from 'vitest'
import type { Block } from '../shared/blocks/types'
import type { PageVersion, VersionDiff } from '../server/versions'
import { blocksAmong } from '../server/versions'
import { as, prepared } from './helpers'

type Entered = { own: string }

const employee = as('employee')

const para = (id: string, words: string, children: Block[] = []): Block => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text: words, styles: {} }], children }) as Block

let own: string

describe('comparing versions', () => {
  beforeAll(async () => {
    own = (await employee.action<Entered>('enter', {})).own
  })

  it('takes the changed blocks with what is inside them, nested ones where they are', () => {
    const blocks = [para('a', 'one', [para('b', 'two')]), para('c', 'three', [para('d', 'four')])]
    expect(blocksAmong(blocks, new Set(['a', 'd'])).map((b) => b.id)).toEqual(['a', 'd'])
    expect(blocksAmong(blocks, new Set())).toEqual([])
  })

  const packing = prepared(async () => {
    const page = (await employee.action<{ id: string }>('createPage', { parent: own, title: 'Packing' })).id
    for (const body of ['Bring a tent.', 'Bring a tent and a stove.', 'Bring a stove.']) await employee.action('editPage', { id: page, body })
    return { page }
  })

  it('[S270] compares a version with any older one and gives its text and changed blocks to copy', async () => {
    const { page } = packing
    const { versions } = await employee.action<{ versions: PageVersion[] }>('versionHistory', { page })
    const oldest = versions.at(-1)!.id
    const [diff] = await Promise.all([
      employee.action<VersionDiff>('versionDiff', { page, file: versions[0]!.id, before: oldest }),
      expect(employee.action('versionDiff', { page, file: versions[0]!.id, before: 'not-a-version' })).rejects.toMatchObject({ status: 404 }),
    ])
    expect(diff.before).toBe(oldest)
    expect(diff.diff.filter((p) => p.op === 'removed').map((p) => p.text).join(' ')).toContain('tent')
    expect(diff.markdown).toBe('Bring a stove.')
    expect(diff.changedMarkdown).toContain('stove')
  })
})
