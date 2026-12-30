// What the stand-in platform knows of two invented workspaces, and the routes OpenBuild reads and changes
// it through. It keeps no rule of the real platform: every request is allowed and nothing is checked.

import { randomUUID } from 'node:crypto'
import { deflateSync, crc32 } from 'node:zlib'

const HOUR = 3_600_000
const ago = (hours) => new Date(Date.now() - hours * HOUR).toISOString()
const person = 'Mia Example'

const change = (hours, what, more) => ({ at: ago(hours), by: person, mine: true, chat: null, what: [what].flat(), ...more })
const part = (slug, name, kind, more) => ({ slug, name, kind, live: true, offline: false, state: 'current', busy: false, building: false, changes: [], usedBy: [], version: { number: 4, since: ago(300) }, unfinished: null, ...more })
const app = (slug, name, description, color, more) => ({ slug, name, description, color, iconImage: null, published: true, hasPreview: true, canRename: true, managePath: `/apps/${slug}`, ...more })

const data = (contract, en, de, pl, nb) => ({ contract, label: { en, de, pl, nb } })
const websiteFlows = [
  { slug: 'stock', name: 'Stock', live: true, empty: true, shows: [data('product@1', 'Products', 'Produkte', 'Produkty', 'Produkter')], sends: [] },
  { slug: 'orders', name: 'Orders', live: true, empty: false, shows: [], sends: [data('order@1', 'Orders', 'Bestellungen', 'Zamówienia', 'Bestillinger')] },
]

const design = {
  version: 3,
  hash: 'h3',
  status: 'ready',
  summary: 'Everyone sees who is away, and only the lead approves a request.',
  rules: [{ id: 'R1', text: 'Only the team lead approves or refuses a request.' }, { id: 'R2', text: 'Nobody sees the reason for another person’s sick leave.' }],
  scenarios: [
    { id: 'S1', refused: false, given: 'Jonas has asked for three days', when: 'Lea approves them', then: 'the days show in green for everyone' },
    { id: 'S2', refused: true, given: 'Jonas has asked for three days', when: 'he approves them himself', then: 'nothing changes' },
  ],
  decisions: ['Half days count as half a day.'],
  sharing: { gives: ['Who is away on a day'], uses: [] },
}

export function createWorkspaces(origin) {
  const site = { slug: 'website', siteId: 's1', name: 'Company website', canChange: true, published: true, hasPreview: true, callsApps: true, usesApps: true, previewUrl: `${origin}/preview/website`, liveUrl: `${origin}/live/website`, managePath: '/websites/website' }
  const acme = {
    viewer: { isAdmin: true, mayPublish: true },
    apps: [
      app('leave', 'Leave planner', 'Who is away when', 'blue', { iconImage: 'a'.repeat(64) }),
      app('rooms', 'Room booking', 'Meeting rooms and who has them', 'teal', { published: false }),
      app('stock', 'Stock', 'What is in the warehouse', 'orange'),
      app('orders', 'Orders', 'What customers ordered', 'purple'),
    ],
    sites: [site],
    parts: [
      part('leave', 'Leave planner', 'app', { state: 'new', usedBy: ['Company website'], changes: [change(2, ['Approved days are green', 'Open requests are yellow']), change(26, 'The calendar starts on Monday', { mine: false, by: 'Jonas Berg' })] }),
      part('rooms', 'Room booking', 'app', { live: false, state: 'new', version: undefined, changes: [change(1, 'Rooms can be booked for a whole day')] }),
      part('stock', 'Stock', 'app', { usedBy: ['Orders'] }),
      part('orders', 'Orders', 'app', { state: 'unbuilt', uses: [{ slug: 'stock', name: 'Stock' }], unfinished: { note: 'The print view is missing', by: person, mine: true, chat: null } }),
      part('website', 'Company website', 'site', { state: 'new', uses: [{ slug: 'stock', name: 'Stock' }, { slug: 'orders', name: 'Orders' }], flows: websiteFlows, changes: [change(5, 'New opening hours')] }),
    ],
    chats: [],
    releases: [{ id: randomUUID(), kind: 'publish', at: ago(300), by: 'Jonas Berg', undoneById: null, mayTakeBack: true, parts: [{ slug: 'leave', name: 'Leave planner', from: 3, first: false, current: true, needsAdmin: false }] }],
    domains: [
      { domain: 'www.acme.example', url: 'https://www.acme.example', state: 'serving', records: [], checkedAt: ago(1) },
      { domain: 'acme.example', url: 'https://acme.example', state: 'proof', checkedAt: ago(1), records: [{ type: 'TXT', name: '_openbase.acme.example', value: 'openbase-verify=7f3k2m' }, { type: 'CNAME', name: 'acme.example', value: 'sites.openbase.example' }] },
    ],
    asks: new Map(),
  }
  const harbour = { viewer: { isAdmin: false, mayPublish: false }, apps: [app('berths', 'Berths', 'Who lies where', 'red', { canRename: false })], sites: [], parts: [part('berths', 'Berths', 'app', { state: 'new', changes: [change(3, 'Guests can leave a note')] })], chats: [], releases: [], domains: [], asks: new Map() }
  return { 't-acme': acme, 't-harbour': harbour }
}

