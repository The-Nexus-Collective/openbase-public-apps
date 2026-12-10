import { beforeAll, describe, expect, it } from 'vitest'
import { as, client, people, prepared, settle } from './helpers'

type Made = { id: string }
type Property = { id: string; type: string; options?: { id: string; label: string }[]; ai?: { instruction: string; auto: boolean } }
type Read = { row: { values: Record<string, unknown> } }

const writer = as('manager')
const colleague = as('colleague')

let own = ''

beforeAll(async () => {
  own = (await writer.action<{ own: string }>('enter', {})).own
})

const database = async (title: string) => (await writer.action<Made>('createDatabase', { parent: own, title })).id
const valuesOf = async (row: string) => (await writer.action<Read>('row', { page: row })).row.values
const option = (p: Property, label: string) => p.options!.find((o) => o.label === label)!.id

describe('properties the AI fills', () => {
  const requests = prepared(async () => {
    const db = await database('IT requests')
    const [[summary, urgency, teams], laptop] = await Promise.all([
      (async () => {
        const summary = await writer.action<Property>('addProperty', { database: db, name: 'Summary', type: 'text', ai: { instruction: 'Write the AIFILL-SUMMARY of the request.' } })
        const urgency = await writer.action<Property>('addProperty', { database: db, name: 'Urgency', type: 'select', options: [{ label: 'Low' }, { label: 'High' }], ai: { instruction: 'Pick the AIFILL-URGENCY.' } })
        const teams = await writer.action<Property>('addProperty', { database: db, name: 'Teams', type: 'multi', options: [{ label: 'IT' }, { label: 'Finance' }, { label: 'Legal' }], ai: { instruction: 'Pick the AIFILL-TEAMS.' } })
        return [summary, urgency, teams] as const
      })(),
      writer.action<Made>('addRow', { database: db, title: 'New laptop' }).then(async (row) => {
        await writer.action('editPage', { id: row.id, body: 'My laptop broke; I need a new one by Friday.' })
        return row.id
      }),
    ])
    return { db, summary, urgency, teams, laptop }
  })

  it('fills a text from the row and its page, and a select and a multi-select with the options the AI names', async () => {
    const { db, summary, urgency, teams, laptop } = requests
    await writer.ai.script([
      { match: 'AIFILL-SUMMARY', text: 'Replace a broken laptop by Friday.' },
      { match: 'AIFILL-URGENCY', text: 'High.' },
      { match: 'AIFILL-TEAMS', text: 'IT | Finance' },
    ])
    expect(summary.ai).toEqual({ instruction: 'Write the AIFILL-SUMMARY of the request.', auto: false })
    expect(await writer.action('fillWithAi', { database: db, property: summary.id, row: laptop })).toEqual({ filled: 1, more: false })
    await writer.action('fillWithAi', { database: db, property: urgency.id, row: laptop })
    expect(await writer.action('fillWithAi', { database: db, property: teams.id, row: laptop })).toEqual({ filled: 1, more: false })
    const filled = await valuesOf(laptop)
    expect(filled[summary.id]).toBe('Replace a broken laptop by Friday.')
    expect(filled[urgency.id]).toBe(option(urgency, 'High'))
    expect(filled[teams.id]).toEqual([option(teams, 'IT'), option(teams, 'Finance')])
  })

  const empties = prepared(async () => {
    const db = await database('IT requests')
    const summary = await writer.action<Property>('addProperty', { database: db, name: 'Summary', type: 'text', ai: { instruction: 'Write the AIFILL-SUMMARY of the request.' } })
    const [chair, contract] = await Promise.all([
      writer.action<Made>('addRow', { database: db, title: 'Desk chair' }).then((r) => r.id),
      writer.action<Made>('addRow', { database: db, title: 'Contract review' }).then((r) => r.id),
      writer.action<Made>('addRow', { database: db, title: 'New laptop', values: { [summary.id]: 'Replace a broken laptop by Friday.' } }),
    ])
    return { db, summary, chair, contract }
  })

  it('fills the empty cells of a property and leaves the others', async () => {
    const { db, summary, chair, contract } = empties
    await writer.ai.script([
      { match: 'AIFILL-SUMMARY', text: 'First summary' },
      { match: 'AIFILL-SUMMARY', text: 'Second summary' },
    ])
    expect(await writer.action('fillWithAi', { database: db, property: summary.id })).toEqual({ filled: 2, more: false })
    const [a, b] = await Promise.all([valuesOf(chair), valuesOf(contract)])
    expect([a[summary.id], b[summary.id]].sort()).toEqual(['First summary', 'Second summary'])
    expect(await writer.action('fillWithAi', { database: db, property: summary.id })).toEqual({ filled: 0, more: false })
  })

  it('refuses AI on other types, an empty instruction, and people who may not change the database', async () => {
    const db = await database('Budget')
    const [why, row] = await Promise.all([
      writer.action<Property>('addProperty', { database: db, name: 'Why', type: 'text', ai: { instruction: 'Say why AIFILL-NEVER.' } }),
      writer.action<Made>('addRow', { database: db, title: 'Travel' }).then((r) => r.id),
      expect(writer.action('addProperty', { database: db, name: 'Total', type: 'number', ai: { instruction: 'Add it up' } })).rejects.toMatchObject({ status: 422 }),
      expect(writer.action('addProperty', { database: db, name: 'Empty', type: 'text', ai: { instruction: ' ' } })).rejects.toMatchObject({ status: 422 }),
      writer.action('sharePage', { id: db, viewers: [people.colleague.id] }),
    ])
    await expect(colleague.action('fillWithAi', { database: db, property: why.id, row })).rejects.toMatchObject({ status: 403 })

    const off = await writer.action<Property>('changeProperty', { database: db, property: why.id, clearAi: true })
    expect(off.ai).toBeUndefined()
    await expect(writer.action('fillWithAi', { database: db, property: why.id, row })).rejects.toMatchObject({ status: 422 })
    const on = await writer.action<Property>('changeProperty', { database: db, property: why.id, ai: { instruction: 'Say why AIFILL-NEVER.', auto: true } })
    expect(on.ai).toEqual({ instruction: 'Say why AIFILL-NEVER.', auto: true })
  })
})

