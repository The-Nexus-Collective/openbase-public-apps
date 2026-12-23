import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { as, client } from './helpers'

type Entered = { own: string; company: string | null }
type Publication = { slug: string }
type Site = { admin: boolean; domain: { domain: string; status: string; serving: boolean; records: { type: string; name: string; value: string }[] } | null; home: string | null; banner: { text: string; link: string | null } | null }
type Published = { slug: string; banner: { text: string; link: string | null } | null }

const admin = client
const employee = as('employee')
const visitor = createTestClient(app, { as: 'visitor' })

async function published(title: string) {
  const entered = await admin.action<Entered>('enter', {})
  const made = await admin.action<{ id: string }>('createPage', { parent: entered.own, title })
  await admin.action('editPage', { id: made.id, body: 'On the web.' })
  return (await admin.action<Publication>('publishPage', { page: made.id, indexed: true })).slug
}

describe('the published site', () => {
  it('[S188] lets admins set a banner and a home page that visitors read with every published page', async () => {
    const [slug] = await Promise.all([
      published('Handbook'),
      expect(employee.action('setSite', { banner: 'Hi' })).rejects.toMatchObject({ status: 403 }),
      expect(admin.action('setSite', { home: 'not-on-the-web' })).rejects.toMatchObject({ status: 422 }),
      expect(admin.action('setSite', { bannerLink: 'http://example.com' })).rejects.toMatchObject({ status: 422 }),
    ])

    const set = await admin.action<Site>('setSite', { home: slug, banner: '  We are hiring  ', bannerLink: 'https://example.com/jobs' })
    expect(set).toMatchObject({ admin: true, home: slug, banner: { text: 'We are hiring', link: 'https://example.com/jobs' } })
    const [read, site] = await Promise.all([visitor.action<Published>('publishedPage', { slug }), employee.action<Site>('site', {})])
    expect(read).toMatchObject({ banner: { text: 'We are hiring', link: 'https://example.com/jobs' } })
    expect(site).toMatchObject({ admin: false, domain: null, home: slug })

    await admin.action('setSite', { banner: null })
    expect((await visitor.action<Published>('publishedPage', { slug })).banner).toBeNull()
  })

  it('[S189] adds a workspace domain for the published pages with the DNS records to set, and lets it go', async () => {
    await Promise.all([
      expect(employee.action('setSiteDomain', { domain: 'pages.example.com' })).rejects.toMatchObject({ status: 403 }),
      expect(admin.action('setSiteDomain', { domain: 'https://pages.example.com/x' })).rejects.toMatchObject({ status: 422 }),
    ])
    const name = `pages-${Date.now().toString(36)}.example.com`
    const added = await admin.action<Site>('setSiteDomain', { domain: name.toUpperCase() })
    expect(added.domain).toMatchObject({ domain: name, status: 'pending', serving: false, routes: [{ path: '/' }] })
    expect(added.domain!.records.some((r) => r.type === 'TXT' && r.name.endsWith(`.${name}`) && r.value.length > 0)).toBe(true)
    const [checked] = await Promise.all([admin.action<Site>('checkSiteDomain', {}), expect(employee.action('checkSiteDomain', {})).rejects.toMatchObject({ status: 403 })])
    expect(checked.domain).toMatchObject({ domain: name, status: 'pending', serving: false })

    const gone = await admin.action<Site>('setSiteDomain', { domain: null })
    expect(gone.domain).toBeNull()
    await expect(admin.action('checkSiteDomain', {})).rejects.toMatchObject({ status: 422 })
  })
})