const reviewed = (w, one) => {
  const waits = one.state === 'new'
  return {
    slug: one.slug, name: one.name, kind: one.kind, state: one.state, deploymentId: waits ? `build-${one.slug}` : null, ok: waits,
    reasons: one.state === 'unbuilt' ? ['The last version does not start: the print view is missing.'] : [],
    kinds: [], design: one.kind === 'app' && waits ? design : null,
    opens: one.slug === 'rooms' ? [{ label: 'Rooms', onlyIf: ['Shown on the website is ticked'], fields: [{ label: 'Name', file: false }, { label: 'Photo', file: true }] }, { label: 'Opening hours', onlyIf: [], fields: [{ label: 'Day', file: false }, { label: 'Hours', file: false }] }] : [],
    site: one.kind === 'site' ? { url: 'https://www.acme.example', missing: ['privacy'], empty: websiteFlows.filter((flow) => flow.empty).map(({ slug, name, live }) => ({ slug, name, live })) } : null,
  }
}

function review(w, slugs) {
  const parts = w.parts.filter((one) => slugs.includes(one.slug)).map((one) => reviewed(w, one))
  const calls = slugs.includes('website') && slugs.includes('leave') ? [{ key: 'website>leave.days', caller: 'Company website', what: 'Who is away on a day', holder: 'Leave planner' }] : []
  const releases = w.releases.filter((release) => release.parts.some((one) => slugs.includes(one.slug)))
  return { ready: parts.some((one) => one.ok) && parts.every((one) => one.ok || one.state === 'current'), busy: false, parts, calls, releases, viewer: w.viewer }
}

function publish(w, slugs) {
  const going = w.parts.filter((one) => slugs.includes(one.slug) && one.state === 'new')
  w.releases.unshift({ id: randomUUID(), kind: 'publish', at: new Date().toISOString(), by: person, undoneById: null, mayTakeBack: true, parts: going.map((one) => ({ slug: one.slug, name: one.name, from: one.version?.number ?? null, first: !one.live, current: true, needsAdmin: false })) })
  for (const one of going) Object.assign(one, { state: 'current', live: true, changes: [], version: { number: (one.version?.number ?? 0) + 1, since: new Date().toISOString() } })
  for (const one of w.apps) if (going.some((gone) => gone.slug === one.slug)) one.published = true
}

const detail = (w, slug, origin) => ({
  ...w.sites.find((one) => one.slug === slug),
  previewUrl: `${origin}/preview/${slug}`,
  checklist: [{ item: 'readyBuild', done: true }, { item: 'ownDomain', done: true }, { item: 'legalPages', done: false }],
  builds: [
    { id: 'b3', status: 'ready', commit: 'c3f91aa27', createdAt: ago(5), error: null, isPreview: true, isLive: false },
    { id: 'b2', status: 'failed', commit: 'b2077d110', createdAt: ago(29), error: 'The page “Prices” links to a picture that does not exist.', isPreview: false, isLive: false },
    { id: 'b1', status: 'ready', commit: 'a1500e4cd', createdAt: ago(300), error: null, isPreview: false, isLive: true },
  ],
})

/** A plain square, so that an app with an icon image has one. */
function icon() {
  const size = 64
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: size }, (_, x) => Buffer.from([40, 90 + x, 220]))])
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.from([0, 0, 0, size, 0, 0, 0, size, 8, 2, 0, 0, 0])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}

