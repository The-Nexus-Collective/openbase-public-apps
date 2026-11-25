import { describe, expect, it } from 'vitest'
import { as, client, people, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; options?: { id: string; label: string }[]; ai?: { instruction: string; auto: boolean } }
type Read = { row: { values: Record<string, unknown> } }

const writer = as('manager')
const colleague = as('colleague')

async function database(title: string): Promise<string> {
  const { own } = await writer.action<{ own: string }>('enter', {})
  return (await writer.action<Made>('createDatabase', { parent: own, title })).id
}

const valuesOf = async (row: string) => (await writer.action<Read>('row', { page: row })).row.values

describe('properties the AI fills', () => {
  it('fills a text, a select and a multi-select from the row and its page, one cell or the empty ones', async () => {
    const db = await database('IT requests')
    const summary = await writer.action<Property>('addProperty', { database: db, name: 'Summary', type: 'text', ai: { instruction: 'Write the AIFILL-SUMMARY of the request.' } })
    expect(summary.ai).toEqual({ instruction: 'Write the AIFILL-SUMMARY of the request.', auto: false })
    const urgency = await writer.action<Property>('addProperty', { database: db, name: 'Urgency', type: 'select', options: [{ label: 'Low' }, { label: 'High' }], ai: { instruction: 'Pick the AIFILL-URGENCY.' } })
    const teams = await writer.action<Property>('addProperty', { database: db, name: 'Teams', type: 'multi', options: [{ label: 'IT' }, { label: 'Finance' }, { label: 'Legal' }], ai: { instruction: 'Pick the AIFILL-TEAMS.' } })
    const option = (p: Property, label: string) => p.options!.find((o) => o.label === label)!.id

    const laptop = (await writer.action<Made>('addRow', { database: db, title: 'New laptop' })).id
    await writer.action('editPage', { id: laptop, body: 'My laptop broke; I need a new one by Friday.' })
    await writer.ai.script([
      { match: 'AIFILL-SUMMARY', text: 'Replace a broken laptop by Friday.' },
      { match: 'AIFILL-URGENCY', text: 'High.' },
      { match: 'AIFILL-TEAMS', text: 'IT | Finance' },
    ])
    await writer.action('fillWithAi', { database: db, property: summary.id, row: laptop })
    await writer.action('fillWithAi', { database: db, property: urgency.id, row: laptop })
    expect(await writer.action('fillWithAi', { database: db, property: teams.id, row: laptop })).toEqual({ filled: 1, more: false })
    const filled = await valuesOf(laptop)
    expect(filled[summary.id]).toBe('Replace a broken laptop by Friday.')
    expect(filled[urgency.id]).toBe(option(urgency, 'High'))
    expect(filled[teams.id]).toEqual([option(teams, 'IT'), option(teams, 'Finance')])

    const chair = (await writer.action<Made>('addRow', { database: db, title: 'Desk chair' })).id
    const contract = (await writer.action<Made>('addRow', { database: db, title: 'Contract review' })).id
    await writer.ai.script([
      { match: 'AIFILL-SUMMARY', text: 'First summary' },
      { match: 'AIFILL-SUMMARY', text: 'Second summary' },
    ])
    expect(await writer.action('fillWithAi', { database: db, property: summary.id })).toEqual({ filled: 2, more: false })
    expect([(await valuesOf(chair))[summary.id], (await valuesOf(contract))[summary.id]].sort()).toEqual(['First summary', 'Second summary'])
    expect(await writer.action('fillWithAi', { database: db, property: summary.id })).toEqual({ filled: 0, more: false })
  })

  it('fills again by itself after the row changed, but not when only its own value changed', async () => {
    const db = await database('Facilities')
    const note = await writer.action<Property>('addProperty', { database: db, name: 'Note', type: 'text', ai: { instruction: 'Describe the AIFILL-AUTO problem.', auto: true } })
    const row = (await writer.action<Made>('addRow', { database: db, title: 'Printer jam' })).id
    await settle()

    await writer.ai.script([{ match: 'AIFILL-AUTO', text: 'The printer is jammed.' }])
    await client.triggers.fire('aiFill', `aiFill:${row}`)
    await settle()
    expect((await valuesOf(row))[note.id]).toBe('The printer is jammed.')

    await writer.action('setCell', { row, property: note.id, value: 'Paper jam in printer 2' })
    await settle()
    await client.triggers.fire('aiFill', `aiFill:${row}`)
    await settle()
    expect((await valuesOf(row))[note.id]).toBe('Paper jam in printer 2')

    await writer.action('renamePage', { id: row, title: 'Printer 2 jams every morning' })
    await settle()
    await writer.ai.script([{ match: 'AIFILL-AUTO', text: 'Printer 2 jams each morning.' }])
    await client.triggers.fire('aiFill', `aiFill:${row}`)
    await settle()
    expect((await valuesOf(row))[note.id]).toBe('Printer 2 jams each morning.')
  })

  it('refuses AI on other types, an empty instruction, and people who may not change the database', async () => {
    const db = await database('Budget')
    await expect(writer.action('addProperty', { database: db, name: 'Total', type: 'number', ai: { instruction: 'Add it up' } })).rejects.toMatchObject({ status: 422 })
    await expect(writer.action('addProperty', { database: db, name: 'Empty', type: 'text', ai: { instruction: ' ' } })).rejects.toMatchObject({ status: 422 })
    const why = await writer.action<Property>('addProperty', { database: db, name: 'Why', type: 'text', ai: { instruction: 'Say why AIFILL-NEVER.' } })
    const row = (await writer.action<Made>('addRow', { database: db, title: 'Travel' })).id
    await writer.action('sharePage', { id: db, viewers: [people.colleague.id] })
    await expect(colleague.action('fillWithAi', { database: db, property: why.id, row })).rejects.toMatchObject({ status: 403 })

    const off = await writer.action<Property>('changeProperty', { database: db, property: why.id, clearAi: true })
    expect(off.ai).toBeUndefined()
    await expect(writer.action('fillWithAi', { database: db, property: why.id, row })).rejects.toMatchObject({ status: 422 })
    const on = await writer.action<Property>('changeProperty', { database: db, property: why.id, ai: { instruction: 'Say why AIFILL-NEVER.', auto: true } })
    expect(on.ai).toEqual({ instruction: 'Say why AIFILL-NEVER.', auto: true })
  })
})
