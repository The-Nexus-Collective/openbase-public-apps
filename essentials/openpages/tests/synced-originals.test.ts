import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, home } from './helpers'

type Block = { id: string; type: string; content?: { text?: string }[] }

const employee = as('employee')
const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

let place = ''
beforeAll(async () => {
  place = await home(employee)
})

const create = async (title: string) => (await employee.action<{ id: string }>('createPage', { parent: place, title })).id
const edit = (id: string, body: string) => employee.action<{ content: FileRef }>('editPage', { id, body })

async function blocksIn(content: FileRef | null | undefined): Promise<Block[]> {
  if (!content) return []
  return JSON.parse(await (await employee.files.download(content.id)).text()).blocks
}

async function blocksOf(page: string): Promise<Block[]> {
  const record = await employee.collection('pages').get(page)
  return blocksIn(record?.content as FileRef | null | undefined)
}

const rota = { v: 1, blocks: [{ id: 'b1', type: 'paragraph', props: {}, content: [{ type: 'text', text: 'On call: Ann', styles: {} }], children: [] }], provenance: {} }

async function syncedPair(locked = false) {
  const [source, host, file] = await Promise.all([
    create('Rota'),
    create('Weekly'),
    employee.files.upload(new Blob([JSON.stringify(rota)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' }),
  ])
  await employee.collection('pages').update(source, { content: file })
  await edit(host, `Intro\n\n[Rota](/pages/${source}#b1 "synced")`)
  if (locked) await employee.action('setPageOptions', { id: host, locked: true })
  return { source, block: 'b1', host }
}

describe('the original of a synced block', () => {
  describe('a block shown on another page', () => {
    const at = { source: '', block: '', host: '' }
    beforeAll(async () => {
      Object.assign(at, await syncedPair())
    })

    it('counts the pages that show it, and Unsync all gives each its own copy', async () => {
      const { source, block, host } = at
      expect((await employee.action<{ copies: unknown[] }>('pageSide', { page: source })).copies).toEqual([{ block, pages: 1 }])

      expect(await employee.action('unsyncAll', { page: source, block })).toEqual({ unsynced: 1, skipped: 0 })
      const [after, copies] = await Promise.all([blocksOf(host), employee.action<{ copies: unknown[] }>('pageSide', { page: source })])
      expect(after.map((b) => b.type)).toEqual(['paragraph', 'paragraph'])
      expect(after[1]).toMatchObject({ content: [{ text: 'On call: Ann' }] })
      expect(after[1]!.id).not.toBe(block)
      expect(copies.copies).toEqual([])
    })
  })

  describe('a block with a picture shown on another page', () => {
    const at = { source: '', host: '', block: '', file: null as unknown as FileRef }
    beforeAll(async () => {
      const [source, file, host] = await Promise.all([
        create('Floor Plan'),
        employee.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'assets', field: 'file', name: 'plan.png' }),
        create('Office'),
      ])
      await employee.action('attachAsset', { page: source, file })
      const [block] = await blocksIn((await edit(source, `![plan](file:${file.id})`)).content)
      await edit(host, `[Floor Plan](/pages/${source}#${block!.id} "synced")`)
      Object.assign(at, { source, host, block: block!.id, file })
    })

    it('gives one copy its own pictures with Unsync', async () => {
      const { source, host, file, block } = at
      const { blocks } = await employee.action<{ blocks: { type: string; props: { url?: string } }[] }>('unsyncCopy', { page: host, source, block })
      const url = blocks[0]!.props.url!
      expect(blocks[0]!.type).toBe('image')
      expect(url).not.toBe(`file:${file.id}`)
      expect((await employee.collection('assets').list({ where: { page: host } })).map((a) => `file:${(a.file as FileRef).id}`)).toEqual([url])
    })
  })

  describe('a block shown on a locked page', () => {
    const at = { source: '', block: '', host: '' }
    beforeAll(async () => {
      Object.assign(at, await syncedPair(true))
    })

    it('leaves a locked page synced and says so', async () => {
      const { source, block, host } = at
      expect(await employee.action('unsyncAll', { page: source, block })).toEqual({ unsynced: 0, skipped: 1 })
      expect((await blocksOf(host)).map((b) => b.type)).toContain('synced')
    })
  })
})
