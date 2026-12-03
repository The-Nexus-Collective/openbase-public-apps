import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { publicKeyFingerprint, type LockedProfile } from '../../src/crypto/vault'
import { Keyring } from '../src/keyring'
import { derive } from '../src/offscreen'
import { MEMBER, OWNER, WORKSPACE } from '../fixtures/platform'
import { harness, inProcess } from './harness'

type ProfileVector = { personId: string; password: string; privateKey: string; publicKey: string; profile: LockedProfile }
const profiles = (JSON.parse(readFileSync(new URL('../../desktop/vectors/profile.json', import.meta.url), 'utf8')) as { profiles: ProfileVector[] }).profiles

async function unlocked(archiveExampleLogin = false) {
  const h = await harness({ siteUrl: 'https://login.example.com/sign-in', archiveExampleLogin })
  await h.connections.connect()
  expect(await h.keyring.unlock(OWNER.password, inProcess)).toEqual({ unlocked: [WORKSPACE.slug], wrong: [], problems: [] })
  return h
}

describe('master password unlock in the offscreen document', () => {
  it.each(profiles.map((p) => [p.personId, p] as const))('opens the %s profile vector to its private key', async (_, vector) => {
    const answer = await derive({ target: 'offscreen', type: 'derive', profile: vector.profile, personId: vector.personId, password: vector.password })
    expect(answer.secret).toBe(vector.privateKey)
  })

  it('answers no secret for a wrong password or another person', async () => {
    const vector = profiles[0]!
    expect((await derive({ target: 'offscreen', type: 'derive', profile: vector.profile, personId: vector.personId, password: 'not the password' })).secret).toBeNull()
    expect((await derive({ target: 'offscreen', type: 'derive', profile: vector.profile, personId: 'someone-else', password: vector.password })).secret).toBeNull()
  })
})

describe('unlocking connected workspaces', () => {
  it('keeps the unlocked identity in session storage and the profile in the workspace trust', async () => {
    const h = await unlocked()
    expect(h.session.data.get('unlocked')).toEqual({ [WORKSPACE.slug]: { personId: OWNER.personId, publicKey: OWNER.publicKey, secret: expect.any(String) } })
    expect((await h.store.workspace(WORKSPACE.slug))?.trust.profile).toEqual(OWNER.profile)
    expect(JSON.stringify([...h.local.data.values()])).not.toContain((h.session.data.get('unlocked') as Record<string, { secret: string }>)[WORKSPACE.slug]!.secret)
  })

  it('names the workspaces a wrong master password did not open', async () => {
    const h = await harness()
    await h.connections.connect()
    expect(await h.keyring.unlock('wrong master password', inProcess)).toEqual({ unlocked: [], wrong: [WORKSPACE.slug], problems: [] })
    expect(h.session.data.get('unlocked')).toBeUndefined()
  })

  it('can unlock another workspace with its own password while keeping the first open', async () => {
    const h = await harness()
    const first = await h.connections.connect()
    await h.store.saveWorkspace({ ...first, slug: 'other', name: 'Other' })
    const call = h.connections.action.bind(h.connections)
    const actions = vi.spyOn(h.connections, 'action').mockImplementation((slug, name, input) =>
      slug === 'other' && name === 'getProfile' ? Promise.resolve(MEMBER.profile) : call(slug, name, input))
    expect(await h.keyring.unlock(OWNER.password, inProcess)).toEqual({ unlocked: [first.slug], wrong: ['other'], problems: [] })
    actions.mockClear()
    expect(await h.keyring.unlock(MEMBER.password, inProcess, undefined, 'other')).toEqual({ unlocked: ['other'], wrong: [], problems: [] })
    expect(actions).toHaveBeenCalledExactlyOnceWith('other', 'getProfile', {})
    expect(await h.store.unlocked()).toMatchObject({
      [first.slug]: { personId: OWNER.personId }, other: { personId: MEMBER.personId },
    })
  })

  it('reports the named workspace when opening another workspace succeeds', async () => {
    const h = await harness()
    const first = await h.connections.connect()
    await h.store.saveWorkspace({ ...first, slug: 'other', name: 'Other' })
    const call = h.connections.action.bind(h.connections)
    vi.spyOn(h.connections, 'action').mockImplementation((slug, name, input) =>
      slug === 'other' ? Promise.reject(new TypeError('network unavailable')) : call(slug, name, input))
    expect(await h.keyring.unlock(OWNER.password, inProcess)).toEqual({
      unlocked: [first.slug], wrong: [], problems: [{ workspace: 'other', code: 'offline' }],
    })
  })

  it('refuses a served profile that differs from the one this browser trusts', async () => {
    const h = await harness()
    await h.connections.connect()
    await h.store.updateWorkspace(WORKSPACE.slug, (w) => ({ ...w, trust: { ...w.trust, profile: { ...OWNER.profile, salt: 'AAAAAAAAAAAAAAAAAAAAAA' } } }))
    expect(await h.keyring.unlock(OWNER.password, inProcess)).toEqual({ unlocked: [], wrong: [], problems: [{ workspace: WORKSPACE.slug, code: 'inconsistent' }] })
  })
})

