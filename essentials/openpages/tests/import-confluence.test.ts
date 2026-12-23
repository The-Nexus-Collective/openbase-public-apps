import { describe, expect, it } from 'vitest'
import { client, settleImport } from './helpers'

const SITE = 'https://acme-test.atlassian.net'
const MEDIA = 'https://api.media.atlassian.com'
const answer = (match: string, body: unknown, status = 200, headers: Record<string, string> = {}) => ({ match: `GET ${match}`, status, headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
const HOME = '<p>Read <a href="/wiki/spaces/TEAM/pages/11/Guide">the guide</a>.</p><img src="/wiki/download/attachments/10/d.png?version=1" alt="d">'

type Spaces = { connections: { id: string; site: string }[]; spaces: { key: string }[] }

describe('importing from Confluence', () => {
  it('[S917] reads a Confluence space through its connection into a new space, with links and its files by their attachment ids', async () => {
    await client.action('confluenceSpaces', { site: SITE })
    await Promise.all([client.http.decide(SITE, 'approved'), client.http.decide(MEDIA, 'approved')])
    await client.http.script([
      answer(`${SITE}/wiki/api/v2/spaces?limit=250&sort=name`, { results: [{ id: '1', key: 'TEAM', name: 'Team' }] }),
      answer(`${SITE}/wiki/api/v2/spaces?keys=TEAM`, { results: [{ id: '1', name: 'Team', homepageId: '10' }] }),
      answer(`${SITE}/wiki/api/v2/spaces/1/pages?limit=250&status=current`, { results: [{ id: '11', title: 'Guide', parentId: '10', position: 1 }, { id: '10', title: 'Team Home', parentId: null, position: 0 }] }),
      answer(`${SITE}/wiki/rest/api/content/10?expand=body.export_view,children.attachment`, { title: 'Team Home', body: { export_view: { value: HOME } }, children: { attachment: { results: [{ id: 'att10', title: 'd.png' }], limit: 25 } } }),
      answer(`${SITE}/wiki/rest/api/content/10/child/attachment/att10/download`, '', 302, { location: `${MEDIA}/file/abc/binary?token=t` }),
      answer(`${MEDIA}/file/abc/binary?token=t`, 'png', 200, { 'content-type': 'image/png' }),
      answer(`${SITE}/wiki/rest/api/content/11?expand=body.export_view,children.attachment`, { title: 'Guide', body: { export_view: { value: '<p>Do it.</p>' } } }),
    ], { reset: true })
    const account = (await client.action<Spaces>('confluenceSpaces', {})).connections.find((c) => c.site === SITE)!.id
    expect((await client.action<Spaces>('confluenceSpaces', { account })).spaces.map((s) => s.key)).toEqual(['TEAM'])
    const started = await client.action<{ id: string }>('startImport', { asSpace: true, confluence: { account, space: 'TEAM' } })
    await settleImport(client, started.id)
    const space = await client.collection('pages').get((await client.collection('imports').get(started.id))!.parent!)
    const [guide] = await client.collection('pages').list({ where: { parent: space!.id, status: 'active' } })
    expect([space?.kind, space?.title, guide?.title]).toEqual(['space', 'Team Home', 'Guide'])
    expect(String(space!.body)).toContain(`[[${String(guide!.slug)}|the guide]]`)
    expect(String(space!.body)).toMatch(/!\[d\]\(file:[^)]+\)/)
  })

  it('[S917] brings in a Confluence file with brackets in its name, sent on within the site and then to a file server address with a space', async () => {
    await client.action('confluenceSpaces', { site: SITE })
    await Promise.all([client.http.decide(SITE, 'approved'), client.http.decide(MEDIA, 'approved')])
    await client.http.script([
      answer(`${SITE}/wiki/api/v2/spaces?keys=POST`, { results: [{ id: '3', name: 'Posts', homepageId: '30' }] }),
      answer(`${SITE}/wiki/api/v2/spaces/3/pages?limit=250&status=current`, { results: [{ id: '30', title: 'Posts Home', parentId: null, position: 0 }] }),
      answer(`${SITE}/wiki/rest/api/content/30?expand=body.export_view,children.attachment`, { title: 'Posts Home', body: { export_view: { value: '<p><img src="/wiki/download/attachments/30/Post%20(1).png?version=1" alt="post"></p>' } }, children: { attachment: { results: [{ id: 'att1', title: 'other.png' }], limit: 1 } } }),
      answer(`${SITE}/wiki/rest/api/content/30/child/attachment?limit=250`, { results: [{ id: 'att30', title: 'Post (1).png' }] }),
      answer(`${SITE}/wiki/rest/api/content/30/child/attachment/att30/download`, '', 302, { location: '/wiki/download/attachments/30/Post%20(1).png?api=v2' }),
      answer(`${SITE}/wiki/download/attachments/30/Post%20(1).png?api=v2`, '', 302, { location: `${MEDIA}/file/p1/binary?name=Post (1).png` }),
      answer(`${MEDIA}/file/p1/binary?name=Post%20(1).png`, 'png', 200, { 'content-type': 'image/png' }),
    ], { reset: true })
    const account = (await client.action<Spaces>('confluenceSpaces', {})).connections.find((c) => c.site === SITE)!.id
    const started = await client.action<{ id: string }>('startImport', { asSpace: true, confluence: { account, space: 'POST' } })
    await settleImport(client, started.id)
    const record = await client.collection('imports').get(started.id)
    const space = await client.collection('pages').get(record!.parent!)
    expect([record?.phase, record?.skipped]).toEqual(['done', []])
    expect(String(space!.body)).toMatch(/!\[post\]\(file:[^)]+\)/)
  })

  it('[S917] leaves out a Confluence file it cannot fetch, says why, and goes on with the space', async () => {
    await client.action('confluenceSpaces', { site: SITE })
    await Promise.all([client.http.decide(SITE, 'approved'), client.http.decide(MEDIA, 'approved')])
    await client.http.script([
      answer(`${SITE}/wiki/api/v2/spaces?keys=DOCS`, { results: [{ id: '2', name: 'Docs', homepageId: '20' }] }),
      answer(`${SITE}/wiki/api/v2/spaces/2/pages?limit=250&status=current`, { results: [{ id: '20', title: 'Docs Home', parentId: null, position: 0 }] }),
      answer(`${SITE}/wiki/rest/api/content/20?expand=body.export_view,children.attachment`, { title: 'Docs Home', body: { export_view: { value: '<p>See <img src="/wiki/download/attachments/20/broken.png?version=1" alt="shot"></p>' } } }),
      answer(`${SITE}/wiki/rest/api/content/20/child/attachment?limit=250`, { results: [] }),
      answer(`${SITE}/wiki/download/attachments/20/broken.png?version=1`, '', 401),
    ], { reset: true })
    const account = (await client.action<Spaces>('confluenceSpaces', {})).connections.find((c) => c.site === SITE)!.id
    const started = await client.action<{ id: string }>('startImport', { asSpace: true, confluence: { account, space: 'DOCS' } })
    await settleImport(client, started.id)
    const record = await client.collection('imports').get(started.id)
    const space = await client.collection('pages').get(record!.parent!)
    expect([record?.phase, record?.skipped, String(space!.body).trim()]).toEqual(['done', ['broken.png (Confluence answered 401)'], 'See shot'])
  })
})
