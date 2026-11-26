import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client } from './helpers'

type Entered = { own: string }
type Publication = { slug: string }
type Published = { slug: string; body: string; path: { slug: string; title: string }[]; nav: { label: string; url: string }[] }
type Options = { slug: string; ownSlug: boolean; seoTitle: string | null; seoDescription: string | null; computed: string[]; properties: { id: string }[] }

const employee = as('employee')
const member = as('member')
const visitor = createTestClient(app, { as: 'visitor' })

async function ownPage(title: string, parent?: string) {
  const { own } = await employee.action<Entered>('enter', {})
  return (await employee.action<{ id: string }>('createPage', { parent: parent ?? own, title })).id
}

describe('how a page on the web is shown', () => {
  it('[S267] moves a page to the address its publisher chose and keeps it when published again', async () => {
    const page = await ownPage('Opening Hours')
    const made = await employee.action<Publication>('publishPage', { page })
    const chosen = `opening-hours-${made.slug.slice(-6)}`
    expect(await employee.action<Options>('setPublishOptions', { page, slug: chosen })).toMatchObject({ slug: chosen, ownSlug: true })
    expect(await employee.action<Options>('publishOptions', { page })).toMatchObject({ slug: chosen, ownSlug: true, seoTitle: null })
    await expect(visitor.action('publishedPage', { slug: made.slug })).rejects.toMatchObject({ status: 404 })
    expect(await visitor.action<Published>('publishedPage', { slug: chosen })).toMatchObject({ slug: chosen })
    expect(await employee.action<Publication>('publishPage', { page })).toMatchObject({ slug: chosen })
    await expect(employee.action('setPublishOptions', { page, slug: 'Not An Address' })).rejects.toMatchObject({ status: 409 })
  })

  it('[S267] shows the title and description chosen for search engines', async () => {
    const page = await ownPage('Menu')
    await employee.action('editPage', { id: page, body: 'Soup of the day and fresh bread.' })
    const made = await employee.action<Publication>('publishPage', { page })
    await employee.action('setPublishOptions', { page, seoTitle: 'Lunch menu', seoDescription: 'What the canteen serves this week' })
    const [row] = await member.collection('published').list({ where: { slug: made.slug } })
    expect(row).toMatchObject({ seoTitle: 'Lunch menu', description: 'What the canteen serves this week', title: 'Menu' })
    await employee.action('setPublishOptions', { page, seoDescription: '' })
    expect((await member.collection('published').list({ where: { slug: made.slug } }))[0]).toMatchObject({ description: 'Soup of the day and fresh bread.' })
  })

  it('[S268] gives published pages their breadcrumbs and the navigation links of the site', async () => {
    const root = await ownPage('Field Guide')
    const child = await ownPage('Birds', root)
    await ownPage('Owls', child)
    const made = await employee.action<Publication>('publishPage', { page: root, children: true })
    const birds = (await visitor.action<{ inside: { slug: string }[] }>('publishedPage', { slug: made.slug })).inside[0]!.slug
    const owls = (await visitor.action<{ inside: { slug: string }[] }>('publishedPage', { slug: birds })).inside[0]!.slug
    expect((await visitor.action<Published>('publishedPage', { slug: owls })).path.map((p) => p.title)).toEqual(['Field Guide', 'Birds'])

    await expect(employee.action('setSiteNav', { nav: [{ label: 'Home', url: `/p/${made.slug}` }] })).rejects.toMatchObject({ status: 403 })
    await expect(client.action('setSiteNav', { nav: [{ label: 'Bad', url: 'javascript:alert(1)' }] })).rejects.toMatchObject({ status: 422 })
    await client.action('setSiteNav', { nav: [{ label: 'Home', url: `/p/${made.slug}` }, { label: 'Shop', url: 'https://example.com/shop' }] })
    try {
      expect((await visitor.action<Published>('publishedPage', { slug: owls })).nav).toEqual([{ label: 'Home', url: `/p/${made.slug}` }, { label: 'Shop', url: 'https://example.com/shop' }])
    } finally {
      await client.action('setSiteNav', { nav: [] })
    }
  })

  it('[S269] puts the formulas of a published database on the web only when the publisher chooses them', async () => {
    const { own } = await employee.action<Entered>('enter', {})
    const db = await employee.action<{ id: string }>('createDatabase', { parent: own, title: 'Snack Prices' })
    const price = await employee.action<{ id: string }>('addProperty', { database: db.id, name: 'Price', type: 'number' })
    const double = await employee.action<{ id: string }>('addProperty', { database: db.id, name: 'Double', type: 'formula', formula: 'prop("Price") * 2' })
    await employee.action('addRow', { database: db.id, title: 'Crisps', values: { [price.id]: 3 } })
    const made = await employee.action<Publication>('publishPage', { page: db.id })
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).body).not.toContain('Double')
    expect(await employee.action<Options>('setPublishOptions', { page: db.id, computed: [double.id, 'nope'] })).toMatchObject({ computed: [double.id], properties: [{ id: double.id }] })
    expect((await visitor.action<Published>('publishedPage', { slug: made.slug })).body).toContain('| Crisps | 3 | 6 |')
  })
})
