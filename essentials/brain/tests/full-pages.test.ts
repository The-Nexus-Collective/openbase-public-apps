import { describe, expect, it } from 'vitest'
import { bodyFits, continuedOn, MAX_PAGE_BODY_CHARS, splitBody, withContinuation } from '../server/wiki'
import { client, contribute, fact, ingestAnswer, pageBySlug, revisionsOf, script, settle } from './helpers'

const section = (heading: string, chars: number) => `## ${heading}\n\n${'Timetable entry. '.repeat(Math.ceil(chars / 17)).slice(0, chars).trim()}`

describe('full pages', () => {
  it('splits a body too long for one page between sections, keeping every section', () => {
    const body = Array.from({ length: 6 }, (_, i) => section(`Route ${i + 1}`, 20_000)).join('\n\n')
    const parts = splitBody(body)
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) expect(bodyFits(withContinuation(part, 'ferry-timetable-2'))).toBe(true)
    expect(parts.join('\n\n')).toBe(body)
    expect(parts.every((p) => p.startsWith('## Route'))).toBe(true)
  })

  it('cuts a single section too long for one page between paragraphs', () => {
    const paragraphs = Array.from({ length: 8 }, (_, i) => `Paragraph ${i}: ${'x'.repeat(9_000)}`)
    const parts = splitBody(`## Long\n\n${paragraphs.join('\n\n')}`)
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) expect(bodyFits(part)).toBe(true)
    for (const p of paragraphs) expect(parts.some((part) => part.includes(p))).toBe(true)
  })

  it('counts bytes, not only characters', () => {
    expect(bodyFits('a'.repeat(MAX_PAGE_BODY_CHARS))).toBe(true)
    expect(bodyFits('ü'.repeat(30_000))).toBe(false)
    expect(continuedOn(withContinuation('## A\n\ntext', 'a-2'))).toBe('a-2')
  })

  it('[S38] continues a full page on a linked page instead of growing it past one record', async () => {
    await script([ingestAnswer([{ action: 'insert', targetPageSlug: null, newPageTitle: 'Ferry Timetable', sectionHeading: 'Route 1', markdown: 'Boats leave hourly.' }])])
    await contribute({ title: 'Ferry', content: fact('Ferries to the island leave hourly.') })
    await settle()
    const page = await pageBySlug('ferry-timetable')
    const long = [section('Route 1', 24_000), section('Route 2', 24_000)].join('\n\n')
    await client.action('editPage', { id: page.id, body: long })

    await script([ingestAnswer([{ action: 'insert', targetPageSlug: 'ferry-timetable', sectionHeading: 'Route 3', markdown: `Night boats leave at midnight. ${'Extra detail. '.repeat(200)}` }])])
    const c = await contribute({ title: 'Ferry Timetable', content: fact('Night ferries to the island leave at midnight.') })
    await settle()

    const full = await pageBySlug('ferry-timetable')
    expect(full.body).not.toContain('## Route 3')
    expect(continuedOn(full.body ?? '')).toBe('ferry-timetable-2')
    const next = await pageBySlug('ferry-timetable-2')
    expect(next).toMatchObject({ title: 'Ferry Timetable (2)', status: 'active' })
    expect(next.body).toContain('## Route 3')
    expect(next.body).toContain(`<!-- contrib:${c.id} -->`)
    expect((await revisionsOf(next.id)).map((r) => [r.number, r.kind])).toEqual([
      [0, 'create'],
      [1, 'ingest'],
    ])
    expect((await revisionsOf(full.id)).at(-1)).toMatchObject({ kind: 'ingest', contribution: c.id, changeSummary: 'Continued on ferry-timetable-2' })
    expect((await client.collection('contributions').get(c.id))?.status).toBe('processed')
  })

  it('[S39] refuses a manual edit too long for one page', async () => {
    const page = await pageBySlug('ferry-timetable')
    await expect(client.action('editPage', { id: page.id, body: `## Notes\n\n${'ü'.repeat(30_000)}` })).rejects.toMatchObject({ status: 409 })
    expect((await pageBySlug('ferry-timetable')).body).toBe(page.body)
  })
})
