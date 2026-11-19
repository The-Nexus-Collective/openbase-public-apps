// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'

const h = vi.hoisted(() => ({
  handlers: {} as Record<string, (input: any) => Promise<any>>,
  refreshers: new Set<() => Promise<void>>(),
  canvas: [] as any[],
  notes: [] as string[],
  navigations: [] as string[],
  formFactor: 'desktop',
  writable: true,
  calls: [] as { name: string; input: any }[],
}))

vi.mock('@openbase/app-sdk/react', async () => {
  const React = await import('react')
  const call = async (name: string, input: unknown) => {
    h.calls.push({ name, input })
    return h.handlers[name]!(input)
  }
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
    useClient: () => ({ files: { versions: (q: unknown) => call('versions', q) } }),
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
    Badge: box('badge'),
    Banner: box('banner'),
    Breadcrumbs: () => null,
    Button: ({ children, onPress }: any) => e('button', { onClick: onPress }, children),
    Canvas: (props: any) => {
      h.canvas.push(props)
      React.useEffect(() => {
        props.onOpened?.({ file: props.document.file, app: { slug: 'brain', name: 'Brain' }, writable: h.writable })
      }, [props.document.file.id])
      return e('div', { 'data-canvas': props.document.file.id })
    },
    Dialog: ({ open, children, actions }: any) => (open ? e('div', { 'data-el': 'dialog' }, children, actions) : null),
    Disclosure: box('disclosure'),
    EmptyState: () => null,
    FileLink: () => null,
    Form: box('form'),
    List: box('list'),
    ListItem: ({ title, menu, onMenuSelect }: any) =>
      e('div', { 'data-item': title }, title, ...(menu ?? []).map((m: any) => e('button', { key: m.id, 'data-item-menu': `${title}:${m.id}`, onClick: () => onMenuSelect(m.id) }, m.label))),
    Menu: ({ items, onSelect }: any) => e('div', null, ...items.map((i: any) => e('button', { key: i.id, 'data-menu': i.id, onClick: () => onSelect(i.id) }, i.label))),
    notify: async (text: string) => {
      h.notes.push(text)
    },
    Page: ({ children, actions }: any) => e('div', { 'data-el': 'page' }, actions, children),
    PeopleField: () => null,
    RichText: ({ value }: any) => e('div', { 'data-rich': '1' }, value),
    Section: box('section'),
    Select: () => null,
    Stack: box('stack'),
    TeamField: () => null,
    Text: box('text'),
    TextField: () => null,
    useNavigate: () => (to: string) => {
      h.navigations.push(to)
    },
    useShellContext: () => ({ formFactor: h.formFactor, locale: 'en' }),
  }
})

vi.mock('../openbase.app', () => ({ default: {} }))

const file = (id: string) => ({ id, name: 'Page.json', size: 10, contentType: 'application/json' })
type Stored = { id: string; title: string; status: 'active' | 'archived'; content: ReturnType<typeof file> | null; write: boolean }

const server: { pages: Record<string, Stored>; versions: Record<string, { id: string; current: boolean }[]> } = { pages: {}, versions: {} }

const view = (p: Stored) => ({
  page: { id: p.id, slug: p.id.toLowerCase(), title: p.title, summary: '', body: `body of ${p.id}`, aliases: [], status: p.status, kind: 'page', content: p.content, defaultSpace: false },
  access: { read: true, write: p.write },
  admin: false,
  sharing: { own: false, private: false, viewers: [], viewerTeams: [], editors: [], editorTeams: [], everyone: 'none' },
  path: [],
  children: [],
  backlinks: [],
  links: {},
  provenance: {},
  attachments: [],
  assets: [],
  revisions: [{ id: 'r1', number: 1, kind: 'manual_edit', actorKind: 'user', actor: null, contribution: null, source: null, changeSummary: 'x', title: p.title, at: '2026-11-18T10:00:00Z' }],
})

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms))
const LAG = 10

async function mount(id: string) {
  const { PageView } = await import('../src/pages/page-view')
  const el = document.createElement('div')
  document.body.append(el)
  const root = createRoot(el)
  let go: (to: string) => void = () => {}
  function Host() {
    const [cur, set] = useState(id)
    go = set
    return createElement(PageView, { params: { id: cur } })
  }
  root.render(createElement(Host))
  await tick()
  return { el, go: (to: string) => go(to), unmount: () => root.unmount() }
}