describe('properties the AI fills by itself', () => {
  const facilities = { db: '', note: '' }

  beforeAll(async () => {
    facilities.db = await database('Facilities')
    facilities.note = (await writer.action<Property>('addProperty', { database: facilities.db, name: 'Note', type: 'text', ai: { instruction: 'Describe the AIFILL-AUTO problem.', auto: true } })).id
  })

  const printer = async (title: string) => (await writer.action<Made>('addRow', { database: facilities.db, title })).id

  const fillDue = async (row: string, change: () => Promise<unknown> = async () => undefined) => {
    await change()
    await settle()
    await client.triggers.fire('aiFill', `aiFill:${row}`)
    await settle()
  }

  it('fills by itself after a row is added', async () => {
    const [row] = await Promise.all([printer('Printer jam'), writer.ai.script([{ match: 'AIFILL-AUTO', text: 'The printer is jammed.' }])])
    await fillDue(row)
    expect((await valuesOf(row))[facilities.note]).toBe('The printer is jammed.')
  })

  it('does not fill again by itself when only its own value changed', async () => {
    const [row] = await Promise.all([printer('Printer stuck'), writer.ai.script([{ match: 'AIFILL-AUTO', text: 'The printer is jammed.' }])])
    await fillDue(row, async () => {
      await writer.action('fillWithAi', { database: facilities.db, property: facilities.note, row })
      await writer.action('setCell', { row, property: facilities.note, value: 'Paper jam in printer 2' })
    })
    expect((await valuesOf(row))[facilities.note]).toBe('Paper jam in printer 2')
  })

  it('fills again by itself after the row changed', async () => {
    const [row] = await Promise.all([
      printer('Printer jams'),
      writer.ai.script([
        { match: 'AIFILL-AUTO', text: 'The printer is jammed.' },
        { match: 'AIFILL-AUTO', text: 'Printer 2 jams each morning.' },
      ]),
    ])
    await fillDue(row, async () => {
      await writer.action('fillWithAi', { database: facilities.db, property: facilities.note, row })
      await writer.action('renamePage', { id: row, title: 'Printer 2 jams every morning' })
    })
    expect((await valuesOf(row))[facilities.note]).toBe('Printer 2 jams each morning.')
  })
})
