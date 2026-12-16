import { describe, expect, it, vi } from 'vitest'
import { Inline, OFFER_TTL_MS, SIGN_IN_TTL_MS, type Target, type ToContent } from '../src/inline'
import { publicKeyFingerprint } from '../../src/crypto/vault'
import { MEMBER, OWNER, WORKSPACE } from '../fixtures/platform'
import { harness, inProcess } from './harness'

const SITE = 'https://example.com/login'
const TAB = 7

async function setup(options: { unlock?: boolean; sharedExampleLoginFirst?: boolean; archiveExampleLogin?: boolean } = {}) {
  const { unlock, ...fixture } = options
  const h = await harness(fixture)
  await h.connections.connect()
  if (unlock !== false) await h.keyring.unlock(OWNER.password, inProcess)
  const sent: Array<{ target: Target; message: ToContent }> = []
  const deadlines: Array<number | null> = []
  let counter = 0
  let generated = 0
  const inline = new Inline({
    keyring: h.keyring,
    session: h.session,
    suppressedSaveOrigins: () => h.store.suppressedSaveOrigins(),
    suppressSaveOrigin: (origin) => h.store.setSavePromptSuppressed(origin, true),
    unlocked: async () => Object.keys(await h.store.unlocked()).length > 0,
    generate: async () => `generated-${++generated}`,
    send: async (target, message) => {
      sent.push({ target, message })
    },
    now: () => h.clock.now,
    setOfferDeadline: async (deadline) => { deadlines.push(deadline) },
    token: () => `token-${String(++counter).padStart(16, '0')}`,
  })
  const frame = (url = SITE, tabId = TAB) => ({ tabId, frameId: 3, documentId: 'doc-1', url })
  return { ...h, inline, sent, frame, deadlines }
}

describe('inline menu', () => {
  it('suggests only the logins for the frame’s site and fills the chosen one into that frame', async () => {
    const { inline, sent, frame } = await setup()
    const token = await inline.openMenu(frame(), 'login')
    const view = await inline.menuView(token, { tabId: TAB })
    expect(view).toMatchObject({ state: 'ready', site: 'example.com', entries: [{ title: 'Example login', username: 'ana@example.com', hasCode: true }] })
    if (view.state !== 'ready') throw new Error('not ready')
    await inline.pick(token, { tabId: TAB }, { kind: 'login', id: view.entries[0]!.id })
    expect(sent).toEqual([
      { target: { tabId: TAB, documentId: 'doc-1' }, message: { type: 'fill', origin: 'https://example.com', login: { username: 'ana@example.com', password: 'correct horse battery' } } },
      { target: { tabId: TAB, documentId: 'doc-1' }, message: { type: 'close' } },
    ])
  })

  it('never fills a login into a frame of another site, nor answers a menu of another tab', async () => {
    const { inline, keyring, sent, frame } = await setup()
    const { entries } = await keyring.list(null)
    const bank = entries.find((e) => e.title === 'Bank')!
    const token = await inline.openMenu(frame(), 'login')
    await expect(inline.pick(token, { tabId: TAB }, { kind: 'login', id: bank.id })).rejects.toThrow('not_found')
    await expect(inline.menuView(token, { tabId: TAB + 1 })).rejects.toThrow('not_found')
    expect(sent).toEqual([])
  })

  it('offers the one-time code of the matching login for a code field', async () => {
    const { inline, sent, frame } = await setup()
    const token = await inline.openMenu(frame(), 'code')
    const view = await inline.menuView(token, { tabId: TAB })
    if (view.state !== 'ready') throw new Error('not ready')
    await inline.pick(token, { tabId: TAB }, { kind: 'code', id: view.entries[0]!.id })
    expect(sent[0]?.message).toMatchObject({ type: 'fill', origin: 'https://example.com', code: expect.stringMatching(/^\d{6}$/) })
  })

  it('keeps a generated password for the site until it is saved', async () => {
    const { inline, sent, frame } = await setup()
    const first = await inline.openMenu(frame('https://example.com/signup'), 'new')
    expect(await inline.menuView(first, { tabId: TAB })).toMatchObject({ state: 'ready', generated: 'generated-1', entries: [] })
    await inline.pick(first, { tabId: TAB }, { kind: 'generated' })
    expect(sent[0]?.message).toEqual({ type: 'fill', origin: 'https://example.com', generated: 'generated-1' })
    const again = await inline.openMenu(frame('https://example.com/signup'), 'new')
    expect(await inline.menuView(again, { tabId: TAB })).toMatchObject({ generated: 'generated-1' })
  })

  it('shows the same hostname across ports but keeps generated drafts separate', async () => {
    const { inline, frame } = await setup()
    const first = await inline.openMenu(frame('http://localhost:4791/signup'), 'new')
    expect(await inline.menuView(first, { tabId: TAB })).toMatchObject({ site: 'localhost', generated: 'generated-1' })
    await inline.pick(first, { tabId: TAB }, { kind: 'generated' })
    const other = await inline.openMenu(frame('http://localhost:4792/signup'), 'new')
    expect(await inline.menuView(other, { tabId: TAB })).toMatchObject({ site: 'localhost', generated: 'generated-2' })
    const again = await inline.openMenu(frame('http://localhost:4791/signup'), 'new')
    expect(await inline.menuView(again, { tabId: TAB })).toMatchObject({ site: 'localhost', generated: 'generated-1' })
  })

  it('asks to unlock while Vault is locked', async () => {
    const { inline, frame } = await setup({ unlock: false })
    const token = await inline.openMenu(frame(), 'login')
    expect(await inline.menuView(token, { tabId: TAB })).toEqual({ state: 'locked' })
  })
})

