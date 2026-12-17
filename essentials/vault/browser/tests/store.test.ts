import { describe, expect, it, vi } from 'vitest'
import { EMPTY_TRUST, Store, type Workspace } from '../src/store'
import { memoryArea } from './harness'

const workspace = (slug: string): Workspace => ({
  slug, name: slug, appSlug: 'vault', locale: null, trust: EMPTY_TRUST,
  tokens: { access: 'fixture access', refresh: 'fixture refresh', expiresAt: 1 },
})

describe('extension storage updates', () => {
  it('reads the pre-upgrade Chrome records without rewriting local or session storage', async () => {
    const local = memoryArea()
    const session = memoryArea()
    const profile = {
      format: 'vault-profile-argon2id-3-64m-v1', personId: 'fixture', publicKey: 'key', salt: 'salt',
      encryptedPrivateKey: { format: 'xchacha20poly1305-v1', nonce: 'nonce', data: 'data' },
    }
    const trust = { profile, pins: { peer: 'key' }, versions: { sample: 2 } }
    const workspaces = { one: { ...workspace('one'), trust }, two: { ...workspace('two'), tokens: null } }
    const settings = { idleMinutes: 30, clipboardSeconds: 90 }
    const unlocked = { one: { personId: 'fixture', publicKey: 'key', secret: 'fixture' } }
    const appSessions = { one: { token: 'fixture', expiresAt: 123, frameUrl: 'https://example.test/vault/' } }
    await local.set({ workspaces, settings })
    await session.set({ unlocked, appSessions })
    const localWrite = vi.spyOn(local, 'set')
    const sessionWrite = vi.spyOn(session, 'set')
    const store = new Store(local, session)
    expect(await store.workspaces()).toStrictEqual(workspaces)
    expect(await store.settings()).toStrictEqual(settings)
    expect(await store.unlocked()).toStrictEqual(unlocked)
    expect(await store.appSessions()).toStrictEqual(appSessions)
    expect(localWrite).not.toHaveBeenCalled()
    expect(sessionWrite).not.toHaveBeenCalled()
  })

  it('rejects invalid trust versions, session tokens and unlock records', async () => {
    const store = new Store(memoryArea(), memoryArea())
    const trust = { ...EMPTY_TRUST, versions: { sample: 0 } }
    await store.local.set({ workspaces: { one: { ...workspace('one'), trust } } })
    await store.session.set({
      unlocked: { one: { personId: 'fixture', publicKey: 'key', secret: null } },
      appSessions: { one: { token: 123, expiresAt: 123, frameUrl: 'https://example.test/vault/' } },
    })
    expect(await store.workspaces()).toEqual({})
    expect(await store.unlocked()).toEqual({})
    expect(await store.appSessions()).toEqual({})
  })

  it('keeps workspace token and trust updates that arrive together', async () => {
    const store = new Store(memoryArea(), memoryArea())
    await Promise.all(['one', 'two'].map((slug) => store.saveWorkspace(workspace(slug))))
    const rotated = { access: 'fixture next access', refresh: 'fixture next refresh', expiresAt: 2 }
    await Promise.all([
      store.updateWorkspace('one', (w) => ({ ...w, tokens: rotated })),
      store.updateWorkspace('one', (w) => ({ ...w, trust: { ...w.trust, versions: { sample: 2 } } })),
      store.updateWorkspace('two', (w) => ({ ...w, name: 'Updated workspace' })),
    ])
    expect(await store.workspaces()).toMatchObject({
      one: { tokens: rotated, trust: { versions: { sample: 2 } } },
      two: { name: 'Updated workspace' },
    })
  })

  it('keeps another workspace open while clearing one workspace session', async () => {
    const store = new Store(memoryArea(), memoryArea())
    const session = { token: 'fixture', expiresAt: 2, frameUrl: 'https://example.test/vault/' }
    const identity = { personId: 'fixture', secret: 'fixture', publicKey: 'fixture' }
    await store.saveWorkspace(workspace('one'))
    await store.saveAppSession('one', session)
    await store.saveUnlocked('one', identity)
    await Promise.all([
      store.saveAppSession('two', session),
      store.removeWorkspace('one'),
      store.saveUnlocked('two', identity),
    ])
    expect(await store.appSessions()).toEqual({ two: session })
    expect(await store.unlocked()).toEqual({ two: identity })
    expect(await store.workspace('one')).toBeNull()
  })

  it('continues saving after a storage error', async () => {
    const area = memoryArea()
    vi.spyOn(area, 'set').mockRejectedValueOnce(new Error('fixture storage error'))
    const store = new Store(area, memoryArea())
    const failed = expect(store.saveWorkspace(workspace('one'))).rejects.toThrow('fixture storage error')
    await store.saveWorkspace(workspace('two'))
    await failed
    expect(Object.keys(await store.workspaces())).toEqual(['two'])
  })
})
