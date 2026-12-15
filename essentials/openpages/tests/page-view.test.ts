// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'

const h = vi.hoisted(() => ({
  handlers: {} as Record<string, (input: any) => Promise<any>>,
  refreshers: new Set<() => Promise<void>>(),
  canvas: [] as any[],
  canvasMounts: 0,
  notes: [] as string[],
  navigations: [] as string[],
  formFactor: 'desktop',
  writable: true,
  calls: [] as { name: string; input: any }[],
  conversation: null as any,
  visitor: false,
  here: [] as string[],
  teams: [] as unknown[],
}))

vi.mock('@openbase/app-sdk/react', async () => {
  const React = await import('react')
  const call = async (name: string, input: unknown) => {
    h.calls.push({ name, input })
    return h.handlers[name]!(input)
  }
  const pagesApi = {
    get: (id: string) => call('get', id),
    path: (id: string) => call('path', id),
    list: (q: unknown) => call('list', q),
  }
  const client = { files: { versions: (q: unknown) => call('versions', q) }, collection: () => pagesApi, action: (name: string, input?: unknown) => call(name, input ?? {}) }
  return {
    useAction: (_app: unknown, name: string) => {
      const [loading, setLoading] = React.useState(false)
      const [data, setData] = React.useState<unknown>(null)
      const run = React.useCallback(
        async (input?: unknown) => {
          setLoading(true)
          try {
            const result = await call(name, input ?? {})
            setData(result)
            for (const r of [...h.refreshers]) void r()
            return result
          } finally {
            setLoading(false)
          }
        },
        [name],
      )
      return { run, data, loading, error: null }
    },
    useReadAction: (_app: unknown, name: string, input: unknown) => {
      const key = input === null ? '' : JSON.stringify(input)
      const [data, setData] = React.useState<unknown>(null)
      const [error, setError] = React.useState<unknown>(null)
      const seq = React.useRef(0)
      const refresh = React.useCallback(async () => {
        const mine = ++seq.current
        try {
          const value = key ? await call(name, JSON.parse(key)) : null
          if (mine === seq.current) {
            setData(value)
            setError(null)
          }
        } catch (err) {
          if (mine === seq.current) setError(err)
        }
      }, [key, name])
      React.useEffect(() => {
        void refresh()
      }, [refresh])
      React.useEffect(() => {
        h.refreshers.add(refresh)
        return () => {
          h.refreshers.delete(refresh)
        }
      }, [refresh])
      return { data, loading: false, refreshing: false, error, refresh }
    },
    useClient: () => client,
    usePeople: () => ({ people: [], byId: new Map(), name: () => '', loading: false, error: null }),
    useTeams: (_app: unknown, query?: unknown) => {
      h.teams.push(query)
      return { teams: [], byId: new Map(), name: () => '', loading: false, error: null }
    },
    usePresence: () => ({ here: h.here, typing: [], setTyping: () => {} }),
    useMe: () => (h.visitor ? { user: { id: 'visitor', role: 'visitor' }, env: 'live', access: null } : { user: { id: 'p1', role: 'member' }, env: 'live', access: null }),
  }
})

vi.mock('@openbase/app-sdk/ui', async () => {
  const React = await import('react')
  const e = React.createElement
  const box =
    (tag: string) =>
    ({ children }: { children?: unknown }) =>
      e('div', { 'data-el': tag }, children as never)
  return {
    Avatar: () => null,
    TINTS: ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'],
    Badge: box('badge'),
    Banner: box('banner'),
    Breadcrumbs: () => null,
    Button: ({ children, onPress }: any) => e('button', { onClick: onPress }, children),
    Conversation: (props: any) => {
      h.conversation = props
      return e('div', { 'data-el': 'conversation' })
    },
    Checkbox: () => null,
    Command: () => null,
    Toggle: ({ label, pressed, onChange }: any) => e('button', { onClick: () => onChange(!pressed) }, label),
    Tree: ({ label, items, onSelect, onToggle }: any) => e('div', { 'data-tree': label }, ...(items ?? []).flatMap(function all(i: any): any[] { return [e('button', { key: i.id, 'data-tree-item': i.id, onClick: () => onSelect(i.id) }, i.label), e('button', { key: `open-${i.id}`, 'data-tree-open': i.id, onClick: () => onToggle?.({ id: i.id, open: true }) }), ...(i.children ?? []).flatMap(all)] })),
    Canvas: (props: any) => {
      h.canvas.push(props)
      React.useEffect(() => {
        if (props.document) h.canvasMounts++
      }, [])
      React.useEffect(() => {
        if (props.document) props.onOpened?.({ file: props.document.file, app: { slug: 'openpages', name: 'OpenPages' }, writable: h.writable })
      }, [props.document?.file.id])
      return props.document ? e('div', { 'data-canvas': props.document.file.id }, props.children) : e('div', { 'data-reader': props.props.content.id, 'data-files': props.files.map((f: any) => f.id).join() })
    },
    CanvasView: ({ name, children }: any) => e('div', { 'data-view': name }, children),
    Board: () => null,
    Calendar: () => null,
    Card: box('card'),
    Filter: () => null,
    FilterBar: box('filter-bar'),
    Grid: box('grid'),
    Image: () => null,
    Properties: box('properties'),
    Property: () => null,
    Switch: () => null,
    Table: ({ rows }: any) => e('div', { 'data-table': rows.length }),
    Tabs: ({ tabs, value, onChange }: any) => e('div', { 'data-tabs': value }, ...tabs.map((t: any) => e('button', { key: t.value, onClick: () => onChange(t.value) }, t.label))),
    Timeline: () => null,
    UploadButton: () => null,
    Dialog: ({ open, children, actions }: any) => (open ? e('div', { 'data-el': 'dialog' }, children, actions) : null),
    Disclosure: box('disclosure'),
    Popover: box('popover'),
    EmptyState: ({ title }: any) => e('div', { 'data-el': 'empty' }, title),
    FileLink: () => null,
    Form: box('form'),
    List: box('list'),
    ListItem: ({ title, menu, onMenuSelect }: any) =>
      e('div', { 'data-item': title }, title, ...(menu ?? []).map((m: any) => e('button', { key: m.id, 'data-item-menu': `${title}:${m.id}`, onClick: () => onMenuSelect(m.id) }, m.label))),
    Menu: ({ items, onSelect }: any) => {
      const flat = (list: any[]): any[] => list.flatMap((i: any) => (i.items ? flat(i.items) : [i]))
      return e('div', null, ...flat(items).map((i: any) => e('button', { key: i.id ?? i.label, 'data-menu': i.id, onClick: () => onSelect(i.id) }, i.label)))
    },
    notify: async (text: string) => {
      h.notes.push(text)
    },
    openFileDialog: async () => null,
    saveFileDialog: async () => null,
    Page: ({ title, children, actions }: any) => e('div', { 'data-el': 'page' }, e('h1', null, title), e('div', null, children, ...(actions !== undefined && actions !== null && actions !== false ? [e('div', { key: 'slot-actions' }, actions)] : []))),
    PeopleField: () => null,
    RichText: ({ value }: any) => e('div', { 'data-rich': '1' }, value),
    RichTextField: ({ value }: any) => e('textarea', { 'data-body': '1', value, readOnly: true }),
    Section: box('section'),
    SegmentedControl: () => null,
    Select: ({ label, value, options, onChange }: any) => e('select', { 'data-field': label, value, onChange: (ev: any) => onChange(ev.target.value) }, ...options.map((o: any) => e('option', { key: o.value, value: o.value }, o.label))),
    Sortable: box('sortable'),
    SortableItem: box('sortable-item'),
    Stack: box('stack'),
    TeamField: () => null,
    Text: box('text'),
    Tooltip: box('tooltip'),
    TextField: ({ label, value, onChange }: any) => e('input', { 'data-field': label, value, onChange: (ev: any) => onChange(ev.target.value) }),
    useNavigate: () => (to: string) => {
      h.navigations.push(to)
    },
    useShellContext: () => ({ formFactor: h.formFactor, locale: 'en' }),
    usePath: () => '/pages/A',
    useNavigationLayout: () => ({ order: [], hidden: {}, limits: {}, sorts: {}, added: [] }),
    arrangeNavigation: async () => true,
    Split: box('split'),
    Pane: box('pane'),
    Divider: () => null,
  }
})