describe('offline Vault views', () => {
  it('distinguishes an unreachable listing from an empty list and retries immediately', async () => {
    const { inline, frame, connections } = await setup()
    const token = await inline.openMenu(frame(), 'login')
    const action = vi.spyOn(connections, 'action').mockRejectedValueOnce(new TypeError('network unavailable'))
    expect(await inline.menuView(token, { tabId: TAB })).toEqual({ state: 'offline' })
    expect(await inline.menuView(token, { tabId: TAB })).toMatchObject({ state: 'ready', entries: [{ title: 'Example login' }] })
    action.mockRestore()
  })

  it('shows no save choices when a previously pending offer cannot check the workspace', async () => {
    const { inline, frame, keyring, connections } = await setup({ unlock: false })
    await inline.capture(frame(), { username: 'synthetic@example.com', password: 'synthetic input' })
    const token = (await inline.pending(TAB))!
    await keyring.unlock(OWNER.password, inProcess)
    const action = vi.spyOn(connections, 'action').mockRejectedValueOnce(new TypeError('network unavailable'))
    expect(await inline.offerView(token, { tabId: TAB })).toMatchObject({ state: 'offline' })
    expect(await inline.offerView(token, { tabId: TAB })).toMatchObject({ state: 'save' })
    action.mockRestore()
  })
})

