import { describe, expect, it } from 'vitest'
import { as, people } from './helpers'

const employee = as('employee')

describe('the Publish tab', () => {
  it('previews what visitors will read, without the people the page names', async () => {
    const { own } = await employee.action<{ own: string }>('enter', {})
    const page = await employee.action<{ id: string }>('createPage', { parent: own, title: 'Night Shift' })
    await employee.action('editPage', { id: page.id, body: `Lead: @[Ana](person:${people.colleague.id}) opens the **east gate** at six.` })
    const read = await employee.action<{ publication: unknown; preview: string }>('publication', { page: page.id })
    expect(read.publication).toBeNull()
    expect(read.preview).toBe('Lead: opens the **east gate** at six.')
  })
})
