import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  calls: [] as { name: string; input: Record<string, unknown> }[],
  navigations: [] as string[],
  tree: null as unknown,
  favorites: [] as { id: string; title: string; icon: string | null }[],
  layout: { order: [], hidden: {}, limits: {}, sorts: {}, added: [] } as { order: string[]; hidden: Record<string, boolean>; limits: Record<string, number>; sorts: Record<string, 'manual' | 'changed'>; added: { id: string; title: string }[] },
  views: [] as unknown[],
  reads: [] as { name: string; input: unknown }[],
  arranged: [] as unknown[],
  shortcuts: ['page', 'database'] as string[],
  told: [] as unknown[],
  open: [] as string[],
  path: '/',
}))

vi.mock('react', async (actual) => ({
  ...(await actual<typeof import('react')>()),
  useState: <T,>(start: T) => [h.open.length ? h.open : start, (next: (now: string[]) => string[]) => {
    h.open = next(h.open)
  }],
}))

vi.mock('@openbase/app-sdk/react', () => ({
  useMe: () => ({ user: { id: 'me', role: 'member' } }),
  useReadAction: (_app: unknown, name: string, input: unknown) => {
    h.reads.push({ name, input })
    return { data: name === 'sidebarTree' ? h.tree : name === 'shortcuts' ? { keys: h.shortcuts } : name === 'sidebarViews' ? (input ? { views: h.views } : undefined) : { pages: h.favorites } }
  },
}))

vi.mock('../src/call', () => ({
  useCall: (name: string) => ({
    run: async (input: Record<string, unknown>) => {
      h.calls.push({ name, input })
      return { id: 'made' }
    },
  }),
}))

vi.mock('@openbase/app-sdk/ui', () => ({
  notify: async (told: unknown) => {
    h.told.push(told)
  },
  useNavigate: () => (to: string) => {
    h.navigations.push(to)
  },
  useShellContext: () => ({ locale: 'en' }),
  useNavigationLayout: () => h.layout,
  usePath: () => h.path,
  arrangeNavigation: async (change: unknown) => {
    h.arranged.push(change)
    return true
  },
}))

vi.mock('../openbase.app', () => ({ default: {} }))

const node = (id: string, parent: string | null, kind: 'page' | 'space' | 'database' = 'page', extra: Record<string, unknown> = {}) => ({ id, slug: id, title: id.toUpperCase(), parent, kind, private: false, icon: null, position: null, edited: '2026-11-20T10:00:00.000Z', ...extra })

const settle = () => new Promise((done) => setTimeout(done, 0))

