import { describe, expect, it } from 'vitest'
import { bodyFits, MAX_PAGE_BODY_CHARS } from '../server/wiki'
import { client, newPage, pageBySlug } from './helpers'

describe('full pages', () => {
  it('counts bytes, not only characters', () => {
    expect(bodyFits('a'.repeat(MAX_PAGE_BODY_CHARS))).toBe(true)
    expect(bodyFits('ü'.repeat(30_000))).toBe(false)
  })

  it('[S39] keeps all of an edit longer than its record can hold', async () => {
    const page = await newPage('Ferry Timetable', '## Route 1\n\nBoats leave hourly.')
    const stops = Array.from({ length: 2_000 }, (_, i) => `| Stop ${i} | Leaves at ${i % 24}:00 from the pier |`)
    await client.action('editPage', { id: page.id, body: `## Stops\n\n| Stop | Time |\n| --- | --- |\n${stops.join('\n')}\n\nSee [[harbour-map]].` })
    const [stored, read, links] = await Promise.all([pageBySlug('ferry-timetable'), client.action<{ markdown: string }>('readPage', { page: page.id }), client.collection('links').list({ where: { page: page.id } })])
    expect(stored.bodyTruncated).toBe(true)
    expect(stored.body).toContain('Stop 100 ')
    expect(read.markdown).toContain('Stop 1999 ')
    expect(links.map((l) => l.target)).toEqual(['harbour-map'])
  })
})