vi.mock('../openbase.app', async (original) => ({ ...(await original<Record<string, unknown>>()), default: {} }))

const file = (id: string) => ({ id, name: 'Page.json', size: 10, contentType: 'application/json' })
type Stored = { id: string; title: string; status: 'active' | 'archived'; content: ReturnType<typeof file> | null; write: boolean; body?: string }

const server: { pages: Record<string, Stored>; versions: Record<string, { id: string; current: boolean }[]> } = { pages: {}, versions: {} }

const view = (p: Stored) => ({
  page: { id: p.id, slug: p.id.toLowerCase(), title: p.title, summary: '', body: p.body ?? `body of ${p.id}`, aliases: [], status: p.status, kind: 'page', content: p.content, defaultSpace: false },
  access: { read: true, comment: p.write, write: p.write },
  admin: false,
  sharing: { own: false, private: false, viewers: [], viewerTeams: [], commenters: [], commenterTeams: [], contributors: [], contributorTeams: [], editors: [], editorTeams: [], everyone: 'none', adminManaged: false, mayShare: p.write, restricted: false, inherited: null },
  path: [],
  children: [],
  backlinks: [],
  links: {},
  assets: [],
})

const basicsOf = (p: Stored, more: Record<string, unknown> = {}) => ({ id: p.id, kind: 'page', status: p.status, content: p.content, access: { read: true, comment: p.write, write: p.write }, locked: false, title: p.title, look: { icon: null, iconImage: null, cover: null, coverY: null }, fullWidth: false, smallText: false, font: 'default', floatingToc: true, inlineComments: true, ...more })

const tick = async (turns: number) => {
  for (let i = 0; i < turns; i++) await new Promise((done) => setTimeout(done, 0))
}
const LAG = 2
const settle = async () => {
  await act(() => vi.advanceTimersByTimeAsync(100))
  await act(() => vi.advanceTimersByTimeAsync(100))
}

async function mount(id: string, block?: string) {
  const { PageView } = await import('../src/pages/page-view')
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  let go: (to: string) => void = () => {}
  function Host() {
    const [cur, set] = useState(id)
    go = set
    return createElement(PageView, { params: block ? { id: cur, block } : { id: cur } })
  }
  await act(async () => root.render(createElement(Host)))
  await settle()
  return { el, go: (to: string) => act(() => go(to)), unmount: () => act(() => root.unmount()) }
}

const shown = (el: HTMLElement) => el.querySelector('[data-canvas]')?.getAttribute('data-canvas') ?? null
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].filter((b) => b.textContent === text)
const until = async <T>(check: () => T) => {
  await settle()
  return check()
}
const showing = (el: HTMLElement, value: string | null) => until(() => expect(shown(el)).toBe(value))
const press = async (el: HTMLElement, selector: string) => {
  const found = await until(() => {
    const found = el.querySelector(selector)
    if (!found) throw new Error(`no ${selector}`)
    return found as HTMLButtonElement
  })
  await act(async () => found.click())
}
const pressText = async (el: HTMLElement, text: string) => {
  const found = await until(() => {
    const [found] = button(el, text)
    if (!found) throw new Error(`no button ${text}`)
    return found
  })
  await act(async () => found.click())
}
const confirmLast = async (el: HTMLElement) => {
  const last = await until(() => {
    const dialogs = el.querySelectorAll('[data-el="dialog"]')
    const found = dialogs[dialogs.length - 1]
    if (!found?.querySelector('button')) throw new Error('no dialog')
    return found
  })
  const buttons = last.querySelectorAll('button')
  await act(async () => (buttons[buttons.length - 1] as HTMLButtonElement).click())
}
const refreshAll = () =>
  act(async () => {
    const all = Promise.all([...h.refreshers].map((r) => r()))
    await vi.advanceTimersByTimeAsync(100)
    await all
  })

