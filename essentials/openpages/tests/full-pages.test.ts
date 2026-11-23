import { describe, expect, it } from 'vitest'
import { bodyFits, MAX_PAGE_BODY_CHARS } from '../server/wiki'
import { client, newPage, pageBySlug } from './helpers'

describe('full pages', () => {
  it('counts bytes, not only characters', () => {
    expect(bodyFits('a'.repeat(MAX_PAGE_BODY_CHARS))).toBe(true)
    expect(bodyFits('ü'.repeat(30_000))).toBe(false)
  })

  it('[S39] refuses a manual edit too long for one page', async () => {
    const page = await newPage('Ferry Timetable', '## Route 1\n\nBoats leave hourly.')
    await expect(client.action('editPage', { id: page.id, body: `## Notes\n\n${'ü'.repeat(30_000)}` })).rejects.toMatchObject({ status: 409 })
    expect((await pageBySlug('ferry-timetable')).body).toBe(page.body)
  })
})
