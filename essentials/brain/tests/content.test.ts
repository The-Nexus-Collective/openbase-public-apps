import { describe, expect, it } from 'vitest'
import type { Envelope } from '../shared/blocks/types'
import { as, client, contribute, fact, ingestAnswer, people, revisionsOf, script, settle } from './helpers'

type Entered = { own: string; company: string }
type Made = { id: string; slug: string }
type Read = { markdown: string }

const employee = as('employee')
const colleague = as('colleague')

const json = (envelope: unknown) => new Blob([typeof envelope === 'string' ? envelope : JSON.stringify(envelope)], { type: 'application/json' })
const text = (value: string) => ({ type: 'text', text: value, styles: {} })

async function contentOf(id: string): Promise<{ file: string; envelope: Envelope }> {
  const page = await employee.collection('pages').get(id)
  if (!page?.content) throw new Error('the page holds no content')
  return { file: page.content.id, envelope: JSON.parse(await (await employee.files.download(page.content.id)).text()) as Envelope }
}

async function saveFromEditor(id: string, envelope: unknown, by = employee) {
  const file = await by.files.upload(json(envelope), { collection: 'pages', field: 'content', name: 'page.json' })
  await by.collection('pages').update(id, { content: file })
  await settle()
  return file
}

async function extracted(id: string) {
  await client.triggers.fire('extract', `extract:${id}`)
  await settle()
  return employee.collection('pages').get(id)
}

