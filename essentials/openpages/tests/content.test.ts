import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import type { Envelope } from '../shared/blocks/types'
import { fromMarkdown } from '../shared/blocks/markdown'
import { as, client, people, revisionsOf, settle } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string }
type Read = { markdown: string }
type Edited = { version: number; body: string; content: { id: string } | null; extractedFrom: string | null }

const employee = as('employee')
const colleague = as('colleague')

const json = (envelope: unknown) => new Blob([typeof envelope === 'string' ? envelope : JSON.stringify(envelope)], { type: 'application/json' })
const text = (value: string) => ({ type: 'text', text: value, styles: {} })

const NINETEEN = '## Access\n\nBadge needed.\n\n## Cooling\n\nSet to 19 degrees.'
const TWENTY_ONE = '## Access\n\nBadge needed.\n\n## Cooling\n\nSet to 21 degrees.'

let ids: Entered = { own: '', company: '' }
beforeAll(async () => {
  ids = await employee.action<Entered>('enter', {})
})

const create = async (parent: string, title: string) => (await employee.action<Made>('createPage', { parent, title })).id
const edit = (id: string, body: string) => employee.action<Edited>('editPage', { id, body })
const upload = (envelope: unknown, by = employee) => by.files.upload(json(envelope), { collection: 'pages', field: 'content', name: 'page.json' })

async function download(file: string): Promise<{ file: string; envelope: Envelope }> {
  return { file, envelope: JSON.parse(await (await employee.files.download(file)).text()) as Envelope }
}


const spareFans = () => {
  const { blocks, provenance } = fromMarkdown(TWENTY_ONE)
  return {
    v: 1,
    provenance,
    blocks: [
      ...blocks,
      { id: 'new-1', type: 'paragraph', props: {}, content: [text('Spare fans are in the '), { type: 'pageMention', props: { slug: 'loading-dock', label: 'dock' } }, text('.')], children: [] },
    ],
  }
}

async function serverRoom(): Promise<{ page: string; held: Edited }> {
  const page = await create(ids.company, 'Server Room')
  await edit(page, NINETEEN)
  return { page, held: await edit(page, TWENTY_ONE) }
}

