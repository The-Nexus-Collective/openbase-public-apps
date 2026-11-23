import { describe, expect, it } from 'vitest'
import { recipientsLine } from '../src/components/reader'
import type { Message } from '../shared/mail'

const t = ((key: string) => (key === 'toWho' ? 'to {who}' : 'me')) as Parameters<typeof recipientsLine>[2]

describe('the line naming who a mail went to', () => {
  it('shows names as they are written', () => {
    const m = { to: [{ name: 'A$&b', address: 'a@example.org' }], cc: [{ name: '$$Cy', address: 'c@example.org' }] } as unknown as Message
    expect(recipientsLine(m, undefined, t)).toBe('to A$&b, $$Cy')
  })
})
