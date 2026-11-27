import { beforeAll, describe, expect, it } from 'vitest'
import { as } from './helpers'

type Made = { id: string }
type Opened = { page: string | null }

const employee = as('employee')
const colleague = as('colleague')

let row = ''

beforeAll(async () => {
  const own = (await employee.action<{ own: string }>('enter', {})).own
  const db = (await employee.action<Made>('createDatabase', { parent: own, title: 'Desk tickets' })).id
  await employee.action('addProperty', { database: db, name: 'ID', type: 'uniqueId', prefix: 'QXDESK' })
  row = (await employee.action<Made>('addRow', { database: db, title: 'Printer jams' })).id
})

describe('row addresses', () => {
  it('[S500] opens the row an address names, in any case', async () => {
    const [found, lower, missing] = await Promise.all([
      employee.action<Opened>('openAddress', { address: 'QXDESK-1' }),
      employee.action<Opened>('openAddress', { address: 'qxdesk-1' }),
      employee.action<Opened>('openAddress', { address: 'QXDESK-2' }),
    ])
    expect([found.page, lower.page, missing.page]).toEqual([row, row, null])
  })

  it('[S500] finds the row by its address in search', async () => {
    const { hits } = await employee.action<{ hits: { page: string }[] }>('search', { query: 'QXDESK-1' })
    expect(hits[0]?.page).toBe(row)
  })

  it('[S500] opens nothing for someone who may not read the row', async () => {
    expect((await colleague.action<Opened>('openAddress', { address: 'QXDESK-1' })).page).toBeNull()
  })
})