describe('what a page says, as blocks', () => {
  it('[S68] writes the blocks with a change', async () => {
    const page = await create(ids.company, 'Server Room')
    expect((await employee.collection('pages').get(page))?.content ?? null).toBeNull()

    const edited = await edit(page, NINETEEN)
    const first = await download(edited.content!.id)
    expect(edited).toMatchObject({ body: NINETEEN, extractedFrom: first.file, content: { contentType: 'application/json' } })
    expect(first.envelope.v).toBe(1)
    expect(first.envelope.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'heading', 'paragraph'])
  })

  it('[S68] writes the blocks with every change and leaves the blocks a change did not touch as they were', async () => {
    const page = await create(ids.company, 'Server Room')
    const once = await edit(page, NINETEEN)
    const again = await edit(page, TWENTY_ONE)
    const [first, second, versions, revisions] = await Promise.all([
      download(once.content!.id),
      download(again.content!.id),
      employee.files.versions({ collection: 'pages', id: page, field: 'content' }),
      revisionsOf(page),
    ])
    expect(second.file).not.toBe(first.file)
    expect(second.envelope.blocks.slice(0, 3)).toEqual(first.envelope.blocks.slice(0, 3))
    expect(second.envelope.blocks[3]?.id).not.toBe(first.envelope.blocks[3]?.id)
    expect(versions.map((v) => v.id)).toEqual([second.file, first.file])
    expect(revisions.at(-1)).toMatchObject({ kind: 'manual_edit', contentBefore: first.file })
  })

  it('[S69] reads content saved without its text into the markdown before the body has it', async () => {
    const [{ page }, file] = await Promise.all([serverRoom(), upload(spareFans())])
    await employee.collection('pages').update(page, { content: file })
    const [pending, read] = await Promise.all([employee.collection('pages').get(page), employee.action<Read>('readPage', { page })])
    expect(pending?.content?.id).toBe(file.id)
    expect(pending?.extractedFrom).not.toBe(file.id)
    expect(pending?.body).not.toContain('Spare fans')
    expect(read.markdown).toContain('Spare fans are in the [[loading-dock|dock]].')
  })

  describe('once the content saved is read', () => {
    const line = 'Насос проверен, показания в норме. '.repeat(30).trim()
    const long = { v: 1, blocks: Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, type: 'paragraph', props: {}, content: [text(`Entry ${i}. ${line}`)], children: [] })), provenance: {} }
    type Saved = { page: string; file: FileRef; body?: string }
    const saved = {} as Record<'fans' | 'garbage' | 'long', Saved>

    beforeAll(async () => {
      const [fans, garbage, longPage] = await Promise.all([
        Promise.all([serverRoom(), upload(spareFans())]).then(([{ page }, file]): Saved => ({ page, file })),
        Promise.all([create(ids.company, 'Server Room'), upload('not a page at all')]).then(async ([page, file]): Promise<Saved> => ({ page, file, body: (await edit(page, TWENTY_ONE)).body })),
        Promise.all([create(ids.company, 'Maintenance Log'), upload(long)]).then(([page, file]): Saved => ({ page, file })),
      ])
      Object.assign(saved, { fans, garbage, long: longPage })
      await Promise.all([fans, garbage, longPage].map((s) => employee.collection('pages').update(s.page, { content: s.file })))
      await settle()
      await Promise.all([fans, garbage, longPage].map((s) => client.triggers.fire('extract', `extract:${s.page}`)))
      await settle()
    })

    it('[S69] reads content saved without its text back into the body, the summary and the links', async () => {
      const { page, file } = saved.fans
      const [after, links, revisions] = await Promise.all([employee.collection('pages').get(page), employee.collection('links').list({ where: { page } }), revisionsOf(page)])
      expect(after).toMatchObject({ extractedFrom: file.id, bodyTruncated: false })
      expect(after?.body).toBe(`${TWENTY_ONE}\n\nSpare fans are in the [[loading-dock|dock]].`)
      expect(links.map((l) => l.target)).toEqual(['loading-dock'])
      expect(revisions.filter((r) => r.kind === 'manual_edit')).toHaveLength(2)
    })

    it('[S70] keeps the last text when the file saved is no content', async () => {
      const { page, file, body } = saved.garbage
      const [after, read] = await Promise.all([employee.collection('pages').get(page), employee.action<Read>('readPage', { page })])
      expect(after).toMatchObject({ body, extractedFrom: file.id })
      expect(read.markdown).toContain('Set to 21 degrees.')
    })

    it('[S73] keeps the start of a text too long for a body, and reads the whole', async () => {
      const { page: id } = saved.long
      const [page, read] = await Promise.all([employee.collection('pages').get(id), employee.action<Read>('readPage', { page: id })])
      expect(page?.bodyTruncated).toBe(true)
      expect(page?.body?.length).toBeLessThanOrEqual(50_000)
      expect(page?.body).toMatch(/^Entry 0\. /)
      expect(page?.body?.endsWith('норме.')).toBe(true)
      expect(read.markdown).toContain('Entry 29. ')
      expect(page?.body).not.toContain('Entry 29. ')
    })
  })

  it('[S70] puts content that is no page right with the next change through the app', async () => {
    const [page, file] = await Promise.all([create(ids.company, 'Server Room'), upload('not a page at all')])
    await edit(page, TWENTY_ONE)
    await employee.collection('pages').update(page, { content: file })
    const edited = await edit(page, '## Access\n\nBadge and key needed.')
    const mended = await download(edited.content!.id)
    expect(mended.envelope.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph'])
    expect(edited.extractedFrom).toBe(mended.file)
  })

  it('[S71] restores a revision with the very blocks the page held then', async () => {
    const page = await create(ids.company, 'Server Room')
    const last = await edit(page, TWENTY_ONE)
    await edit(page, '## Access\n\nNo entry during the audit.')
    const [held, revisions] = await Promise.all([download(last.content!.id), revisionsOf(page), employee.action('revertPage', { page, number: last.version })])
    expect(revisions.find((r) => r.number === last.version)?.contentBefore).toBe(held.file)

    const reverted = await employee.collection('pages').get(page)
    const restored = await download(reverted!.content!.id)
    expect(restored.file).not.toBe(held.file)
    expect(restored.envelope).toEqual(held.envelope)
    expect(reverted?.body).toBe(TWENTY_ONE)
  })

  it('[S72] refuses content from someone who may only view the page', async () => {
    const [note, file] = await Promise.all([create(ids.own, 'Rack Plan'), colleague.files.upload(json({ v: 1, blocks: [], provenance: {} }), { collection: 'pages', field: 'content', name: 'page.json' })])
    const held = (await edit(note, 'Rack 4 is full.')).content!.id
    await employee.action('sharePage', { id: note, viewers: [people.colleague.id] })

    await Promise.all([
      expect(colleague.files.download(held).then((d) => d.text())).resolves.toContain('Rack 4 is full.'),
      expect(colleague.collection('pages').update(note, { content: file })).rejects.toMatchObject({ status: 403 }),
      expect(as('member').files.download(held)).rejects.toMatchObject({ status: 404 }),
    ])
    expect((await employee.collection('pages').get(note))?.content?.id).toBe(held)
  })

})
