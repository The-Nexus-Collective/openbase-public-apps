import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  calls: [] as { name: string; input: Record<string, unknown> }[],
  navigations: [] as string[],
  tree: null as unknown,
  favorites: [] as { id: string; title: string; icon: string | null }[],
}))

vi.mock('@openbase/app-sdk/react', () => ({
  useMe: () => ({ user: { id: 'me', role: 'member' } }),
  useReadAction: (_app: unknown, name: string) => ({ data: name === 'tree' ? h.tree : { pages: h.favorites } }),
  useAction: (_app: unknown, name: string) => ({
    run: async (input: Record<string, unknown>) => {
      h.calls.push({ name, input })
      return { id: 'made' }
    },
  }),
}))

vi.mock('@openbase/app-sdk/ui', () => ({
  notify: async () => {},
  useNavigate: () => (to: string) => {
    h.navigations.push(to)
  },
  useShellContext: () => ({ locale: 'en' }),
}))

vi.mock('../openbase.app', () => ({ default: {} }))

const node = (id: string, parent: string | null, kind: 'page' | 'space' = 'page', extra: Record<string, unknown> = {}) => ({ id, slug: id, title: id.toUpperCase(), parent, kind, private: false, icon: null, ...extra })

const settle = () => new Promise((done) => setTimeout(done, 0))

describe('the sidebar', () => {
  beforeEach(() => {
    h.calls = []
    h.navigations = []
    h.favorites = [{ id: 'b', title: 'Menu', icon: '🍽️' }]
    h.tree = {
      own: 'own',
      company: 'co',
      admin: false,
      truncated: false,
      nodes: [node('co', null, 'space'), node('own', null, 'space', { private: true }), node('a', 'co'), node('b', 'a', 'page', { icon: '🍽️' }), node('c', 'co'), node('p', 'own'), node('s', 'hidden')],
    }
  })

  it('shows favourites, the spaces with their pages, the private pages and what is shared from elsewhere', async () => {
    const { useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    expect(nav.sections!.map((s) => s.id)).toEqual(['favorites', 'spaces', 'private', 'shared'])
    expect(nav.sections![0]!.items).toEqual([{ title: '🍽️ Menu', path: '/pages/b', icon: undefined }])
    const [co] = nav.sections![1]!.items
    expect(co).toMatchObject({ title: 'CO', path: '/pages/co', expanded: true, add: { title: 'Add a page inside' } })
    expect(co!.children!.map((c) => c.path)).toEqual(['/pages/a', '/pages/c'])
    expect(co!.children![0]!.children!.map((c) => c.title)).toEqual(['🍽️ B'])
    expect(nav.sections![2]!.items.map((i) => i.path)).toEqual(['/pages/p'])
    expect(nav.sections![3]!.items.map((i) => i.path)).toEqual(['/pages/s'])
    expect(nav.sections![1]!.movable && nav.sections![2]!.movable).toBe(true)
  })

  it('moves a dragged page into the page it was dropped on, before the page it was dropped above, or to the top of the private pages', async () => {
    const { onNavigation, useNavigation } = await import('../src/navigation')
    useNavigation()
    onNavigation({ type: 'move', section: 'spaces', path: '/pages/c', into: '/pages/a', before: null })
    onNavigation({ type: 'move', section: 'spaces', path: '/pages/c', into: null, before: '/pages/a' })
    onNavigation({ type: 'move', section: 'private', path: '/pages/c', into: null, before: null })
    onNavigation({ type: 'move', section: 'spaces', path: '/pages/c', into: null, before: null })
    await settle()
    expect(h.calls).toEqual([
      { name: 'movePage', input: { id: 'c', parent: 'a' } },
      { name: 'movePage', input: { id: 'c', parent: 'co', before: 'a' } },
      { name: 'movePage', input: { id: 'c', parent: 'own' } },
    ])
  })

  it('adds an untitled page inside with the +, and keeps, copies, deletes or moves from the entry menu', async () => {
    const { onNavigation, useNavigation } = await import('../src/navigation')
    useNavigation()
    onNavigation({ type: 'add', path: '/pages/a' })
    onNavigation({ type: 'menu', path: '/pages/c', entry: 'favorite' })
    onNavigation({ type: 'menu', path: '/pages/b', entry: 'unfavorite' })
    onNavigation({ type: 'menu', path: '/pages/c', entry: 'duplicate' })
    onNavigation({ type: 'menu', path: '/pages/c', entry: 'delete' })
    onNavigation({ type: 'menu', path: '/pages/c', entry: 'move' })
    await settle()
    expect(h.calls).toEqual([
      { name: 'createPage', input: { parent: 'a', title: 'Untitled', inBody: true } },
      { name: 'favorite', input: { page: 'c', on: true } },
      { name: 'favorite', input: { page: 'b', on: false } },
      { name: 'duplicatePage', input: { id: 'c', title: 'C (copy)' } },
      { name: 'archivePage', input: { id: 'c' } },
      { name: 'openPage', input: { id: 'made' } },
    ])
    expect(h.navigations).toEqual(['/pages/c', '/pages/made'])
  })

  it('renames from the entry menu on the page itself, and opens a page in a new tab', async () => {
    const { onNavigation, onPageRequest, useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    const entry = nav.sections!.find((s) => s.id === 'spaces')!.items[0]!.children!.find((i) => i.path === '/pages/a')!
    expect(entry.menu!.find((m) => 'id' in m && m.id === 'newTab')).toMatchObject({ openInNewTab: '/pages/a' })
    const asked: string[] = []
    const stop = onPageRequest('a', (kind) => asked.push(kind))
    onNavigation({ type: 'menu', path: '/pages/a', entry: 'rename' })
    onNavigation({ type: 'menu', path: '/pages/a', entry: 'move' })
    stop()
    expect(asked).toEqual(['rename', 'move'])
    expect(h.navigations).toEqual(['/pages/a', '/pages/a'])
    expect(h.calls).toEqual([])
  })

  it('makes the + of the private pages create an untitled page there, opened with its title to type over', async () => {
    const { addInside, madeNow, useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    const before = nav.sections!.find((s) => s.id === 'private')!.add!
    expect(before).toEqual({ title: 'New page', path: expect.stringMatching(/^\/new\/own\/\d+$/) })
    madeNow.clear()
    await addInside('own', true)
    expect(h.calls).toEqual([
      { name: 'createPage', input: { parent: 'own', title: 'Untitled', inBody: true } },
      { name: 'openPage', input: { id: 'made' } },
    ])
    expect(h.navigations).toEqual(['/pages/made'])
    expect(useNavigation()!.sections!.find((s) => s.id === 'private')!.add!.path).not.toBe(before.path)
    expect(madeNow.has('made')).toBe(true)
  })
})