/** The answer to one request of the person's, or undefined when there is no such route. */
export function answerWorkspace(w, { method, path, body, origin }) {
  const get = method === 'GET'
  let found
  const at = (pattern) => (found = pattern.exec(path))
  if (path === '/api/openbuild/apps') return { build: { canStart: w.viewer.mayPublish, reason: w.viewer.mayPublish ? null : 'members_off' }, apps: w.apps, sites: w.sites }
  if (path === '/api/openbuild/overview') return { parts: w.parts, chats: w.chats, viewer: { isAdmin: w.viewer.isAdmin } }
  if (path === '/api/openbuild/bundles') return { bundles: [] }
  if (at(/^\/api\/app-icons\/[0-9a-f]+$/)) return { png: icon() }
  if (at(/^\/api\/openbuild\/apps\/([^/]+)$/)) {
    const one = [...w.apps, ...w.parts].filter((row) => row.slug === found[1])
    if (body.action === 'rename') for (const row of one) row.name = body.name
    if (body.action === 'delete') for (const list of ['apps', 'parts']) w[list] = w[list].filter((row) => row.slug !== found[1])
    return { ok: true }
  }
  if (at(/^\/api\/openbuild\/sites\/([^/]+)$/)) return detail(w, found[1], origin)
  if (at(/^\/api\/openbuild\/sites\/([^/]+)\/go-live$/)) return { release: { number: 5 }, liveUrl: `${origin}/live/${found[1]}`, withoutOwnDomain: false }
  if (at(/^\/api\/openbuild\/sites\/([^/]+)\/rollback$/)) return { ok: true }
  if (at(/^\/api\/websites\/([^/]+)(\/lifecycle|\/domains)?$/)) {
    const one = w.parts.find((row) => row.slug === found[1])
    const listed = w.sites.find((row) => row.slug === found[1])
    if (method === 'PATCH') one.name = listed.name = body.name
    if (found[2] === '/lifecycle') one.offline = body.action === 'archive'
    if (body?.action === 'add') w.domains.push({ domain: body.domain, url: `https://${body.domain}`, state: 'proof', checkedAt: null, records: [{ type: 'TXT', name: `_openbase.${body.domain}`, value: 'openbase-verify=q8w2zt' }] })
    if (body?.action === 'remove') w.domains = w.domains.filter((row) => row.domain !== body.domain)
    return { website: { slug: one.slug, name: one.name, address: 'https://acme-website.openbase.example', domains: w.domains, mayManageDomains: w.viewer.isAdmin } }
  }
  if (at(/^\/api\/openbuild\/asks\/([^/]+)$/)) {
    const ask = w.asks.get(found[1])
    if (!get) ask.state = body.allow ? 'allowed' : 'refused'
    return { ask }
  }
  if (at(/^\/api\/openbuild\/parts\/([^/]+)\/(publish|undo|try)$/)) {
    const slugs = found[1].split('~')
    if (found[2] === 'try') {
      const parts = w.parts.filter((one) => slugs.includes(one.slug)).map((one) => ({ slug: one.slug, name: one.name, kind: one.kind, commit: 'c3f91aa', links: { admin: `${origin}/apps/${one.slug}?as=admin`, member: `${origin}/apps/${one.slug}?as=member` } }))
      return { sandbox: { id: randomUUID(), expiresAt: new Date(Date.now() + 2 * HOUR).toISOString() }, parts, leftOut: [] }
    }
    if (found[2] === 'undo') for (const release of w.releases) if (release.id === body.release) release.undoneById = randomUUID()
    if (found[2] === 'publish' && get) return review(w, slugs)
    if (found[2] === 'publish' && w.viewer.mayPublish) publish(w, slugs)
    return { published: w.viewer.mayPublish }
  }
  return undefined
}

/** What the agent's key opens before it changes something that existed before (ADR 0133). */
export function openAsk(w) {
  const ask = { id: randomUUID(), state: 'open', reason: 'The website shows who is away, so the leave planner has to share it.', parts: [{ slug: 'leave', name: 'Leave planner', kind: 'app', live: true, usedBy: ['Company website'] }, { slug: 'website', name: 'Company website', kind: 'site', live: true, usedBy: [] }] }
  w.asks.set(ask.id, ask)
  return ask
}