describe('the page screen with the editor', () => {
  beforeAll(async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    await import('../src/pages/page-view')
  })
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    h.canvas.length = 0
    h.canvasMounts = 0
    h.notes.length = 0
    h.calls.length = 0
    h.navigations.length = 0
    h.refreshers.clear()
    h.teams.length = 0
    h.formFactor = 'desktop'
    h.writable = true
    h.visitor = false
    h.here = []
    server.pages = {
      A: { id: 'A', title: 'Alpha', status: 'active', content: file('a1'), write: true },
      B: { id: 'B', title: 'Beta', status: 'active', content: file('b1'), write: true },
    }
    server.versions = { A: [{ id: 'a1', current: true }, { id: 'a0', current: false }], B: [{ id: 'b1', current: true }] }
    h.handlers = {
      pageView: async ({ id }) => {
        await tick(LAG)
        return view(server.pages[id]!)
      },
      pageHistory: async ({ page }) => ({ revisions: [{ id: 'r1', number: 1, kind: 'manual_edit', actorKind: 'user', actor: null, changeSummary: 'x', title: server.pages[page]!.title, at: '2026-11-18T10:00:00Z' }], attachments: [] }),
      sidebarTree: async () => ({ nodes: Object.values(server.pages).map((p) => ({ id: p.id, slug: p.id.toLowerCase(), title: p.title, parent: null, kind: 'page', private: false })), own: null, web: [] }),
      findPages: async () => ({ pages: Object.values(server.pages).map((p) => ({ id: p.id, slug: p.id.toLowerCase(), title: p.title, parent: null, kind: 'page', icon: null })) }),
      versions: async ({ id }) => server.versions[id]!.map((v) => ({ ...file(v.id), createdAt: '2026-11-18T10:00:00Z', current: v.current })),
      openPage: async () => ({ content: null }),
      comments: async () => ({
        comments: [
          { id: 'c1', author: 'p1', text: 'Mine', at: '2026-11-18T10:00:00Z', edited: false, mine: true, removable: true },
          { id: 'c2', author: 'p2', text: 'Theirs', at: '2026-11-18T10:01:00Z', edited: true, mine: false, removable: true },
          { id: 'c3', author: 'p3', text: 'Kept', at: '2026-11-18T10:02:00Z', edited: false, mine: false, removable: false },
        ],
        truncated: false,
        commenting: true,
      }),
      addComment: async () => ({ id: 'c4' }),
      revertPage: async ({ page }) => {
        await tick(LAG)
        server.pages[page]!.content = file('a2-reverted')
        return { archived: false, revision: 2 }
      },
      archivePage: async ({ id }) => {
        await tick(LAG)
        server.pages[id]!.status = 'archived'
        return {}
      },
      restorePage: async ({ id }) => {
        await tick(LAG)
        server.pages[id]!.status = 'active'
        return {}
      },
    }
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('opens the editor from the page basics before the page view answers, keeps the same editor when it does and handles what it said meanwhile', async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>((done) => (answer = done))
    h.handlers.pageView = async ({ id }) => {
      await answered
      return view(server.pages[id]!)
    }
    h.handlers.pageBasics = async ({ id }) => basicsOf(server.pages[id]!)
    h.handlers.renamePage = async () => ({})
    const { el, unmount } = await mount('A')
    const early = el.querySelector('[data-canvas="a1"]')
    expect(early).not.toBeNull()
    act(() => h.canvas.at(-1).onMessage({ type: 'title', title: 'Alpha two' }))
    expect(h.calls.some((c) => c.name === 'renamePage')).toBe(false)

    answer()
    await settle()
    expect(el.querySelector('[data-canvas="a1"]')).toBe(early)
    expect(h.canvasMounts).toBe(1)
    expect(h.calls.find((c) => c.name === 'renamePage')?.input).toEqual({ id: 'A', title: 'Alpha two' })
    unmount()
  })

  it('loads what the early editor asks for its menus and databases before the page view answers', async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>((done) => (answer = done))
    h.handlers.pageView = async ({ id }) => {
      await answered
      return view(server.pages[id]!)
    }
    h.handlers.pageBasics = async ({ id }) => basicsOf(server.pages[id]!)
    h.handlers.templates = async () => ({ templates: [] })
    h.handlers.databasePreviews = async () => ({ databases: [] })
    h.handlers.setReminder = async () => ({})
    const { el, unmount } = await mount('A')
    expect(el.querySelector('[data-canvas="a1"]')).not.toBeNull()
    act(() => h.canvas.at(-1).onMessage({ type: 'menus' }))
    act(() => h.canvas.at(-1).onMessage({ type: 'databases' }))
    await settle()
    expect(h.calls.some((c) => c.name === 'templates')).toBe(true)
    expect(h.calls.find((c) => c.name === 'databasePreviews')?.input).toEqual({ page: 'A' })
    expect(h.calls.some((c) => c.name === 'pageView' && c.input.id === 'A')).toBe(true)
    answer()
    await settle()
    expect(h.calls.filter((c) => c.name === 'templates')).toHaveLength(1)
    unmount()
  })

  it('asks for the previews of the databases the editor shows, so a database just placed needs no saved text', async () => {
    h.handlers.databasePreviews = async () => ({ databases: [] })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    act(() => editor().onMessage({ type: 'databases', databases: ['D1'], linked: ['D2'] }))
    await settle()
    expect(h.calls.filter((c) => c.name === 'databasePreviews').at(-1)?.input).toEqual({ page: 'A', databases: ['D1'], linked: ['D2'] })
    unmount()
  })

  it('keeps a locked page locked in the editor opened from the page basics, and shows its title and layout from the start', async () => {
    h.handlers.pageView = () => new Promise(() => {})
    h.handlers.pageBasics = async ({ id }) => basicsOf(server.pages[id]!, { locked: true, fullWidth: true, look: { icon: '🚀', iconImage: null, cover: null, coverY: null } })
    const locked = await mount('A')
    expect(locked.el.querySelector('[data-canvas="a1"]')).not.toBeNull()
    const early = h.canvas.filter((c) => c.document)
    expect(early.length).toBeGreaterThan(0)
    for (const c of early) {
      expect(c.props.locked).toBe(true)
      expect(c.props.head.mayChange).toBe(false)
    }
    expect(early.at(-1).props).toMatchObject({ fullWidth: true, head: { title: 'Alpha', icon: '🚀' } })
    locked.unmount()

    h.canvas.length = 0
    h.handlers.pageBasics = async ({ id }) => basicsOf(server.pages[id]!)
    const open = await mount('A')
    expect(h.canvas.at(-1).props).toMatchObject({ locked: false, head: { title: 'Alpha', mayChange: true } })
    open.unmount()
  })

  it('gives the editor of another page the props of that page from its first draw', async () => {
    h.handlers.pageBasics = async ({ id }) => basicsOf(server.pages[id]!)
    const { el, go, unmount } = await mount('A')
    await showing(el, 'a1')
    h.canvas.length = 0
    go('B')
    await showing(el, 'b1')
    const onB = h.canvas.filter((c) => c.document?.file.id === 'b1')
    expect(onB.length).toBeGreaterThan(0)
    for (const c of onB) expect(c.props).toMatchObject({ page: 'B', head: { title: 'Beta' } })
    unmount()
  })

  it('waits for the page view before opening a deleted page, a space or a page the person may not open', async () => {
    let answer: () => void = () => {}
    const answered = new Promise<void>((done) => (answer = done))
    h.handlers.pageView = async ({ id }) => {
      await answered
      return view(server.pages[id]!)
    }
    server.pages.A!.status = 'archived'
    h.handlers.pageBasics = async ({ id }) => basicsOf(server.pages[id]!)
    const deleted = await mount('A')
    expect(deleted.el.querySelector('[data-canvas]')).toBeNull()
    answer()
    await settle()
    expect(deleted.el.querySelector('[data-canvas]')).toBeNull()
    expect(deleted.el.querySelector('[data-reader="a1"]')).not.toBeNull()
    deleted.unmount()

    h.handlers.pageBasics = async ({ id }) => basicsOf(server.pages[id]!, { kind: 'space', status: 'active' })
    h.handlers.pageView = () => new Promise(() => {})
    const space = await mount('B')
    expect(space.el.querySelector('[data-canvas]')).toBeNull()
    space.unmount()

    const { OpenBaseError } = await import('@openbase/app-sdk')
    const refused = () => Promise.reject(new OpenBaseError(404, 'not_found', 'Page not found'))
    h.handlers.pageBasics = refused
    h.handlers.pageView = refused
    const hidden = await mount('B')
    expect(hidden.el.querySelector('[data-canvas]')).toBeNull()
    hidden.unmount()
  })

  it('opens the editor on the content an action rewrote: a revert, deleting and restoring', async () => {
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    await pressText(el, 'History')
    await press(el, '[data-item-menu$=":revert"]')
    await confirmLast(el)
    await showing(el, 'a2-reverted')

    server.pages.A!.content = file('a5-autosaved')
    await refreshAll()
    expect(shown(el)).toBe('a2-reverted')
    await press(el, '[data-menu="delete"]')
    await confirmLast(el)
    await showing(el, null)
    expect(el.querySelector('[data-reader]')?.getAttribute('data-reader')).toBe('a5-autosaved')
    await pressText(el, 'Restore')
    await showing(el, 'a5-autosaved')
    unmount()
  })

  it('edits the page in its editor on a phone too, with editing it as text kept as a fallback', async () => {
    h.formFactor = 'phone'
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    expect(el.querySelector('[data-body]')).toBeNull()
    await press(el, '[data-menu="editText"]')
    await until(() => expect(el.querySelector<HTMLTextAreaElement>('[data-body]')?.value).toBe('body of A'))
    unmount()
  })

  it('offers editing as text only on a phone', async () => {
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    expect(el.querySelector('[data-menu="editText"]')).toBeNull()
    unmount()
  })

  it('asks for a version only on the page it belongs to, and drops the request on another page', async () => {
    const { el, go, unmount } = await mount('A')
    await showing(el, 'a1')
    await pressText(el, 'History')
    await press(el, '[data-item-menu$=":restore"]')
    await confirmLast(el)
    const onA = await until(() => {
      const last = h.canvas.at(-1)
      expect(last.props.restore?.file).toBe('a0')
      return last
    })
    expect(onA.files.map((f: { id: string }) => f.id)).toContain('a0')

    go('B')
    const onB = await until(() => {
      const last = h.canvas.at(-1)
      expect(last.document.record).toBe('B')
      return last
    })
    expect(onB.props.restore).toBeNull()
    expect(onB.files.map((f: { id: string }) => f.id)).not.toContain('a0')
    go('A')
    await until(() => expect(h.canvas.at(-1).document.record).toBe('A'))
    expect(h.canvas.at(-1).props.restore).toBeNull()
    unmount()
  })

  it('comments through the page on screen, offers edit only on one\'s own and remove where allowed, and takes none on a deleted page', async () => {
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    await pressText(el, 'Comments')
    await until(() => expect(h.conversation?.messages).toHaveLength(3))
    expect(h.conversation.messages.map((m: any) => [m.id, m.menu.map((i: any) => i.id)])).toEqual([
      ['c1', ['unread', 'mute', 'copyLink', 'edit', 'delete']],
      ['c2', ['unread', 'mute', 'copyLink', 'delete']],
      ['c3', ['unread', 'mute', 'copyLink']],
    ])
    expect(h.conversation.composer).toBe(true)
    expect(h.conversation.messages[0].menu.find((i: any) => i.id === 'copyLink').share.path).toBe('/pages/A?thread=c1')
    act(() => h.conversation.onSend({ value: 'Looks good @[Ana](person:p2)', attachments: [], mentions: [] }))
    await until(() => expect(h.calls.find((c) => c.name === 'addComment')?.input).toEqual({ page: 'A', text: 'Looks good @[Ana](person:p2)' }))
    unmount()

    server.pages.A!.status = 'archived'
    h.conversation = null
    const gone = await mount('A')
    await pressText(gone.el, 'Comments')
    await until(() => expect(h.conversation?.composer).toBe(false))
    expect(h.conversation.messages[0].menu.map((i: any) => i.id)).toEqual(['copyLink', 'delete'])
    gone.unmount()
  })

  it('shows backlinks and the comments on the whole page above it as the page is customized, and keeps the choice per page', async () => {
    const shown = (show: Record<string, string>) => async ({ id }: { id: string }) => ({ ...view(server.pages[id]!), page: { ...view(server.pages[id]!).page, ...show }, backlinks: [{ id: 'L', slug: 'linker', title: 'Linker' }] })
    h.handlers.pageView = shown({ showBacklinks: 'expanded', showDiscussions: 'expanded' })
    h.handlers.setPageOptions = async () => ({})
    h.conversation = null
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    await until(() => expect(el.querySelector('[data-item="Linker"]')).not.toBeNull())
    await until(() => expect(h.conversation?.messages.map((m: any) => m.id)).toEqual(['c1', 'c2', 'c3']))
    act(() => h.conversation.onSend({ value: 'On the whole page' }))
    await until(() => expect(h.calls.find((c) => c.name === 'addComment')?.input).toEqual({ page: 'A', text: 'On the whole page' }))
    await press(el, '[data-menu="backlinks:off"]')
    await until(() => expect(h.calls.find((c) => c.name === 'setPageOptions')?.input).toEqual({ id: 'A', showBacklinks: 'off' }))
    unmount()

    h.handlers.pageView = shown({ showBacklinks: 'off', showDiscussions: 'off' })
    h.conversation = null
    const off = await mount('A')
    await showing(off.el, 'a1')
    expect(off.el.querySelector('[data-item="Linker"]')).toBeNull()
    expect(h.conversation).toBeNull()
    off.unmount()
  })

  it('puts reactions on selected words through the page and shows them in the editor', async () => {
    const listed = h.handlers.comments!
    h.handlers.comments = async (input) => ({ ...(await listed(input)), onWords: [{ id: 'w1', block: 'b1', quote: 'quick', offset: 4, endBlock: null, endQuote: null, span: null, reactions: [{ emoji: '👍', count: 2, mine: true, people: ['p1', 'p2'] }] }] })
    h.handlers.reactToWords = async () => ({ id: 'w2', emoji: '🎉', on: true })
    h.handlers.reactToComment = async () => ({ id: 'w1', emoji: '👍', on: false })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    await until(() => expect(h.canvas.at(-1).props.wordReactions).toEqual([{ id: 'w1', block: 'b1', quote: { quote: 'quick', at: 4, endBlock: null, endQuote: null, span: null }, reactions: [{ emoji: '👍', count: 2, mine: true }] }]))
    act(() => h.canvas.at(-1).onMessage({ type: 'reactWords', emoji: '🎉', block: 'b1', quote: 'fox', at: 10 }))
    await until(() => expect(h.calls.find((c) => c.name === 'reactToWords')?.input).toEqual({ page: 'A', block: 'b1', emoji: '🎉', quote: 'fox', offset: 10 }))
    act(() => h.canvas.at(-1).onMessage({ type: 'react', comment: 'w1', emoji: '👍' }))
    await until(() => expect(h.calls.find((c) => c.name === 'reactToComment')?.input).toEqual({ id: 'w1', emoji: '👍' }))
    unmount()
  })

  it('makes a page from the @ menu, under this one or a place picked, and mentions it where @ was typed', async () => {
    h.handlers.createPage = async ({ title }) => ({ id: `new-${title}`, slug: title.toLowerCase().replace(/\s+/g, '-') })
    h.handlers.sidebarTree = async () => ({ nodes: [{ id: 'S', slug: 's', title: 'Ops', parent: null, kind: 'space', private: false }, ...Object.values(server.pages).map((p) => ({ id: p.id, slug: p.id.toLowerCase(), title: p.title, parent: 'S', kind: 'page', private: false }))], own: null, web: [] })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    act(() => h.canvas.at(-1).onMessage({ type: 'mentionPage', key: 'k1', title: 'Gate rota', pick: false }))
    await until(() => expect(h.canvas.at(-1).props.mentioned).toEqual({ key: 'k1', mentions: [{ type: 'pageMention', slug: 'gate-rota', label: 'Gate rota' }] }))
    expect(h.calls.find((c) => c.name === 'createPage')?.input).toEqual({ parent: 'A', title: 'Gate rota' })

    act(() => h.canvas.at(-1).onMessage({ type: 'mentionPage', key: 'k2', title: 'Night rota', pick: true }))
    await press(el, '[data-tree-item="B"]')
    await pressText(el, 'Create')
    await until(() => expect(h.canvas.at(-1).props.mentioned).toEqual({ key: 'k2', mentions: [{ type: 'pageMention', slug: 'night-rota', label: 'Night rota' }] }))
    expect(h.calls.filter((c) => c.name === 'createPage').at(-1)?.input).toEqual({ parent: 'B', title: 'Night rota' })
    unmount()
  })

  it('[S911] opens a page without reading the pages of the workspace, and loads the places to move to as they are opened', async () => {
    h.handlers.sidebarTree = async () => ({ nodes: [{ id: 'S', slug: 's', title: 'Ops', parent: null, kind: 'space', private: false }, { id: 'B', slug: 'b', title: 'Beta', parent: 'S', kind: 'page', private: false }], own: null, web: [] })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    expect(h.calls.map((c) => c.name).filter((n) => n === 'tree' || n === 'sidebarTree' || n === 'findPages')).toEqual([])
    act(() => h.canvas.at(-1).onMessage({ type: 'moveBlock', block: 'b1', blocks: [] }))
    await until(() => expect(h.calls.filter((c) => c.name === 'sidebarTree').map((c) => c.input)).toEqual([{ open: [] }]))
    await press(el, '[data-tree-open="B"]')
    await until(() => expect(h.calls.filter((c) => c.name === 'sidebarTree').at(-1)?.input).toEqual({ open: ['B'] }))
    expect(h.calls.some((c) => c.name === 'tree')).toBe(false)
    unmount()
  })

  it('[S912] answers the editor\'s page search with the pages found, leaving out the page itself', async () => {
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    act(() => h.canvas.at(-1).onMessage({ type: 'findPages', key: 'q1', query: 'Be' }))
    act(() => h.canvas.at(-1).onMessage({ type: 'findPages', key: 'q2', query: 'Bet' }))
    await settle()
    await until(() => expect(h.canvas.at(-1).props.found).toEqual({ key: 'q2', pages: [{ id: 'B', slug: 'b', title: 'Beta', icon: null }] }))
    expect(h.calls.filter((c) => c.name === 'findPages').map((c) => c.input)).toEqual([{ query: 'Bet' }])
    act(() => h.canvas.at(-1).onMessage({ type: 'findPages', key: 'q3', ids: ['B'] }))
    await until(() => expect(h.canvas.at(-1).props.found?.key).toBe('q3'))
    expect(h.calls.filter((c) => c.name === 'findPages').at(-1)?.input).toEqual({ ids: ['B'] })
    unmount()
  })

  it('invites people from the @ menu to this page only, with a message as a comment, and mentions them', async () => {
    const typed = (field: HTMLInputElement | HTMLSelectElement, value: string) => {
      const proto = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
      act(() => field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })))
    }
    const field = (label: string) => until(() => {
      const found = el.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-field="${label}"]`)
      if (!found) throw new Error(`no ${label}`)
      return found
    })
    h.handlers.inviteToPage = async ({ email }) => ({ ...view(server.pages.A!).sharing, invited: { id: `id-${email}`, name: email.split('@')[0], guest: true } })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    expect(h.canvas.at(-1).props.mayShare).toBe(true)
    act(() => h.canvas.at(-1).onMessage({ type: 'inviteMention', key: 'k3' }))
    const emails = await field('E-mail addresses')
    typed(emails, 'ola@example.org, kari@example.org')
    typed(el.querySelector<HTMLSelectElement>('[data-field="Access"]')!, 'comment')
    typed(el.querySelector<HTMLInputElement>('[data-field="Message"]')!, 'Please check the rota')
    const place = el.querySelector<HTMLSelectElement>('[data-field="Add to"]')!
    typed(place, 'workspace')
    await until(() => expect(el.textContent).toContain('OpenPages cannot add members to the workspace'))
    typed(place, 'page')
    await pressText(el, 'Invite')
    await until(() => expect(h.canvas.at(-1).props.mentioned).toEqual({ key: 'k3', mentions: [{ type: 'personMention', id: 'id-ola@example.org', label: 'ola' }, { type: 'personMention', id: 'id-kari@example.org', label: 'kari' }] }))
    expect(h.calls.filter((c) => c.name === 'inviteToPage').map((c) => c.input)).toEqual([
      { page: 'A', email: 'ola@example.org', level: 'comment' },
      { page: 'A', email: 'kari@example.org', level: 'comment' },
    ])
    expect(h.calls.find((c) => c.name === 'addComment')?.input).toEqual({ page: 'A', text: '@[ola](person:id-ola@example.org) @[kari](person:id-kari@example.org) Please check the rota' })
    unmount()
  })

  it('switches the floating table of contents and the inline comments of a page in Appearance, and hands them to the editor', async () => {
    h.handlers.pageView = async ({ id }: { id: string }) => ({ ...view(server.pages[id]!), page: { ...view(server.pages[id]!).page, floatingToc: false, inlineComments: true } })
    h.handlers.setPageOptions = async () => ({})
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    expect(h.canvas.at(-1).props).toMatchObject({ floatingToc: false, inlineComments: true })
    await press(el, '[data-menu="floatingToc"]')
    await until(() => expect(h.calls.find((c) => c.name === 'setPageOptions')?.input).toEqual({ id: 'A', floatingToc: true }))
    await press(el, '[data-menu="inlineComments"]')
    await until(() => expect(h.calls.filter((c) => c.name === 'setPageOptions').at(-1)?.input).toEqual({ id: 'A', inlineComments: false }))
    unmount()

    h.handlers.pageView = async ({ id }: { id: string }) => ({ ...view(server.pages[id]!), page: { ...view(server.pages[id]!).page, floatingToc: true, inlineComments: false } })
    const again = await mount('A')
    await showing(again.el, 'a1')
    await until(() => expect(h.canvas.at(-1).props).toMatchObject({ floatingToc: true, inlineComments: false }))
    again.unmount()
  })

  it('shows a visitor holding a link the page as text, with where it sits and the pages inside it, and calls no action', async () => {
    h.visitor = true
    const record = (id: string, title: string, extra = {}) => ({ id, title, status: 'active', kind: 'page', summary: '', body: '', ...extra })
    h.handlers.get = async (id: string) => (id === 'A' ? record('A', 'Alpha', { body: 'Hello <!-- contrib:x --> [[beta|Beta]]' }) : null)
    h.handlers.path = async () => [record('P', 'Parent')]
    h.handlers.list = async () => [record('C', 'Child')]
    const { el, go, unmount } = await mount('A')
    await until(() => expect(el.textContent).toContain('Alpha'))
    expect(el.querySelector('[data-rich]')?.textContent).toBe('Hello  **Beta**')
    expect(el.querySelector('[data-item="Child"]')).not.toBeNull()
    expect(el.querySelector('[data-canvas]')).toBeNull()
    expect(h.calls.map((c) => c.name).sort()).toEqual(['get', 'list', 'path'])
    go('B')
    await until(() => expect(el.textContent).toContain('Nothing to read here'))
    unmount()
  })

  it('offers no version to restore while the editor may not save', async () => {
    h.writable = false
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    await pressText(el, 'History')
    await until(() => expect(el.querySelector('[data-item-menu$=":revert"]')).not.toBeNull())
    expect(el.querySelector('[data-item-menu$=":restore"]')).toBeNull()
    unmount()
  })

  it('shows each database the editor placed live, with its views, a full page link and read-only for who may not change it', async () => {
    const queried: { database: string; view?: string }[] = []
    const viewOf = (id: string, name: string, type: string) => ({ id, name, type, position: 0, filters: [], sorts: [], match: 'and', groups: [], personal: false, groupBy: null, shown: [], layout: { order: [], sizes: {} }, dateBy: null, endBy: null, coverBy: 'page', openIn: 'side', limit: null, subGroupBy: null, display: {} })
    const views = [viewOf('v1', 'All rows', 'table'), viewOf('v2', 'By status', 'board')]
    let writable = true
    h.handlers.queryView = async (input: { database: string; view?: string }) => {
      queried.push(input)
      const view = views.find((v) => v.id === input.view) ?? views[0]!
      return { database: { id: input.database, title: 'Tasks', writable, adds: writable }, properties: [], views, view, rows: [{ id: 'r1', title: 'Write', icon: null, values: {} }], groups: null, linked: {}, covers: {}, truncated: false, total: 1, subItems: null, dependencies: null }
    }
    h.handlers.rowTemplates = async () => ({ templates: [], defaultTemplate: null })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const canvas = () => h.canvas.at(-1)
    await act(() => canvas().onViews([{ name: 'database:b1', data: { database: 'D1' } }, { name: 'database:b2', data: { nothing: true } }]))
    await until(() => expect(el.querySelector('[data-view="database:b1"] [data-table]')).not.toBeNull())
    expect(el.querySelector('[data-view="database:b2"]')).toBeNull()
    expect(queried[0]).toMatchObject({ database: 'D1' })
    const live = () => el.querySelector('[data-view="database:b1"]') as HTMLElement
    await until(() => expect(live().querySelector('[data-tabs]')?.getAttribute('data-tabs')).toBe('v1'))
    expect(live().textContent).toContain('Tasks')
    expect([...live().querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining(['All rows', 'By status', 'New view', 'New row', 'Open as full page']))

    act(() => [...live().querySelectorAll('button')].find((b) => b.textContent === 'By status')!.click())
    await until(() => expect(live().querySelector('[data-tabs]')?.getAttribute('data-tabs')).toBe('v2'))
    expect(queried.at(-1)).toMatchObject({ database: 'D1', view: 'v2' })
    act(() => [...live().querySelectorAll('button')].find((b) => b.textContent === 'Open as full page')!.click())
    expect(h.navigations.at(-1)).toBe('/pages/D1')

    writable = false
    await refreshAll()
    await until(() => expect([...live().querySelectorAll('button')].map((b) => b.textContent)).not.toContain('New row'))
    expect([...live().querySelectorAll('button')].map((b) => b.textContent)).not.toContain('New view')

    await act(() => canvas().onViews([]))
    await until(() => expect(el.querySelector('[data-view]')).toBeNull())
    unmount()
  })

  it('opens a link to a block with that block in focus, and offers to copy a link to a block and to the page', async () => {
    const { el, unmount } = await mount('A', 'blk-1')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    await until(() => expect(editor().props.focus?.block).toBe('blk-1'))
    act(() => editor().onMessage({ type: 'blockLink', block: 'blk-1' }))
    act(() => editor().onMessage({ type: 'pageLink' }))
    act(() => editor().onMessage({ type: 'blockLink', block: '../x' }))
    await until(() => expect(h.notes).toHaveLength(2))
    expect(h.notes as unknown[]).toEqual([
      { message: 'Link to the block', links: [{ label: 'Copy link', share: { path: '/pages/A/blk-1', title: 'Alpha' } }] },
      { message: 'Link to this page', links: [{ label: 'Copy link', share: { path: '/pages/A', title: 'Alpha' } }] },
    ])
    unmount()
  })

  it('unlocks a locked page for me only, from "Locked" in the header, and locks it again', async () => {
    h.handlers.pageView = async ({ id }: { id: string }) => ({ ...view(server.pages[id]!), page: { ...view(server.pages[id]!).page, locked: true } })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    expect(editor().props.locked).toBe(true)
    expect(el.querySelector('[data-el="banner"]')).toBeNull()
    await press(el, '[data-menu="me"]')
    await until(() => expect(editor().props.locked).toBe(false))
    expect(editor().props.head.mayChange).toBe(false)
    await pressText(el, 'Re-lock')
    await until(() => expect(editor().props.locked).toBe(true))
    expect(h.calls.some((c) => c.name === 'setPageOptions')).toBe(false)
    unmount()
  })

  it('opens quick find when the editor asks with Mod+K, and starts presenting from the page menu', async () => {
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    expect(h.calls.some((c) => c.name === 'recent')).toBe(false)
    act(() => editor().onMessage({ type: 'find' }))
    await until(() => expect(h.calls.some((c) => c.name === 'recent')).toBe(true))
    await press(el, '[data-menu="present"]')
    await until(() => expect(editor().props.present).toBeGreaterThan(0))
    unmount()
  })

  it('jumps to where someone on the page is when their face is pressed, and says so when they have no cursor', async () => {
    h.here = ['p2']
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    await press(el, '[data-el="tooltip"] button')
    await until(() => expect(editor().props.jump).toMatchObject({ person: 'p2' }))
    act(() => editor().onMessage({ type: 'jumped', at: editor().props.jump.at, found: false }))
    await until(() => expect(h.notes).toEqual(['This person has no cursor on the page right now']))
    unmount()
  })

  it('starts the synced blocks, suggestions, synced copies and visitors of a page from its address in one read, before the page itself arrives', async () => {
    const shown = h.handlers.pageView!
    h.handlers.pageView = async (input) => {
      const result = await shown(input)
      h.calls.push({ name: 'pageView:done', input })
      return result
    }
    h.handlers.pageSide = async () => ({ synced: [], copies: [], suggestions: [], visitors: [] })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const at = (name: string) => h.calls.findIndex((c) => c.name === name)
    expect(at('pageSide')).toBeGreaterThan(-1)
    expect(at('pageSide')).toBeLessThan(at('pageView:done'))
    expect(h.calls.filter((c) => c.name === 'pageSide').map((c) => c.input)).toEqual([{ page: 'A', extra: [] }])
    unmount()
  })

  it('loads templates, saved skills and teams only once the editor opens a menu', async () => {
    h.handlers.templates = async () => ({ templates: [{ id: 'T1', title: 'Meeting', icon: null, space: null }] })
    h.handlers.aiSkills = async () => ({ skills: [] })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    expect(h.calls.map((c) => c.name)).not.toContain('templates')
    expect(h.calls.map((c) => c.name)).not.toContain('aiSkills')
    expect(h.teams.every((q) => JSON.stringify(q) === '{"ids":[]}')).toBe(true)
    act(() => editor().onMessage({ type: 'menus' }))
    await until(() => expect(editor().props.templates).toEqual([{ id: 'T1', title: 'Meeting', icon: null }]))
    expect(h.calls.filter((c) => c.name === 'aiSkills')).toHaveLength(1)
    expect(h.teams.at(-1)).toBeUndefined()
    unmount()
  })

  it('loads templates for "New from template" opened before any editor menu, saying it is loading until they arrive', async () => {
    let answer: (value: unknown) => void = () => {}
    h.handlers.templates = () => new Promise((done) => (answer = done))
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    expect(h.calls.map((c) => c.name)).not.toContain('templates')
    await press(el, '[data-menu="fromTemplate"]')
    await until(() => expect(h.calls.map((c) => c.name)).toContain('templates'))
    const dialog = () => el.querySelector('[data-el="dialog"]') as HTMLElement
    expect(dialog().textContent).toContain('Loading…')
    expect(dialog().textContent).not.toContain('No templates yet')
    await act(async () => answer({ templates: [{ id: 'T1', title: 'Weekly', icon: null, space: null }] }))
    await until(() => expect(dialog().querySelector('[data-item="Weekly"]')).not.toBeNull())
    expect(dialog().textContent).not.toContain('Loading…')
    unmount()
  })

  it('reads database previews once the editor shows a database block however it arrived', async () => {
    h.handlers.databasePreviews = async () => ({ databases: [] })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    expect(h.calls.map((c) => c.name)).not.toContain('databasePreviews')
    act(() => editor().onMessage({ type: 'databases' }))
    await until(() => expect(h.calls.filter((c) => c.name === 'databasePreviews').map((c) => c.input)).toEqual([{ page: 'A' }]))
    unmount()
  })

  it('reads database previews and reminders only for a page that holds them, or once the editor adds one', async () => {
    server.pages.B!.body = 'Plan [Tasks](/pages/D1 "database") due @2026-12-03'
    const made: string[] = []
    h.handlers.databasePreviews = async ({ page }) => ({ databases: (page === 'B' ? ['D1'] : made).map((id) => ({ id, title: 'Tasks', icon: null, columns: [], rows: [], total: 0 })) })
    h.handlers.reminders = async () => ({ reminders: [] })
    h.handlers.setReminder = async () => ({})
    h.handlers.createDatabase = async () => {
      made.push('D9')
      return { id: 'D9', view: 'v9' }
    }
    const { el, go, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    const asked = (name: string) => h.calls.filter((c) => c.name === name).map((c) => c.input.page)
    expect(asked('databasePreviews')).toEqual([])
    expect(asked('reminders')).toEqual([])

    await go('B')
    await showing(el, 'b1')
    expect(asked('databasePreviews')).toContain('B')
    expect(asked('reminders')).toContain('B')

    await go('A')
    await showing(el, 'a1')
    expect(asked('databasePreviews')).not.toContain('A')
    act(() => editor().onMessage({ type: 'setReminder', mention: 'm1', date: '2026-12-03', time: '', remind: 'day', zone: 'UTC' }))
    await until(() => expect(asked('reminders')).toContain('A'))
    act(() => editor().onMessage({ type: 'createDatabase', block: 'blk', view: { type: 'table' } }))
    await until(() => expect(editor().props.made).toMatchObject({ block: 'blk', page: 'D9' }))
    expect(editor().props.databases.map((d: { id: string }) => d.id)).toEqual(['D9'])
    unmount()
  })

  it('asks for the synced blocks the editor needs together, in one read', async () => {
    h.handlers.pageSide = async () => ({ synced: [], copies: [], suggestions: [], visitors: [] })
    const { el, unmount } = await mount('A')
    await showing(el, 'a1')
    const editor = () => h.canvas.filter((c) => c.document).at(-1)
    const before = h.calls.filter((c) => c.name === 'pageSide').length
    act(() => editor().onMessage({ type: 'syncedNeeded', refs: [{ page: 'S', block: 'x' }, { page: 'S', block: 'y' }, { page: 'S', block: 'x' }] }))
    await settle()
    const reads = h.calls.filter((c) => c.name === 'pageSide').slice(before)
    expect(reads).toHaveLength(1)
    expect(reads[0]!.input).toEqual({ page: 'A', extra: [{ page: 'S', block: 'x' }, { page: 'S', block: 'y' }] })
    unmount()
  })
})
