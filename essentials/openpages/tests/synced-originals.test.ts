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

async function syncedPair() {
  const [source, host, locked, file] = await Promise.all([
    create('Rota'),
    create('Weekly'),
    create('Weekly locked'),
    employee.files.upload(new Blob([JSON.stringify(rota)], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' }),
  ])
  await employee.collection('pages').update(source, { content: file })
  await Promise.all([edit(host, `Intro\n\n[Rota](/pages/${source}#b1 "synced")`), edit(locked, `[Rota](/pages/${source}#b1 "synced")`)])
  await employee.action('setPageOptions', { id: locked, locked: true })
  return { source, block: 'b1', host, locked }
}

describe('the original of a synced block', () => {
  describe('a block shown on another page', () => {
    const at = { source: '', block: '', host: '', locked: '' }
    beforeAll(async () => {
      Object.assign(at, await syncedPair())
    })

    it('counts the pages that show it, and Unsync all gives each its own copy but leaves a locked page synced and says so', async () => {
      const { source, block, host, locked } = at
      expect((await employee.action<{ copies: unknown[] }>('pageSide', { page: source })).copies).toEqual([{ block, pages: 2 }])

      expect(await employee.action('unsyncAll', { page: source, block })).toEqual({ unsynced: 1, skipped: 1 })
      const [after, still, copies] = await Promise.all([blocksOf(host), blocksOf(locked), employee.action<{ copies: unknown[] }>('pageSide', { page: source })])
      expect(still.map((b) => b.type)).toContain('synced')
      expect(after.map((b) => b.type)).toEqual(['paragraph', 'paragraph'])
      expect(after[1]).toMatchObject({ content: [{ text: 'On call: Ann' }] })
      expect(after[1]!.id).not.toBe(block)
      expect(copies.copies).toEqual([{ block, pages: 1 }])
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
})
