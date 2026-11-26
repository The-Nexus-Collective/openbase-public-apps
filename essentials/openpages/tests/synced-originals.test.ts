import { describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, newPage } from './helpers'

const employee = as('employee')

async function blocksOf(page: string): Promise<{ id: string; type: string; content?: { text?: string }[] }[]> {
  const record = await employee.collection('pages').get(page)
  const content = record?.content as FileRef | null | undefined
  if (!content) return []
  return JSON.parse(await (await employee.files.download(content.id)).text()).blocks
}

async function syncedPair(locked = false) {
  const source = await newPage('Rota', 'On call: Ann', { by: employee })
  const [block] = await blocksOf(source.id)
  const host = await newPage('Weekly', `Intro\n\n[Rota](/pages/${source.id}#${block!.id} "synced")`, { by: employee })
  if (locked) await employee.action('setPageOptions', { id: host.id, locked: true })
  return { source: source.id, block: block!.id, host: host.id }
}

describe('the original of a synced block', () => {
  it('counts the pages that show it, and Unsync all gives each its own copy', async () => {
    const { source, block, host } = await syncedPair()
    expect(await employee.action('syncedCopies', { page: source })).toEqual({ copies: [{ block, pages: 1 }] })

    expect(await employee.action('unsyncAll', { page: source, block })).toEqual({ unsynced: 1, skipped: 0 })
    const after = await blocksOf(host)
    expect(after.map((b) => b.type)).toEqual(['paragraph', 'paragraph'])
    expect(after[1]).toMatchObject({ content: [{ text: 'On call: Ann' }] })
    expect(after[1]!.id).not.toBe(block)
    expect(await employee.action('syncedCopies', { page: source })).toEqual({ copies: [] })
  })

  it('leaves a locked page synced and says so', async () => {
    const { source, block, host } = await syncedPair(true)
    expect(await employee.action('unsyncAll', { page: source, block })).toEqual({ unsynced: 0, skipped: 1 })
    expect((await blocksOf(host)).map((b) => b.type)).toContain('synced')
  })
})
