import { OpenBaseError } from '@openbase/app-sdk/server'
import type { AiTextMessage } from '@openbase/app-sdk/server'
import { describe, expect, it, vi } from 'vitest'
import { ANSWER_SCHEMA, askWithRepair, mergeCorrection, mergePage } from '../server/designer'
import type { Ctx } from '../server/model'
import { cleanDoc } from '../shared/doc'
import type { PageDoc } from '../shared/doc'

const basePage: PageDoc = {
  v: 1,
  css: ':root{--ev-bg:#0b0b12;--ev-text:#f5f5f7}.hero{padding:96px 24px}',
  body: [
    { t: 'section', c: 'hero', k: [{ t: 'h1', k: ['Summer Night'] }] },
    { t: 'section', id: 'register', k: [{ s: 'registration' }] },
  ],
  form: { title: 'Join us', questions: [{ id: 'diet', label: 'Diet', type: 'text' }] },
}

describe('the designer schema', () => {
  it('omits numeric min/max on maxSeats and ticket capacity, and makes page parts optional and nullable', () => {
    const maxSeats = ANSWER_SCHEMA.properties.event.properties.maxSeats as Record<string, unknown>
    expect(maxSeats).not.toHaveProperty('minimum')
    expect(maxSeats).not.toHaveProperty('maximum')
    expect(String(maxSeats.description)).toMatch(/1 to 10/)

    const capacity = ANSWER_SCHEMA.properties.tickets.items.properties.capacity as Record<string, unknown>
    expect(capacity).not.toHaveProperty('minimum')
    expect(String(capacity.description)).toMatch(/0/)

    const page = ANSWER_SCHEMA.properties.page as Record<string, unknown>
    expect(page).not.toHaveProperty('required')
    expect(ANSWER_SCHEMA.properties.page.properties.css.type).toEqual(['string', 'null'])
    expect(ANSWER_SCHEMA.properties.page.properties.body.type).toEqual(['string', 'null'])
    expect(ANSWER_SCHEMA.properties.page.properties.form.type).toEqual(['object', 'null'])
  })
})

describe('mergePage', () => {
  it('keeps the previous css and body when only form is sent', () => {
    const nextForm = {
      title: 'Register',
      questions: [
        { id: 'diet', label: 'Diet', type: 'text' },
        { id: 'allergies', label: 'Allergies', type: 'longtext', help: 'Leave empty if none.' },
      ],
    }
    const merged = mergePage({ form: nextForm }, basePage)
    expect(merged).not.toBeNull()
    const { doc } = cleanDoc(merged)
    expect(doc.css).toBe(basePage.css)
    expect(doc.body).toEqual(basePage.body)
    expect(doc.form.questions.map((q) => q.id)).toEqual(['diet', 'allergies'])
  })

  it('keeps omitted or null parts and accepts a JSON-stringified page', () => {
    const merged = mergePage(JSON.stringify({ css: ':root{--ev-bg:#111111;--ev-text:#ffffff}', body: null, form: null }), basePage)
    expect(merged).toEqual({
      css: ':root{--ev-bg:#111111;--ev-text:#ffffff}',
      body: basePage.body,
      form: basePage.form,
    })
  })

  it('returns null when no page part is sent', () => {
    expect(mergePage(null, basePage)).toBeNull()
    expect(mergePage(undefined, basePage)).toBeNull()
    expect(mergePage({}, basePage)).toBeNull()
    expect(mergePage({ css: null, body: null, form: null }, basePage)).toBeNull()
    expect(mergePage('not json', basePage)).toBeNull()
  })
})