it('finds item types and section labels without indexing concealed values', async () => {
  const h = await unlocked()
  const { entries } = await h.keyring.list(null)
  const login = entries.find((item) => item.title === 'Bank')
  const note = entries.find((item) => item.title === 'Door code')
  expect(login?.type).toBe('')
  expect(await h.keyring.search('login', 'en')).toContain(login?.id)
  expect(await h.keyring.search('pålogging', 'nb')).toContain(login?.id)
  expect(await h.keyring.search('test fields', 'en')).toContain(note?.id)
  expect(await h.keyring.search('access code', 'en')).toContain(note?.id)
  expect(await h.keyring.search('sample custom value', 'en')).toEqual([])
})
describe('listing items', () => {
  it('lists the items of the person’s own vaults and suggests the ones for the page', async () => {
    const h = await unlocked()
    const list = await h.keyring.list('https://www.example.com/account')
    expect(list.problems).toEqual([])
    expect(list.entries.map((e) => [e.title, e.vaultName, e.suggested])).toEqual([
      ['Example login', 'Personal', true],
      ['Door code', 'Personal', false],
      ['Bank', 'Personal', false],
      ['Travel card', 'Personal', false],
    ])
    expect(JSON.stringify(list)).not.toContain('correct horse battery')
  })

  it('shares one concurrent vault scan while keeping each page’s suggestions separate', async () => {
    const { keyring, platform } = await unlocked()
    const scans = () => platform.calls.filter(({ path }) => path.endsWith('/actions/listVaults')).length
    const before = scans()
    const first = 'https://www.example.com/account'
    const second = 'https://bank.example.org/login'
    const [example, bank, inline] = await Promise.all([
      keyring.list(first),
      keyring.list(second),
      keyring.suggestions(first),
    ])
    expect(scans() - before).toBe(1)
    expect(example.entries.filter(({ suggested }) => suggested).map(({ title }) => title)).toEqual(['Example login'])
    expect(bank.entries.filter(({ suggested }) => suggested).map(({ title }) => title)).toEqual(['Bank'])
    expect(inline.map(({ title }) => title)).toEqual(['Example login'])
    expect(example.entries.map(({ title }) => title)).toEqual(bank.entries.map(({ title }) => title))
  })

  it('uses the saved domain rule for Open and fill on a secure alternate hostname', async () => {
    const { keyring } = await unlocked()
    const { entries } = await keyring.list(null)
    const login = entries.find(({ title }) => title === 'Example login')!
    const target = await keyring.fillDestination(login.id)
    expect(target?.href).toBe('https://login.example.com/sign-in')
    const destination = new URL('https://www.example.com')
    expect(await keyring.fillForDestination(login.id, target!, destination)).toMatchObject({ username: 'ana@example.com' })
  })

  it('lists a website-only login without exposing a Fill action', async () => {
    const { keyring } = await unlocked()
    const website = 'https://login.example.com/sign-in'
    await keyring.saveLogin((await keyring.destinations())[0]!.id, { title: 'Link only', url: website, username: '', password: '' })
    const { entries } = await keyring.list(website)
    const entry = entries.find(({ title }) => title === 'Link only')!
    expect(entry).toMatchObject({ suggested: true, canFill: false, canOpenAndFill: false })
    expect(await keyring.detail(entry.id, [], website)).toMatchObject({ fillAction: null })
    expect(await keyring.fillable(entry.id)).toBeNull()
  })

  it('reports copyable field keys and labels without any contents', async () => {
    const h = await unlocked()
    const { entries } = await h.keyring.list(null)
    const login = entries.find((entry) => entry.title === 'Example login')!
    const note = entries.find((entry) => entry.title === 'Door code')!
    const card = entries.find((entry) => entry.title === 'Travel card')!
    expect(login.copyable).toBe(true)
    expect(await h.keyring.copyFields(login.id)).toEqual([
      { key: 'username', label: '' }, { key: 'password', label: '' }, { key: 'totp', label: '' },
    ])
    expect(await h.keyring.copyFields(note.id)).toEqual([{ key: 'notes', label: '' }, { key: 'section:0:0', label: 'Access code' }])
    expect(card.copyable).toBe(false)
    expect(await h.keyring.copyFields(card.id)).toEqual([])
  })

  it('excludes archived items from the list, page suggestions, and filling', async () => {
    const h = await unlocked(true)
    const page = 'https://www.example.com/account'
    const { entries } = await h.keyring.list(page)
    expect(entries.map((entry) => entry.title)).toEqual(['Door code', 'Bank', 'Travel card'])
    expect(await h.keyring.suggestions(page)).toEqual([])
    const archived = h.platform.items[0]!
    expect(await h.keyring.fillable(`${WORKSPACE.slug}/${archived.vault}/${archived.id}`)).toBeNull()
  })

  it('keeps a vault shared by someone else closed until their fingerprint is checked, then opens it', async () => {
    const h = await unlocked()
    const first = await h.keyring.list(null)
    expect(first.blocked).toEqual([
      { workspace: WORKSPACE.slug, vault: h.platform.vaults[1]!.id, owner: MEMBER.personId, ownerName: 'Marta', kind: 'verify', fingerprint: await publicKeyFingerprint(MEMBER.publicKey) },
    ])
    await new Keyring(h.store, h.connections).trustOwner(
      WORKSPACE.slug, h.platform.vaults[1]!.id, MEMBER.personId, await publicKeyFingerprint(MEMBER.publicKey),
    )
    expect((await h.store.workspace(WORKSPACE.slug))?.trust.pins).toEqual({ [MEMBER.personId]: MEMBER.publicKey })
    const second = await h.keyring.list(null)
    expect(second.blocked).toEqual([])
    expect(second.entries.map((e) => e.title)).toContain('Team wifi')
  })

  it('remembers the highest key version of each vault and refuses an older one', async () => {
    const h = await unlocked()
    await h.keyring.list(null)
    const personal = h.platform.vaults[0]!
    expect((await h.store.workspace(WORKSPACE.slug))?.trust.versions).toEqual({ [personal.keyId]: 1 })
    await h.store.updateWorkspace(WORKSPACE.slug, (w) => ({ ...w, trust: { ...w.trust, versions: { [personal.keyId]: 2 } } }))
    const list = await h.keyring.list(null)
    expect(list.blocked).toContainEqual(expect.objectContaining({ vault: personal.id, kind: 'error', code: 'inconsistent' }))
    expect(list.entries).toEqual([])
  })

  it('shows one item, its password only when revealed, and its one-time code', async () => {
    const h = await unlocked()
    const { entries } = await h.keyring.list(null)
    const id = entries.find((e) => e.title === 'Example login')!.id
    h.clock.now = 59_750
    const detail = await h.keyring.detail(id, [])
    expect(detail).toMatchObject({ title: 'Example login', username: 'ana@example.com', hasPassword: true, vaultName: 'Personal', workspaceName: 'Acme', websites: ['https://login.example.com/sign-in'] })
    expect(detail?.fields).toEqual([{ key: 'password', label: '', value: null, concealed: true }])
    expect(detail?.totp).toEqual({ code: '996554', validUntil: 60_000 })
    expect((await h.keyring.detail(id, ['password']))?.fields[0]?.value).toBe('correct horse battery')
    expect(await h.keyring.secret(id, 'password')).toBe('correct horse battery')
    expect(await h.keyring.secret(id, 'totp')).toBe('996554')
  })

  it('opens the vaults again after the service worker restarts, from session storage alone', async () => {
    const h = await unlocked()
    const restarted = new Keyring(h.store, h.connections)
    const list = await restarted.list(null)
    expect(list.entries.map((e) => e.title)).toContain('Example login')
  })

  it('holds nothing after a lock', async () => {
    const h = await unlocked()
    await h.keyring.list(null)
    h.keyring.lock()
    await h.store.clearUnlocked()
    expect((await h.keyring.list(null)).entries).toEqual([])
  })
})