describe('save and update', () => {
  it.each([false, true])('offers an update after a positive route transition (new document: %s)', async (navigation) => {
    const { inline, frame, session } = await setup()
    inline.stageSignIn(frame(), { username: 'ana@example.com', password: 'synthetic replacement' })
    expect(await inline.pending(TAB)).toBeNull()
    expect(await session.get('offers')).not.toHaveProperty('offers')
    const destination = { ...frame('https://example.com/account'), documentId: navigation ? 'doc-2' : 'doc-1' }
    await inline.signInResult(destination, false, navigation)
    const token = await inline.pending(TAB)
    expect(token).not.toBeNull()
    expect(await inline.offerView(token!, { tabId: TAB })).toMatchObject({ state: 'update', username: 'ana@example.com' })
  })

  it('drops pending sign-ins on expiry or when Vault locks', async () => {
    const { inline, frame, clock } = await setup()
    const candidate = { username: 'ana@example.com', password: 'synthetic replacement' }
    const destination = frame('https://example.com/account')
    inline.stageSignIn(frame(), candidate)
    clock.now += SIGN_IN_TTL_MS
    await inline.signInResult(destination, false, false)
    expect(await inline.pending(TAB)).toBeNull()
    inline.stageSignIn(frame(), candidate)
    await inline.clearOffers()
    await inline.signInResult(destination, false, false)
    expect(await inline.pending(TAB)).toBeNull()
  })

  it('schedules cleanup at the offer deadline and closes obsolete prompts', async () => {
    const { inline, frame, clock, deadlines, sent, session } = await setup({ unlock: false })
    await inline.capture(frame(), { username: 'test@example.net', password: 'synthetic input' })
    const token = await inline.pending(TAB)
    expect(token).not.toBeNull()
    expect(deadlines.at(-1)).toBe(clock.now + OFFER_TTL_MS)
    clock.now += OFFER_TTL_MS
    await inline.expireOffers()
    expect(Object.hasOwn(await session.get('offers'), 'offers')).toBe(false)
    expect(deadlines.at(-1)).toBeNull()
    expect(sent.at(-1)?.message).toEqual({ type: 'offerClose', token })
    await inline.offerDismiss(token!, { tabId: TAB })
    expect(sent.at(-1)?.message).toEqual({ type: 'offerClose', token })
  })

  it('clears captured offers and cancels their deadline on lock cleanup', async () => {
    const { inline, frame, deadlines, sent, session } = await setup({ unlock: false })
    await inline.capture(frame(), { username: 'test@example.net', password: 'synthetic input' })
    const token = await inline.pending(TAB)
    await inline.clearOffers()
    expect(Object.hasOwn(await session.get('offers'), 'offers')).toBe(false)
    expect(deadlines.at(-1)).toBeNull()
    expect(sent.at(-1)?.message).toEqual({ type: 'offerClose', token })
  })

  it('suppresses and restores prompts for the exact saved origin only', async () => {
    const { inline, store, sent, frame } = await setup({ unlock: false })
    const form = frame('http://localhost:4791/login')
    const details = { username: 'test@example.net', password: 'fixture only' }
    await inline.capture(form, details)
    const token = await inline.pending(TAB)
    expect(token).not.toBeNull()
    await inline.offerNever(token!, { tabId: TAB })
    expect(await store.suppressedSaveOrigins()).toEqual(['http://localhost:4791'])
    expect(await inline.pending(TAB)).toBeNull()
    const before = sent.length
    await inline.capture(form, details)
    expect(sent).toHaveLength(before)
    await inline.capture(frame('http://localhost:4792/login'), details)
    expect(sent.at(-1)?.message.type).toBe('offer')
    await store.setSavePromptSuppressed('http://localhost:4791', false)
    await inline.capture(form, details)
    expect(await inline.pending(TAB)).not.toBeNull()
  })

  it('offers to save a new login in the top frame and saves it sealed in the personal vault', async () => {
    const { inline, keyring, platform, sent, frame } = await setup()
    await inline.capture(frame(), { username: 'new@example.com', password: 'brand new' })
    const offered = sent.at(-1)
    expect(offered).toEqual({ target: { tabId: TAB, frameId: 0 }, message: { type: 'offer', token: expect.any(String) } })
    const token = (offered!.message as { token: string }).token
    expect(await inline.pending(TAB)).toBe(token)
    const view = await inline.offerView(token, { tabId: TAB })
    if (view.state !== 'save') throw new Error(view.state)
    expect(view).toMatchObject({ site: 'example.com', username: 'new@example.com', title: 'example.com' })
    expect(view.destinations.map((d) => d.name)).toEqual(['Personal'])
    const before = platform.items.length
    await inline.offerSave(token, { tabId: TAB }, view.destinations[0]!.id)
    expect(platform.items.length).toBe(before + 1)
    expect(JSON.stringify(platform.items.at(-1))).not.toContain('brand new')
    expect(await keyring.same(SITE, 'new@example.com')).toEqual([{ id: expect.any(String), title: 'example.com', password: 'brand new' }])
    expect(await inline.pending(TAB)).toBeNull()
    expect(sent.at(-1)?.message).toEqual({ type: 'offerClose', token })
  })

  it('rejects editing the save username to an existing identity without overwriting it', async () => {
    const { inline, keyring, platform, frame } = await setup()
    const viewer = { tabId: TAB }
    await inline.capture(frame(), { username: 'new@example.com', password: 'synthetic new password' })
    const token = (await inline.pending(TAB))!
    const view = await inline.offerView(token, viewer)
    if (view.state !== 'save') throw new Error(view.state)
    const existing = (await keyring.same(SITE, 'ana@example.com'))[0]!
    const before = platform.items.length
    const destination = view.destinations[0]!.id
    await expect(inline.offerSave(token, viewer, destination, { title: 'Edited title', username: ' ANA@EXAMPLE.COM ' }))
      .rejects.toThrow('offer_username_exists')
    expect(platform.items.length).toBe(before)
    expect(await keyring.same(SITE, 'ana@example.com')).toEqual([existing])
    expect(await inline.pending(TAB)).toBe(token)
    await inline.offerSave(token, viewer, destination, { title: 'Edited title', username: 'different@example.com' })
    expect(platform.items.length).toBe(before + 1)
  })

  it('offers an update when the username is known with another password, and keeps the item', async () => {
    const { inline, keyring, platform, sent, frame } = await setup()
    await inline.capture(frame(), { username: 'ana@example.com', password: 'changed' })
    const token = (sent.at(-1)!.message as { token: string }).token
    const view = await inline.offerView(token, { tabId: TAB })
    expect(view).toMatchObject({ state: 'update', candidates: [{ title: 'Example login' }] })
    if (view.state !== 'update') throw new Error(view.state)
    await inline.offerSave(token, { tabId: TAB }, null, undefined, view.candidates[0]!.id)
    const [same] = await keyring.same(SITE, 'ana@example.com')
    expect(same?.password).toBe('changed')
    expect(platform.items.find((i) => i.id === same!.id.split('/')[2])?.version).toBe(2)
  })

  it('only creates a new login beside an existing match after explicit New Item confirmation', async () => {
    const { inline, keyring, frame, platform } = await setup()
    const viewer = { tabId: TAB }
    await inline.capture(frame(), { username: 'ana@example.com', password: 'synthetic new value' })
    const token = (await inline.pending(TAB))!
    const view = await inline.offerView(token, viewer)
    if (view.state !== 'update') throw new Error(view.state)
    const destination = view.destinations[0]!.id
    const untouched = structuredClone(platform.items)
    await expect(inline.offerSave(token, viewer, destination)).rejects.toThrow('offer_destination_changed')
    await expect(inline.offerSave(token, viewer, destination, undefined, view.candidates[0]!.id, true)).rejects.toThrow('conflict')
    expect(platform.items).toEqual(untouched)
    await inline.offerSave(token, viewer, destination, { title: 'Separate item', username: view.username }, undefined, true)
    expect(platform.items.slice(0, -1)).toEqual(untouched)
    expect(await keyring.same(SITE, view.username)).toContainEqual(expect.objectContaining({ title: 'Separate item', password: 'synthetic new value' }))
  })

  it('offers the existing site login when the form has no username', async () => {
    const { inline, frame } = await setup()
    await inline.capture(frame(), { username: '', password: 'new fixture password' })
    const token = (await inline.pending(TAB))!
    expect(await inline.offerView(token, { tabId: TAB })).toMatchObject({
      state: 'update', candidates: [{ title: 'Example login', username: 'ana@example.com' }],
    })
  })

  it.each([false, true])('chooses a writable destination when a view-only match is listed first (no editable match: %s)', async (archiveExampleLogin) => {
    const { inline, keyring, frame, platform } = await setup({ sharedExampleLoginFirst: true, archiveExampleLogin })
    const shared = platform.vaults[0]!
    const sharedItem = platform.items.find(({ vault, id }) => vault === shared.id && id.endsWith('-1'))!
    await keyring.trustOwner(WORKSPACE.slug, shared.id, MEMBER.personId, await publicKeyFingerprint(MEMBER.publicKey))
    const suggestions = (await keyring.suggestions(SITE)).filter(({ username }) => username === 'ana@example.com')
    expect(suggestions.map(({ title }) => title)).toEqual(archiveExampleLogin ? ['Shared example login'] : ['Shared example login', 'Example login'])
    await inline.capture(frame(), { username: 'ana@example.com', password: 'synthetic replacement' })
    const token = (await inline.pending(TAB))!
    const view = await inline.offerView(token, { tabId: TAB })
    if (archiveExampleLogin) {
      if (view.state !== 'save') throw new Error(view.state)
      expect(view.destinations.map(({ name }) => name)).toEqual(['Personal'])
      await inline.offerSave(token, { tabId: TAB }, view.destinations[0]!.id)
    } else {
      if (view.state !== 'update') throw new Error(view.state)
      expect(view.candidates.map(({ title }) => title)).toEqual(['Example login'])
      await inline.offerSave(token, { tabId: TAB }, null, undefined, view.candidates[0]!.id)
    }
    expect(sharedItem.version).toBe(1)
    expect(await keyring.same(SITE, 'ana@example.com')).toContainEqual(expect.objectContaining({ password: 'synthetic replacement' }))
  })

  it('updates only the selected account when multiple site logins match', async () => {
    const { inline, keyring, frame } = await setup()
    const [personal] = await keyring.destinations()
    await keyring.saveLogin(personal!.id, { title: 'Second login', url: SITE, username: 'other@example.com', password: 'fixture before' })
    await inline.capture(frame(), { username: '', password: 'fixture after' })
    const token = (await inline.pending(TAB))!
    const view = await inline.offerView(token, { tabId: TAB })
    if (view.state !== 'update') throw new Error(view.state)
    expect(view.candidates.map((candidate) => candidate.title)).toEqual(['Example login', 'Second login'])
    const target = view.candidates.find((candidate) => candidate.title === 'Second login')!
    await inline.offerSave(token, { tabId: TAB }, null, undefined, target.id)
    expect(await keyring.same(SITE, 'other@example.com')).toMatchObject([{ password: 'fixture after' }])
    expect(await keyring.same(SITE, 'ana@example.com')).toMatchObject([{ title: 'Example login', password: 'correct horse battery' }])
  })

  it('stays quiet when the login is already saved with this password', async () => {
    const { inline, sent, frame } = await setup()
    await inline.capture(frame(), { username: 'ana@example.com', password: 'correct horse battery' })
    expect(sent).toEqual([])
  })

  it('dismisses the pending offer after unlock when the saved password is already current', async () => {
    const { inline, keyring, frame, sent, session } = await setup({ unlock: false })
    await inline.capture(frame(), { username: 'ana@example.com', password: 'correct horse battery' })
    const token = (await inline.pending(TAB))!
    expect(await inline.offerView(token, { tabId: TAB })).toMatchObject({ state: 'locked' })
    await keyring.unlock(OWNER.password, inProcess)
    expect(await inline.offerView(token, { tabId: TAB })).toEqual({ state: 'gone' })
    expect(await inline.pending(TAB)).toBeNull()
    expect(await session.get('offers')).not.toHaveProperty('offers')
    expect(sent.at(-1)?.message).toEqual({ type: 'offerClose', token })
  })

  it('keeps the offer while locked and turns it into a save after unlocking, for at most five minutes', async () => {
    const { inline, keyring, clock, sent, frame } = await setup({ unlock: false })
    await inline.capture(frame(), { username: 'later@example.com', password: 'pw' })
    const token = (sent.at(-1)!.message as { token: string }).token
    expect(await inline.offerView(token, { tabId: TAB })).toEqual({ state: 'locked', site: 'example.com', username: 'later@example.com' })
    await keyring.unlock(OWNER.password, inProcess)
    expect(await inline.offerView(token, { tabId: TAB })).toMatchObject({ state: 'save' })
    clock.now += OFFER_TTL_MS
    expect(await inline.offerView(token, { tabId: TAB })).toEqual({ state: 'gone' })
  })

  it('answers an offer only in its own tab', async () => {
    const { inline, sent, frame } = await setup()
    await inline.capture(frame(), { username: 'x@example.com', password: 'pw' })
    const token = (sent.at(-1)!.message as { token: string }).token
    expect(await inline.offerView(token, { tabId: TAB + 1 })).toEqual({ state: 'gone' })
    await expect(inline.offerSave(token, { tabId: TAB + 1 }, null)).rejects.toThrow('not_found')
  })
})
