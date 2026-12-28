import { describe, expect, it } from 'vitest'
import { markdownOf, readEnvelope, storeContent } from '../server/content'

function files() {
  const kept: string[] = []
  return { kept, readText: async (id: string) => ({ text: kept[Number(id)]! }), upload: async (_target: unknown, body: string) => ({ id: String(kept.push(body) - 1) }) as never }
}

const saveAndRead = async (body: string) => {
  const store = files()
  const stored = await storeContent(store, 'Long', null, { body })
  const envelope = await readEnvelope(store, stored.content.id)
  return { stored, read: envelope && markdownOf(envelope) }
}

const lines = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i))

describe('content longer than a record can hold', () => {
  it.each([
    ['a list', lines(8_000, (i) => `- domain-${i}.example`).join('\n')],
    ['one paragraph with line breaks', lines(8_000, (i) => `domain-${i}.example`).join('\\\n')],
    ['a table', `| Domain |\n| --- |\n${lines(8_000, (i) => `| domain-${i}.example |`).join('\n')}`],
    ['one paragraph with many links', lines(8_000, (i) => `[d${i}](https://domain-${i}.example)`).join(' ')],
  ])('is read back whole as %s, and its record keeps the start', async (_kind, body) => {
    const { stored, read } = await saveAndRead(body)
    expect(stored.bodyTruncated).toBe(true)
    expect(stored.body.length).toBeGreaterThan(20_000)
    expect(read).toContain('domain-0.example')
    expect(read).toContain('domain-7999.example')
  })

  it('is refused rather than saved when it could not be read back', async () => {
    const store = files()
    await expect(storeContent(store, 'Long', null, { body: lines(20_001, () => 'a').join('\n\n') })).rejects.toMatchObject({ status: 409 })
    expect(store.kept).toEqual([])
  })
})
