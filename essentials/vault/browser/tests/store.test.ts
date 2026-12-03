import { describe, expect, it, vi } from 'vitest'
import { EMPTY_TRUST, Store, type Workspace } from '../src/store'
import { memoryArea } from './harness'

const workspace = (slug: string): Workspace => ({
  slug, name: slug, appSlug: 'vault', locale: null, trust: EMPTY_TRUST,
  tokens: { access: 'fixture access', refresh: 'fixture refresh', expiresAt: 1 },
})

describe('extension storage updates', () => {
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
