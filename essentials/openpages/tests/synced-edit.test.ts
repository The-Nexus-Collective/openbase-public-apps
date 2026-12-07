import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { digestOf } from '../shared/digest'
import { as, prepared } from './helpers'

type Block = { id: string; type: string; props: Record<string, unknown>; content: { type: string; text: string; styles: Record<string, unknown> }[]; children: Block[] }
type Synced = { synced: { page: string; block: string; blocks: Block[] }[] }

const employee = as('employee')
const colleague = as('colleague')

const edited = (id: string, body: string) => employee.action<{ content: FileRef | null }>('editPage', { id, body })
const blocksOf = async (content: FileRef) => JSON.parse(await (await employee.files.download(content.id)).text()).blocks as Block[]

async function pair(text: string) {
  const { own, company } = await employee.action<{ own: string; company: string }>('enter', {})
  const [source, host] = await Promise.all([employee.action<{ id: string }>('createPage', { parent: own, title: 'Rota' }), employee.action<{ id: string }>('createPage', { parent: company, title: 'Team' })])
  const [first] = await blocksOf((await edited(source.id, text)).content!)
  await edited(host.id, `[Rota](/pages/${source.id}#${first!.id} "synced")`)
  return { source: source.id, host: host.id, block: first! }
}

const words = (block: Block, text: string): Block => ({ ...block, content: [{ type: 'text', text, styles: {} }] })
const textOf = async (page: string) => {
  const record = await employee.collection('pages').get(page)
  return (await blocksOf(record!.content as FileRef))[0]!.content.map((c) => c.text).join('')
}

describe('editing a synced block where it is shown', () => {
  const at = prepared(() => pair('Week 48 is Kim.'))

  it('writes the change to the page the block comes from', async () => {
    const { source, host, block } = await pair('Week 50 is Ann.')
    await employee.action('editSyncedBlock', { page: host, source, block: block.id, blocks: [words(block, 'Week 50 is Ola.')], base: digestOf(JSON.stringify(block)) })
    const [text, shown] = await Promise.all([textOf(source), employee.action<Synced>('pageSide', { page: host })])
    expect(text).toBe('Week 50 is Ola.')
    expect(shown.synced[0]!.blocks[0]!.content[0]!.text).toBe('Week 50 is Ola.')
  })

  it('refuses the change when the block changed since it was opened', async () => {
    const stale = words(at.block, 'Someone else wrote this.')
    await expect(employee.action('editSyncedBlock', { page: at.host, source: at.source, block: at.block.id, blocks: [words(at.block, 'Mine')], base: digestOf(JSON.stringify(stale)) })).rejects.toMatchObject({ status: 409 })
  })

  it('refuses someone who may not change the source page', async () => {
    await expect(colleague.action('editSyncedBlock', { page: at.host, source: at.source, block: at.block.id, blocks: [words(at.block, 'Theirs')] })).rejects.toMatchObject({ status: 409 })
  })

  it('refuses while the source page is locked', async () => {
    const { source, host, block } = await pair('Week 51 is Per.')
    await employee.action('setPageOptions', { id: source, locked: true })
    await expect(employee.action('editSyncedBlock', { page: host, source, block: block.id, blocks: [words(block, 'Locked out')] })).rejects.toMatchObject({ status: 409 })
  })

  it('shows the synced blocks the editor names while the saved content has no text yet', async () => {
    const [record, { company }] = await Promise.all([employee.collection('pages').get(at.host), employee.action<{ company: string }>('enter', {})])
    const [saved, copy] = await Promise.all([employee.files.download((record!.content as FileRef).id).then((r) => r.text()), employee.action<{ id: string }>('createPage', { parent: company, title: 'Team copy' })])
    const file = await employee.files.upload(new Blob([saved], { type: 'application/json' }), { collection: 'pages', field: 'content', name: 'page.json' })
    await employee.collection('pages').update(copy.id, { content: file })
    const [unnamed, shown] = await Promise.all([employee.action<Synced>('pageSide', { page: copy.id }), employee.action<Synced>('pageSide', { page: copy.id, extra: [{ page: at.source, block: at.block.id }] })])
    expect(unnamed.synced).toEqual([])
    expect(shown.synced.map((s) => [s.page, s.block])).toEqual([[at.source, at.block.id]])
    expect(shown.synced[0]!.blocks).toHaveLength(1)
  })

  it('refuses a block with another id', async () => {
    await expect(employee.action('editSyncedBlock', { page: at.host, source: at.source, block: at.block.id, blocks: [{ ...words(at.block, 'Other'), id: 'other' }] })).rejects.toMatchObject({ status: 422 })
  })
})