describe('what a page says, as blocks', () => {
  const ids = { company: '', page: '' }

  it('[S68] writes the blocks with every change and leaves the blocks a change did not touch as they were', async () => {
    ids.company = (await employee.action<Entered>('enter', {})).company
    ids.page = (await employee.action<Made>('createPage', { parent: ids.company, title: 'Server Room' })).id
    expect((await employee.collection('pages').get(ids.page))?.content ?? null).toBeNull()

    await employee.action('editPage', { id: ids.page, body: '## Access\n\nBadge needed.\n\n## Cooling\n\nSet to 19 degrees.' })
    const first = await contentOf(ids.page)
    const page = await employee.collection('pages').get(ids.page)
    expect(page).toMatchObject({ body: '## Access\n\nBadge needed.\n\n## Cooling\n\nSet to 19 degrees.', extractedFrom: first.file, content: { contentType: 'application/json' } })
    expect(first.envelope.v).toBe(1)
    expect(first.envelope.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'heading', 'paragraph'])

    await employee.action('editPage', { id: ids.page, body: '## Access\n\nBadge needed.\n\n## Cooling\n\nSet to 21 degrees.' })
    const second = await contentOf(ids.page)
    expect(second.file).not.toBe(first.file)
    expect(second.envelope.blocks.slice(0, 3)).toEqual(first.envelope.blocks.slice(0, 3))
    expect(second.envelope.blocks[3]?.id).not.toBe(first.envelope.blocks[3]?.id)
    const versions = await employee.files.versions({ collection: 'pages', id: ids.page, field: 'content' })
    expect(versions.map((v) => v.id)).toEqual([second.file, first.file])
    expect((await revisionsOf(ids.page)).at(-1)).toMatchObject({ kind: 'manual_edit', contentBefore: first.file })
  })

  it('[S69] reads content saved without its text back into the body, the summary and the links', async () => {
    const { envelope } = await contentOf(ids.page)
    const saved = {
      ...envelope,
      blocks: [
        ...envelope.blocks,
        { id: 'new-1', type: 'paragraph', props: {}, content: [text('Spare fans are in the '), { type: 'pageMention', props: { slug: 'loading-dock', label: 'dock' } }, text('.')], children: [] },
      ],
    }
    const file = await saveFromEditor(ids.page, saved)
    const pending = await employee.collection('pages').get(ids.page)
    expect(pending?.content?.id).toBe(file.id)
    expect(pending?.extractedFrom).not.toBe(file.id)
    expect(pending?.body).not.toContain('Spare fans')
    expect((await employee.action<Read>('readPage', { page: ids.page })).markdown).toContain('Spare fans are in the [[loading-dock|dock]].')

    const after = await extracted(ids.page)
    expect(after).toMatchObject({ extractedFrom: file.id, bodyTruncated: false })
    expect(after?.body).toBe('## Access\n\nBadge needed.\n\n## Cooling\n\nSet to 21 degrees.\n\nSpare fans are in the [[loading-dock|dock]].')
    expect((await employee.collection('links').list({ where: { page: ids.page } })).map((l) => l.target)).toEqual(['loading-dock'])
    expect((await revisionsOf(ids.page)).filter((r) => r.kind === 'manual_edit')).toHaveLength(2)
  })

  it('[S70] keeps the last text when the file saved is no content, and the next change through the app puts it right', async () => {
    const before = await employee.collection('pages').get(ids.page)
    const file = await saveFromEditor(ids.page, 'not a page at all')
    const after = await extracted(ids.page)
    expect(after).toMatchObject({ body: before?.body, extractedFrom: file.id })
    expect((await employee.action<Read>('readPage', { page: ids.page })).markdown).toContain('Spare fans')

    await employee.action('editPage', { id: ids.page, body: '## Access\n\nBadge and key needed.' })
    const mended = await contentOf(ids.page)
    expect(mended.envelope.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph'])
    expect((await employee.collection('pages').get(ids.page))?.extractedFrom).toBe(mended.file)
  })

  it('[S71] restores a revision with the very blocks the page held then', async () => {
    const held = await contentOf(ids.page)
    await employee.action('editPage', { id: ids.page, body: '## Access\n\nNo entry during the audit.' })
    const edit = (await revisionsOf(ids.page)).at(-1)
    expect(edit?.contentBefore).toBe(held.file)

    await employee.action('revertPage', { page: ids.page, number: edit!.number })
    const restored = await contentOf(ids.page)
    expect(restored.file).not.toBe(held.file)
    expect(restored.envelope).toEqual(held.envelope)
    expect((await employee.collection('pages').get(ids.page))?.body).toBe('## Access\n\nBadge and key needed.')
  })

  it('[S72] refuses content from someone who may only view the page', async () => {
    const own = (await employee.action<Entered>('enter', {})).own
    const note = await employee.action<Made>('createPage', { parent: own, title: 'Rack Plan' })
    await employee.action('editPage', { id: note.id, body: 'Rack 4 is full.' })
    await employee.action('sharePage', { id: note.id, viewers: [people.colleague.id] })
    const held = await contentOf(note.id)

    expect(await (await colleague.files.download(held.file)).text()).toContain('Rack 4 is full.')
    const file = await colleague.files.upload(json({ v: 1, blocks: [], provenance: {} }), { collection: 'pages', field: 'content', name: 'page.json' })
    await expect(colleague.collection('pages').update(note.id, { content: file })).rejects.toMatchObject({ status: 403 })
    await expect(as('member').files.download(held.file)).rejects.toMatchObject({ status: 404 })
    expect((await contentOf(note.id)).file).toBe(held.file)
  })

  it('[S73] keeps the start of a text too long for a body, reads the whole, and never rewrites it from the start alone', async () => {
    const long = await employee.action<Made>('createPage', { parent: ids.company, title: 'Maintenance Log' })
    const line = 'Насос проверен, показания в норме. '.repeat(30).trim()
    const blocks = Array.from({ length: 80 }, (_, i) => ({ id: `p${i}`, type: 'paragraph', props: {}, content: [text(`Entry ${i}. ${line}`)], children: [] }))
    await saveFromEditor(long.id, { v: 1, blocks, provenance: {} })
    const page = await extracted(long.id)
    expect(page?.bodyTruncated).toBe(true)
    expect(page?.body?.length).toBeLessThanOrEqual(50_000)
    expect(page?.body).toMatch(/^Entry 0\. /)
    expect(page?.body?.endsWith('норме.')).toBe(true)
    expect((await employee.action<Read>('readPage', { page: long.id })).markdown).toContain('Entry 79. ')
    expect(page?.body).not.toContain('Entry 79. ')

    await script([ingestAnswer([{ action: 'insert', targetPageSlug: 'maintenance-log', sectionHeading: 'Notes', markdown: 'The spare pump arrived.' }])])
    await contribute({ title: 'Maintenance log', content: fact('The spare pump for the maintenance log arrived on Tuesday.') }, employee)
    await settle()
    const { envelope } = await contentOf(long.id)
    expect(envelope.blocks.slice(0, 80).map((b) => b.id)).toEqual(blocks.map((b) => b.id))
    expect(envelope.blocks).toHaveLength(81)
    expect(envelope.blocks[80]?.content).toEqual([text('→ '), { type: 'pageMention', props: { slug: 'maintenance-log-2', label: '' } }])
    expect(await employee.collection('pages').get(long.id)).toMatchObject({ bodyTruncated: true })
    const [next] = await employee.collection('pages').list({ where: { slug: 'maintenance-log-2' }, limit: 1 })
    expect(next?.body).toContain('The spare pump arrived.')

    await script([ingestAnswer([{ action: 'merge_pages', targetPageSlug: 'maintenance-log', mergeFromSlugs: ['maintenance-log-2'], mergedBody: '## Log\n\nEverything in two lines.' }])])
    const merge = await contribute({ title: 'Maintenance log', content: fact('The maintenance log and its second page describe the same pump.') }, employee)
    await settle()
    const audit = (await employee.collection('contributions').get(merge.id))?.audit as { candidateSlugs?: string[] }
    expect(audit.candidateSlugs).toEqual(expect.arrayContaining(['maintenance-log', 'maintenance-log-2']))
    expect((await contentOf(long.id)).envelope.blocks).toHaveLength(81)
    expect((await employee.collection('pages').get(next!.id))?.status).toBe('active')
  })

  it('[S74] does not fold a page the ingest was shown only the start of', async () => {
    const sailings = Array.from({ length: 120 }, (_, i) => `Sailing ${i} leaves the east quay at ${String(5 + (i % 18)).padStart(2, '0')}:10.`)
    const long = await employee.action<Made>('createPage', { parent: ids.company, title: 'Ferry Timetable' })
    await employee.action('editPage', { id: long.id, body: `## Sailings\n\n${sailings.join('\n\n')}` })
    const short = await employee.action<Made>('createPage', { parent: ids.company, title: 'Ferry Times' })
    await employee.action('editPage', { id: short.id, body: '## Sailings\n\nThe first ferry leaves at 05:10.' })
    const folded = '## Sailings\n\nFerries leave all day.'

    for (const [target, source] of [['ferry-timetable', 'ferry-times'], ['ferry-times', 'ferry-timetable']] as const) {
      await script([ingestAnswer([{ action: 'merge_pages', targetPageSlug: target, mergeFromSlugs: [source], mergedBody: folded }])])
      const merge = await contribute({ title: 'Ferry timetable', content: fact('The ferry timetable and the ferry times describe the same sailings.') }, employee)
      await settle()
      const audit = (await employee.collection('contributions').get(merge.id))?.audit as { candidateSlugs?: string[] }
      expect(audit.candidateSlugs, target).toEqual(expect.arrayContaining(['ferry-timetable', 'ferry-times']))
      expect(await employee.collection('pages').get(long.id), target).toMatchObject({ status: 'active', body: expect.stringContaining('Sailing 119 leaves') })
      expect(await employee.collection('pages').get(short.id), target).toMatchObject({ status: 'active', body: expect.stringContaining('The first ferry leaves at 05:10.') })
    }
  })
})
