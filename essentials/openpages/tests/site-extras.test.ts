import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { Exported } from '../server/exporting'
import type { SiteHit } from '../server/site'
import type { WorkspaceExport } from '../server/workspace-export'
import { as, client, settle } from './helpers'

const admin = client
const employee = as('employee')
const visitor = createTestClient(app, { as: 'visitor' })
const PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))

type Entered = { own: string; company: string | null }

async function publish(title: string, body: string, indexed: boolean): Promise<string> {
  const entered = await admin.action<Entered>('enter', {})
  const made = await admin.action<{ id: string }>('createPage', { parent: entered.own, title })
  await admin.action('editPage', { id: made.id, body })
  return (await admin.action<{ slug: string }>('publishPage', { page: made.id, indexed })).slug
}

describe('the published site for visitors', () => {
  it('[S800] lets admins give the site an icon that visitors load, and take it away', async () => {
    const icon = await admin.files.upload(new Blob([PIXEL], { type: 'image/png' }), { collection: 'site', field: 'icon', name: 'icon.png' })
    await expect(employee.action('setSiteIcon', { icon })).rejects.toMatchObject({ status: 403 })
    const set = await admin.action<{ icon: { id: string } | null }>('setSiteIcon', { icon })
    expect(set.icon?.id).toBe(icon.id)
    const [seen] = await visitor.collection('site').list({ limit: 1 })
    expect((seen?.icon as { id: string } | null | undefined)?.id).toBe(icon.id)
    const cleared = await admin.action<{ icon: { id: string } | null }>('setSiteIcon', {})
    expect(cleared.icon).toBeNull()
  })

  it('[S801] finds the pages search engines may find for visitors, by every word', async () => {
    const word = `zephyr${Date.now().toString(36)}`
    const listed = await publish('Listed handbook', `The ${word} rules for travel.`, true)
    const [found, none, blank] = await Promise.all([
      visitor.action<{ hits: SiteHit[] }>('searchSite', { query: `${word} travel` }),
      visitor.action<{ hits: SiteHit[] }>('searchSite', { query: `${word} nowhere` }),
      visitor.action<{ hits: SiteHit[] }>('searchSite', { query: '   ' }),
    ])
    expect(found.hits.map((h) => h.slug)).toEqual([listed])
    expect(found.hits[0]).toMatchObject({ title: 'Listed handbook' })
    expect(found.hits[0]!.snippet).toContain(word)
    expect(none.hits).toEqual([])
    expect(blank.hits).toEqual([])
  })

  it('[S803] leaves pages on the web that search engines may not find out of the site search', async () => {
    const word = `quasar${Date.now().toString(36)}`
    await publish('Hidden handbook', `The ${word} rules, not listed.`, false)
    expect((await visitor.action<{ hits: SiteHit[] }>('searchSite', { query: word })).hits).toEqual([])
  })
})

describe('exporting the whole workspace', () => {
  it('[S802] exports every page an admin reads in steps, as parts that name each page once', async () => {
    await expect(employee.action('exportWorkspace', {})).rejects.toMatchObject({ status: 403 })
    const started = await admin.action<WorkspaceExport>('exportWorkspace', {})
    expect(started.status).toBe('running')
    expect((await admin.action<WorkspaceExport>('exportWorkspace', {})).id).toBe(started.id)
    await settle()
    const done = await admin.action<WorkspaceExport>('workspaceExport', {})
    expect(done).toMatchObject({ id: started.id, status: 'done' })
    expect(done.total).toBeGreaterThan(0)
    expect(done.done).toBe(done.total)
    expect(done.parts.length).toBe(Math.ceil(done.total / 10))
    expect(await employee.action('workspaceExport', {})).toBeNull()
    const parts = await Promise.all(done.parts.map(async (id) => JSON.parse(await (await admin.files.download(id)).text()) as Exported))
    const paths = parts.flatMap((p) => p.pages.map((page) => page.path))
    expect(paths.length).toBe(done.total)
    expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(paths.length)
    expect(paths.every((p) => p.endsWith('.md'))).toBe(true)
    await expect(employee.files.download(done.parts[0]!)).rejects.toBeTruthy()

    const again = await admin.action<WorkspaceExport>('exportWorkspace', {})
    expect(again.id).not.toBe(started.id)
    await settle()
    expect((await admin.action<WorkspaceExport>('workspaceExport', {}))?.id).toBe(again.id)
  })
})