describe('the sidebar', () => {
  beforeEach(() => {
    h.calls = []
    h.navigations = []
    h.reads = []
    h.arranged = []
    h.shortcuts = ['page', 'database']
    h.told = []
    h.open = []
    h.path = '/'
    h.views = []
    h.layout = { order: [], hidden: {}, limits: {}, sorts: {}, added: [] }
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
    expect(nav.sections!.map((s) => s.id)).toEqual(['quick', 'favorites', 'spaces', 'private', 'shared'])
    expect(nav.sections![1]!.items).toEqual([{ title: '🍽️ Menu', path: '/pages/b', icon: undefined }])
    const [co] = nav.sections![2]!.items
    expect(co).toMatchObject({ title: 'CO', path: '/pages/co', expanded: true, add: { title: 'Add a page inside' } })
    expect(co!.children!.map((c) => c.path)).toEqual(['/pages/a', '/pages/c'])
    expect(co!.children![0]!.children!.map((c) => c.title)).toEqual(['🍽️ B'])
    expect(nav.sections![3]!.items.map((i) => i.path)).toEqual(['/pages/p'])
    expect(nav.sections![4]!.items.map((i) => i.path)).toEqual(['/pages/s'])
    expect(nav.sections![2]!.movable && nav.sections![3]!.movable).toBe(true)
    expect(nav.sections!.every((s) => s.arrange)).toBe(true)
    expect(nav.sections![3]!.items[0]!.changed).toBeUndefined()
    expect(h.reads.find((r) => r.name === 'sidebarViews')!.input).toBeNull()
  })

  it('asks for the pages inside what the person opens and on the way to the page they are on', async () => {
    h.path = '/pages/b/view-1'
    const { onNavigation, useNavigation } = await import('../src/navigation')
    useNavigation()
    expect(h.reads.find((r) => r.name === 'sidebarTree')!.input).toEqual({ open: [], at: 'b' })
    onNavigation({ type: 'expand', path: '/pages/a', expanded: true })
    onNavigation({ type: 'expand', path: '/pages/c', expanded: false })
    onNavigation({ type: 'expand', path: '/pages/a', expanded: true })
    expect(h.open).toEqual(['a'])
    h.reads = []
    useNavigation()
    expect(h.reads.find((r) => r.name === 'sidebarTree')!.input).toEqual({ open: ['a'], at: 'b' })
  })

  it('reads the sidebar again for a page in a place it shows or shared with the person, not for one deep in a closed branch', async () => {
    const { sidebarTouches } = await import('../src/live-touches')
    const touches = sidebarTouches([node('co', null, 'space'), node('a', 'co')], 'me')
    const page = (id: string, record: Record<string, unknown>) => ({ collection: 'pages', id, record: { status: 'active', kind: 'page', title: id, ...record } }) as unknown as Parameters<typeof touches>[0]
    expect(touches(page('n1', { parent: 'a' }))).toBe(true)
    expect(touches(page('n2', { parent: 'far' }))).toBe(false)
    expect(touches(page('n3', { parent: 'far', viewers: ['me'] }))).toBe(true)
    expect(touches(page('n4', { parent: 'far', viewers: ['someone'] }))).toBe(false)
  })

  it('tells the shell when pages changed only to someone who sorts a section by it', async () => {
    h.layout = { ...h.layout, sorts: { private: 'changed' } }
    const { useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    expect(nav.sections![3]!.items[0]!.changed).toBe('2026-11-20T10:00:00.000Z')
  })

  it('starts the quick entries with New page and New database, and offers New page as the main button', async () => {
    const { useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    expect(nav.sections![0]!.items.map((i) => [i.title, i.path])).toEqual([
      ['New page', '/new/own/0'],
      ['New database', '/new-database/own/0'],
    ])
    expect(nav.action).toEqual({ title: 'New page', path: '/new/own/0', icon: 'add' })
  })

  it('turns a shortcut on from the section menu and adds a page from its own menu', async () => {
    const { onNavigation, useNavigation } = await import('../src/navigation')
    useNavigation()
    onNavigation({ type: 'section-menu', section: 'quick', entry: 'quick:library' })
    onNavigation({ type: 'menu', path: '/pages/c', entry: 'quick' })
    await settle()
    expect(h.calls).toEqual([
      { name: 'setShortcuts', input: { keys: ['page', 'database', 'library'] } },
      { name: 'setShortcuts', input: { keys: ['page', 'database', 'library', 'p:c'] } },
    ])
  })

  it('shows a page kept as a shortcut, takes it away from its menu and puts one dragged in before another', async () => {
    h.shortcuts = ['p:c', 'page']
    const { onNavigation, useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    expect(nav.sections![0]!.items.map((i) => i.path)).toEqual(['/pages/c', '/new/own/0'])
    onNavigation({ type: 'menu', path: '/pages/c', entry: 'quick:remove' })
    onNavigation({ type: 'move', section: 'quick', path: '/pages/a', into: null, before: '/new/own/0', from: 'spaces' })
    await settle()
    expect(h.calls).toEqual([
      { name: 'setShortcuts', input: { keys: ['page'] } },
      { name: 'setShortcuts', input: { keys: ['p:a', 'page'] } },
    ])
  })

  it('refuses a 26th shortcut and a fourth view in the sidebar', async () => {
    h.shortcuts = Array.from({ length: 25 }, (_, i) => `p:x${i}`)
    h.layout = { ...h.layout, added: ['v1', 'v2', 'v3'].map((v) => ({ id: `view:${v}`, title: v })) }
    const { onNavigation, toggleViewInSidebar, useNavigation } = await import('../src/navigation')
    useNavigation()
    onNavigation({ type: 'menu', path: '/pages/c', entry: 'quick' })
    expect(await toggleViewInSidebar(h.layout, 'v4', 'Four')).toBe(false)
    expect(await toggleViewInSidebar(h.layout, 'v3', 'v3')).toBe(true)
    expect(h.calls).toEqual([])
    expect(h.told).toEqual([
      { message: 'The sidebar holds up to 25 shortcuts. Remove one to add another.', tone: 'warning' },
      { message: 'The sidebar holds up to 3 database views. Remove one to add another.', tone: 'warning' },
    ])
    expect(h.arranged).toEqual([{ added: ['v1', 'v2'].map((v) => ({ id: `view:${v}`, title: v })) }])
  })

  it('shows each database view the person added to the sidebar as a section of its rows, opened from its menu', async () => {
    h.layout = { ...h.layout, added: [{ id: 'view:v1', title: 'Tasks · Open' }] }
    h.views = [{ id: 'v1', name: 'Open', database: { id: 'db', title: 'Tasks' }, rows: [{ id: 'r1', title: 'Write', icon: null }, { id: 'r2', title: 'Ship', icon: '🚀' }], total: 2 }]
    const { onNavigation, useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    expect(h.reads.find((r) => r.name === 'sidebarViews')!.input).toEqual({ views: ['v1'] })
    const view = nav.sections!.find((s) => s.id === 'view:v1')!
    expect(view).toMatchObject({ title: 'Tasks · Open', arrange: true })
    expect(view.items).toEqual([{ title: 'Write', path: '/pages/r1', icon: 'document' }, { title: '🚀 Ship', path: '/pages/r2', icon: undefined }])
    onNavigation({ type: 'section-menu', section: 'view:v1', entry: 'open' })
    expect(h.navigations).toEqual(['/pages/db/v1'])
  })

  it('opens a New menu on the private pages: a page, a database or a page from a template', async () => {
    const { onNavigation, useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    expect(nav.sections!.find((s) => s.id === 'private')!.menu!.map((m) => ('id' in m ? m.id : ''))).toEqual(['new:page', 'new:database', 'new:template'])
    onNavigation({ type: 'section-menu', section: 'private', entry: 'new:database' })
    onNavigation({ type: 'section-menu', section: 'private', entry: 'new:template' })
    await settle()
    expect(h.calls).toEqual([{ name: 'createDatabase', input: { parent: 'own', title: 'Untitled database', tags: 'Tags' } }])
    expect(h.navigations).toEqual(['/templates', '/pages/made'])
  })

  it('deletes a page dropped on Deleted pages, as its menu does, and moves one dropped into another section', async () => {
    const { onNavigation, useNavigation } = await import('../src/navigation')
    const nav = useNavigation()!
    expect(nav.items!.find((i) => i.path === '/deleted')).toMatchObject({ dropTarget: true })
    onNavigation({ type: 'drop', section: 'spaces', path: '/pages/c', target: '/deleted' })
    onNavigation({ type: 'drop', section: 'spaces', path: '/pages/co', target: '/deleted' })
    onNavigation({ type: 'move', section: 'private', from: 'spaces', path: '/pages/c', into: null, before: null })
    await settle()
    expect(h.calls).toEqual([
      { name: 'archivePage', input: { id: 'c' } },
      { name: 'movePage', input: { id: 'c', parent: 'own' } },
    ])
  })

  it('adds a view to the sidebar and takes it out again', async () => {
    const { toggleViewInSidebar, viewInSidebar } = await import('../src/navigation')
    expect(viewInSidebar(h.layout, 'v1')).toBe(false)
    await toggleViewInSidebar(h.layout, 'v1', 'Tasks · Open')
    const added = { ...h.layout, added: [{ id: 'view:v1', title: 'Tasks · Open' }] }
    expect(viewInSidebar(added, 'v1')).toBe(true)
    await toggleViewInSidebar(added, 'v1', 'Tasks · Open')
    expect(h.arranged).toEqual([{ added: [{ id: 'view:v1', title: 'Tasks · Open' }] }, { added: [] }])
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
      { name: 'createPage', input: { parent: 'a', title: 'Untitled', inBody: true, ready: true } },
      { name: 'favorite', input: { page: 'c', on: true } },
      { name: 'favorite', input: { page: 'b', on: false } },
      { name: 'duplicatePage', input: { id: 'c', title: 'C (copy)', children: true } },
      { name: 'archivePage', input: { id: 'c' } },
    ])
    expect(h.navigations).toEqual(['/pages/c', '/pages/made'])
  })

  it('lists the views of a database inside its entry, before the pages inside it', async () => {
    h.tree = { ...(h.tree as object), nodes: [node('co', null, 'space'), node('d', 'co', 'database')], views: [{ id: 'v1', database: 'd', name: 'All shifts', type: 'table' }, { id: 'v2', database: 'd', name: 'By day', type: 'calendar' }] }
    const { useNavigation } = await import('../src/navigation')
    const entry = useNavigation()!.sections!.find((s) => s.id === 'spaces')!.items[0]!.children!.find((i) => i.path === '/pages/d')!
    expect(entry.children).toEqual([
      { title: 'All shifts', path: '/pages/d/v1', icon: 'grid' },
      { title: 'By day', path: '/pages/d/v2', icon: 'calendar' },
    ])
  })

  it('copies a database from its entry menu with its views and rows', async () => {
    h.tree = { ...(h.tree as object), nodes: [node('co', null, 'space'), node('d', 'co', 'database')] }
    const { onNavigation, useNavigation } = await import('../src/navigation')
    const entry = useNavigation()!.sections!.find((s) => s.id === 'spaces')!.items[0]!.children!.find((i) => i.path === '/pages/d')!
    expect(entry.menu!.some((m) => 'id' in m && m.id === 'duplicate')).toBe(true)
    onNavigation({ type: 'menu', path: '/pages/d', entry: 'duplicate' })
    await settle()
    expect(h.calls).toEqual([{ name: 'duplicateDatabase', input: { id: 'd', title: 'D (copy)' } }])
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
      { name: 'createPage', input: { parent: 'own', title: 'Untitled', inBody: true, ready: true } },
    ])
    expect(h.navigations).toEqual(['/pages/made'])
    expect(useNavigation()!.sections!.find((s) => s.id === 'private')!.add!.path).not.toBe(before.path)
    expect(madeNow.has('made')).toBe(true)
  })
})
