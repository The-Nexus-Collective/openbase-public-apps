import { describe, expect, it } from 'vitest'
import { as, newPage } from './helpers'

describe('add to Brain', () => {
  it('answers none when no app in the workspace keeps knowledge', async () => {
    const employee = as('employee')
    const { own } = await employee.action<{ own: string }>('enter', {})
    const page = await newPage('Harbour notes', 'Boats leave at six.', { by: employee, parent: own })
    expect(await employee.action('addToBrain', { page: page.id })).toEqual({ status: 'none' })
  })

  it('refuses a page that says nothing', async () => {
    const employee = as('employee')
    const { own } = await employee.action<{ own: string }>('enter', {})
    const page = await newPage('Empty', undefined, { by: employee, parent: own })
    await expect(employee.action('addToBrain', { page: page.id })).rejects.toMatchObject({ status: 422 })
  })
})