const shown = (el: HTMLElement) => el.querySelector('[data-canvas]')?.getAttribute('data-canvas') ?? null
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].filter((b) => b.textContent === text)
const confirmLast = (el: HTMLElement) => {
  const dialogs = el.querySelectorAll('[data-el="dialog"]')
  const last = dialogs[dialogs.length - 1]!
  const buttons = last.querySelectorAll('button')
  ;(buttons[buttons.length - 1] as HTMLButtonElement).click()
}

describe('the page screen with the editor', () => {
  beforeEach(() => {
    h.canvas.length = 0
    h.notes.length = 0
    h.calls.length = 0
    h.navigations.length = 0
    h.refreshers.clear()
    h.formFactor = 'desktop'
    h.writable = true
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
      tree: async () => ({ nodes: Object.values(server.pages).map((p) => ({ id: p.id, slug: p.id.toLowerCase(), title: p.title, parent: null, kind: 'page', private: false })) }),
      versions: async ({ id }) => server.versions[id]!.map((v) => ({ ...file(v.id), createdAt: '2026-11-18T10:00:00Z', current: v.current })),
      openPage: async () => ({ content: null }),
      consolidatePage: async ({ id }) => {
        await tick(LAG)
        server.pages[id]!.content = file('a2-tidied')
        return { ok: true, changed: true }
      },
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
    document.body.innerHTML = ''
  })

  it('opens the editor on the content an action rewrote: tidy, a revert, deleting and restoring', async () => {
    const { el, unmount } = await mount('A')
    expect(shown(el)).toBe('a1')
    ;(el.querySelector('[data-menu="tidy"]') as HTMLButtonElement).click()
    await tick(200)
    expect(shown(el)).toBe('a2-tidied')

    button(el, 'Details')[0]!.click()
    await tick()
    ;(el.querySelector('[data-item-menu$=":revert"]') as HTMLButtonElement).click()
    await tick()
    confirmLast(el)
    await tick(200)
    expect(shown(el)).toBe('a2-reverted')

    server.pages.A!.content = file('a5-autosaved')
    for (const r of [...h.refreshers]) void r()
    await tick(100)
    expect(shown(el)).toBe('a2-reverted')
    ;(el.querySelector('[data-menu="delete"]') as HTMLButtonElement).click()
    await tick()
    confirmLast(el)
    await tick(200)
    expect(shown(el)).toBeNull()
    button(el, 'Restore')[0]!.click()
    await tick(200)
    expect(shown(el)).toBe('a5-autosaved')
    unmount()
  })

  it('opens the editor on the current content after the page was read on a phone', async () => {
    const { el, unmount } = await mount('A')
    server.pages.A!.content = file('a7-autosaved')
    for (const r of [...h.refreshers]) void r()
    await tick(100)
    expect(shown(el)).toBe('a1')
    h.formFactor = 'phone'
    for (const r of [...h.refreshers]) void r()
    await tick(100)
    expect(shown(el)).toBeNull()
    h.formFactor = 'desktop'
    for (const r of [...h.refreshers]) void r()
    await tick(100)
    expect(shown(el)).toBe('a7-autosaved')
    unmount()
  })

  it('asks for a version only on the page it belongs to, and drops the request on another page', async () => {
    const { el, go, unmount } = await mount('A')
    button(el, 'Details')[0]!.click()
    await tick(100)
    ;(el.querySelector('[data-item-menu$=":restore"]') as HTMLButtonElement).click()
    await tick()
    confirmLast(el)
    await tick(100)
    const onA = h.canvas.at(-1)
    expect(onA.props.restore?.file).toBe('a0')
    expect(onA.files.map((f: { id: string }) => f.id)).toContain('a0')

    go('B')
    await tick(200)
    const onB = h.canvas.at(-1)
    expect(onB.document.record).toBe('B')
    expect(onB.props.restore).toBeNull()
    expect(onB.files.map((f: { id: string }) => f.id)).not.toContain('a0')
    go('A')
    await tick(200)
    expect(h.canvas.at(-1).props.restore).toBeNull()
    unmount()
  })

  it('offers no version to restore while the editor may not save', async () => {
    h.writable = false
    const { el, unmount } = await mount('A')
    button(el, 'Details')[0]!.click()
    await tick(100)
    expect(el.querySelector('[data-item-menu$=":revert"]')).not.toBeNull()
    expect(el.querySelector('[data-item-menu$=":restore"]')).toBeNull()
    unmount()
  })
})
