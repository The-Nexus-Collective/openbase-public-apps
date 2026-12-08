import { describe, expect, it } from 'vitest'
import { as } from './helpers'

describe('add to Brain', () => {
  it('refuses a page that says nothing, and answers none when no app in the workspace keeps knowledge', async () => {
    const employee = as('employee')
    const { own } = await employee.action<{ own: string }>('enter', {})
    const page = await employee.action<{ id: string }>('createPage', { parent: own, title: 'Harbour notes' })
    await expect(employee.action('addToBrain', { page: page.id })).rejects.toMatchObject({ status: 422 })
    await employee.action('editPage', { id: page.id, body: 'Boats leave at six.' })
    expect(await employee.action('addToBrain', { page: page.id })).toEqual({ status: 'none' })
  })
})