describe('askWithRepair', () => {
  const ctxWith = (text: ReturnType<typeof vi.fn>) => ({ ai: { text } }) as unknown as Ctx

  it('retries once on invalid_answer within the time budget and lists at most 10 issues', async () => {
    const issues = Array.from({ length: 12 }, (_, i) => `/field${i} invalid`)
    const text = vi
      .fn()
      .mockRejectedValueOnce(new OpenBaseError(422, 'invalid_answer', 'outside schema', issues))
      .mockResolvedValueOnce({ json: { reply: 'Fixed.', page: null }, costCents: 4 })
    const messages: AiTextMessage[] = [{ role: 'user', content: 'Add questions' }]

    const result = await askWithRepair(ctxWith(text), 'sys', messages, 1_000, () => 20_000)

    expect(result).toEqual({ answer: { reply: 'Fixed.', page: null }, costCents: 4 })
    expect(text).toHaveBeenCalledTimes(2)
    expect(messages).toHaveLength(2)
    expect(messages[1]!.role).toBe('user')
    expect(messages[1]!.content).toContain('/field0 invalid')
    expect(messages[1]!.content).toContain('/field9 invalid')
    expect(messages[1]!.content).not.toContain('/field10 invalid')
  })

  it('stops after a second invalid_answer failure', async () => {
    const err = new OpenBaseError(422, 'invalid_answer', 'outside schema', ['/page invalid'])
    const text = vi.fn().mockRejectedValueOnce(err).mockRejectedValueOnce(err)
    const messages: AiTextMessage[] = [{ role: 'user', content: 'Add questions' }]

    await expect(askWithRepair(ctxWith(text), 'sys', messages, 1_000, () => 10_000)).rejects.toMatchObject({ code: 'invalid_answer' })
    expect(text).toHaveBeenCalledTimes(2)
  })

  it('does not retry after 50 s or on other error codes', async () => {
    const lateText = vi.fn().mockRejectedValueOnce(new OpenBaseError(422, 'invalid_answer', 'outside schema'))
    await expect(askWithRepair(ctxWith(lateText), 'sys', [{ role: 'user', content: 'hi' }], 1_000, () => 51_000)).rejects.toMatchObject({ code: 'invalid_answer' })
    expect(lateText).toHaveBeenCalledTimes(1)

    const limitText = vi.fn().mockRejectedValueOnce(new OpenBaseError(413, 'limit', 'budget used up'))
    await expect(askWithRepair(ctxWith(limitText), 'sys', [{ role: 'user', content: 'hi' }], 1_000, () => 2_000)).rejects.toMatchObject({ code: 'limit' })
    expect(limitText).toHaveBeenCalledTimes(1)
  })
})

describe('mergeCorrection', () => {
  it('keeps the pictures and event changes of the first answer when the correction fixes only the css', () => {
    const first = {
      reply: 'New hero and title.',
      page: { css: ':root{--ev-text:#777777;--ev-bg:#888888}', body: '[{"t":"img","a":{"asset":"new:hero","alt":"Hero"}}]' },
      event: { title: 'Kick-off 2027' },
      images: [{ key: 'hero', prompt: 'Golden lights', aspect: '16:9' }],
    }
    const correction = { reply: 'Contrast fixed.', page: { css: ':root{--ev-text:#111111;--ev-bg:#ffffff}' } }
    const merged = mergeCorrection(first, correction)
    expect(merged.images).toEqual(first.images)
    expect(merged.event).toEqual({ title: 'Kick-off 2027' })
    expect(merged.reply).toBe('Contrast fixed.')
    expect(merged.page).toEqual(correction.page)
  })

  it('lets the correction override what it names', () => {
    const merged = mergeCorrection(
      { reply: 'a', event: { title: 'A', tagline: 'T' }, tickets: [{ name: 'Old', capacity: 1 }], images: [{ key: 'x', prompt: 'p', aspect: '1:1' }] },
      { reply: '', event: { title: 'B' }, tickets: [{ name: 'New', capacity: 2 }], images: [] },
    )
    expect(merged.event).toEqual({ title: 'B', tagline: 'T' })
    expect(merged.tickets).toEqual([{ name: 'New', capacity: 2 }])
    expect(merged.images).toEqual([])
    expect(merged.reply).toBe('a')
  })
})

it('preserves restricted questions and split names when a designer edit omits their scope', () => {
  const variants = [{ id: 'default', label: 'Guests', access: 'public' }, { id: 'team', label: 'Team', access: 'link' }]
  const questions = [{ id: 'travel', type: 'text', label: 'Travel', variants: ['team'] }]
  const current = { ...basePage, form: { splitName: true, variants, questions } }
  const merged = mergePage({ form: { questions: [{ id: 'travel', type: 'text', label: 'Travel preferences' }] } }, current)
  expect(cleanDoc(merged).doc.form).toMatchObject({ splitName: true, variants, questions: [{ label: 'Travel preferences', variants: ['team'] }] })
})
