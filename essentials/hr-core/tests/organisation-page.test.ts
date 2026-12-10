import { createElement, isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The sidebar, the Organisation page and Settings after Till's review of
 * 2026-12-09: what the shell would draw is recorded from the props the pages
 * pass, since the shell's components draw in the browser only.
 */
const shell = vi.hoisted(() => ({
  locale: 'de-DE',
  drawn: [] as { name: string; props: Record<string, unknown> }[],
  pages: {} as Record<string, { title: string; icon?: string; nav?: boolean; component: (p: { params: Record<string, string> }) => unknown }>,
  navigation: null as null | (() => { items?: { title: string; path: string; icon: string }[]; extensions?: unknown }),
  readers: null as unknown,
  setupDone: false,
  hr: true,
}))

vi.mock('@openbase/app-sdk/ui', async (original) => {
  const real = await original<Record<string, unknown>>()
  const drawn = (name: string) =>
    function Drawn(props: Record<string, unknown> & { children?: ReactNode }) {
      shell.drawn.push({ name, props })
      return createElement('x-' + name.toLowerCase(), null, props.children)
    }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(real)) out[k] = /^[A-Z]/.test(k) && (typeof v === 'function' || typeof v === 'object') ? drawn(k) : v
  out.useShellContext = () => ({ locale: shell.locale })
  out.useNavigate = () => () => undefined
  out.mountApp = (ui: { pages: typeof shell.pages; navigation: typeof shell.navigation }) => {
    shell.pages = ui.pages
    shell.navigation = ui.navigation
  }
  return out
})

vi.mock('@openbase/app-sdk/react', async (original) => {
  const real = await original<Record<string, unknown>>()
  const idle = { data: null, items: [], fields: [], loading: false, error: null, run: async () => ({}), access: { isAdmin: true, roles: ['hr'] } }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(real)) out[k] = k.startsWith('use') ? () => idle : v
  // HR of the whole company, or someone without an HR role and without an HR team.
  out.useMe = () => ({ ...idle, access: shell.hr ? { isAdmin: true, roles: ['hr'] } : { isAdmin: false, roles: [] } })
  out.useReadAction = (_app: unknown, name: string) => (name === 'readerApps' ? { ...idle, data: shell.readers } : idle)
  out.useCollection = (_app: unknown, name: string) =>
    name === 'readerGrants' && shell.readers ? { ...idle, items: [{ id: 'grant', version: 3 }] } : name === 'setup' && shell.setupDone ? { ...idle, items: [{ id: 'setup', doneAt: '2026-12-09T10:00:00Z' }] } : idle
  return out
})

await import('../src/main')
const { OrganisationPage, MovedToOrganisation, tabOf } = await import('../src/pages/organisation')
const { SettingsPage } = await import('../src/pages/settings')
const { AppAccess, MAX_APPS, wantsOf } = await import('../src/components/reader-apps')
const { Help } = await import('../src/help')

const of = (name: string) => shell.drawn.filter((d) => d.name === name).map((d) => d.props)
/** Whether an element tree passed as a prop (e.g. a section's actions) holds an element of this component. */
const holds = (node: unknown, type: unknown): boolean =>
  Array.isArray(node) ? node.some((n) => holds(n, type)) : isValidElement(node) ? node.type === type || holds((node.props as { children?: unknown }).children, type) : false

beforeEach(() => {
  shell.drawn = []
  shell.locale = 'de-DE'
  shell.readers = null
  shell.setupDone = false
  shell.hr = true
})

describe('the sidebar', () => {
  it('lists People, Org chart and Organisation for everyone, each with an icon; teams and locations are tabs now', () => {
    const nav = Object.entries(shell.pages).filter(([path, p]) => p.nav !== false && !path.includes(':'))
    expect(nav.map(([path]) => path)).toEqual(['/', '/org', '/organisation'])
    for (const [, p] of nav) expect(p.icon).toBeTruthy()
    expect(shell.pages['/teams']!.nav).toBe(false)
    expect(shell.pages['/locations']!.nav).toBe(false)
  })

  it('adds Documents and Settings only for HR, with icons, and keeps the other HR apps’ navigation', () => {
    shell.locale = 'en'
    const hr = shell.navigation!()
    expect(hr.items?.map((i) => [i.title, i.path, Boolean(i.icon)])).toEqual([
      ['Documents', '/documents', true],
      ['Settings', '/settings', true],
    ])
    expect(hr.extensions).toBe(true)
    shell.hr = false
    const employee = shell.navigation!()
    expect(employee.items).toEqual([])
    expect(employee.extensions).toBe(true)
  })

  it('opens the tab in place of the old Teams and Locations pages, so old links keep working', () => {
    for (const tab of ['teams', 'locations'] as const) {
      const element = shell.pages[`/${tab}`]!.component({ params: {} })
      expect(isValidElement(element) && element.type === MovedToOrganisation && (element.props as { tab: string }).tab).toBe(tab)
    }
  })
})

describe('the Organisation page', () => {
  it('shows legal entities, locations and teams as views in that order, in the person’s language', () => {
    renderToString(createElement(OrganisationPage, { params: {} }))
    const [page] = of('Page')
    expect((page!.views as { value: string; label: string }[]).map((v) => [v.value, v.label])).toEqual([
      ['legal-entities', 'Gesellschaften'],
      ['locations', 'Standorte'],
      ['teams', 'Teams'],
    ])
    expect(page!.view).toBe('legal-entities')
    expect(page!.title).toBe('Organisation')
  })

  it('starts every tab with one plain sentence on what it is for', () => {
    for (const tab of ['legal-entities', 'locations', 'teams']) {
      shell.drawn = []
      renderToString(createElement(OrganisationPage, { params: { tab } }))
      expect(of('Page')[0]!.view).toBe(tab)
      const intro = of('Text')[0]
      expect(intro?.tone).toBe('muted')
    }
    expect(tabOf('nonsense')).toBe('legal-entities')
  })
})

describe('Settings', () => {
  it('groups HR Core’s own settings, ends with app access, and explains every section and when to use it', () => {
    shell.locale = 'pl'
    renderToString(createElement(SettingsPage, { params: {} }))
    const sections = of('Section')
    expect(sections.map((s) => s.title)).not.toContain('Podmioty prawne')
    expect(of('Heading').filter((h) => h.level === 2)).toHaveLength(4)
    expect(sections.at(-1)?.title).toBe('Dostęp aplikacji')
    for (const s of sections) expect(String(s.description ?? '').trim(), String(s.title)).not.toBe('')
    // Every section of Settings carries its help: what it is, when you need it and when not.
    for (const s of sections) expect(holds(s.actions, Help), String(s.title)).toBe(true)
  })

  it('shows HR the setup checklist in order until HR marks the setup done', () => {
    shell.locale = 'en'
    renderToString(createElement(SettingsPage, { params: {} }))
    expect(of('Heading').some((h) => h.level === 3)).toBe(true)
    const steps = shell.drawn.filter((d) => d.name === 'Text' && d.props.weight === 'medium').map((d) => String((d.props as { children?: unknown }).children)).filter((x) => /^\d+\. /.test(x))
    expect(steps).toEqual(['1. Legal entities', '2. Locations', '3. Teams', '4. Job titles', '5. Job families and levels', '6. Working-time templates', '7. Company days', '8. HR teams', '9. Own fields', '10. Add or import people', '11. App access'])
    expect(of('Badge').map((b) => String((b as { children?: unknown }).children))).toEqual(Array(11).fill('To do'))
    // Every step HR Core holds opens its place; own fields are the shell's, which an app cannot open.
    expect(of('Button').filter((b) => String((b as { children?: unknown }).children) === 'Open')).toHaveLength(10)
    shell.drawn = []
    shell.setupDone = true
    renderToString(createElement(SettingsPage, { params: {} }))
    expect(shell.drawn.filter((d) => d.name === 'Text' && /^\d+\. /.test(String((d.props as { children?: unknown }).children)))).toHaveLength(0)
    expect(of('Page')[0]!.actions).toBeTruthy()
  })
})

describe('Settings, one part and other readers', () => {
  it('opens one part of the settings on its own page, with the way back to all settings', () => {
    shell.locale = 'en'
    renderToString(createElement(SettingsPage, { params: { part: 'templates' } }))
    expect(of('Section').map((s) => s.title)).toEqual(['Working-time templates'])
    expect(of('Heading')).toHaveLength(0)
    const back = of('Page')[0]!.actions
    expect(isValidElement(back) && (back.props as { children?: unknown }).children).toBe('All settings')
  })

  it('tells someone without HR that the settings are HR’s, instead of showing them read-only', () => {
    shell.locale = 'de-DE'
    shell.hr = false
    renderToString(createElement(SettingsPage, { params: {} }))
    expect(of('Section')).toHaveLength(0)
    expect(of('EmptyState').map((e) => e.title)).toEqual(['Die Einstellungen sind für HR'])
  })
})

describe('app access', () => {
  const app = (id: string, name: string, asks: string[] = []) => ({ id, name, asks })

  it('is one table with a column per kind of access, the apps that ask for HR data first and every other app collapsed', () => {
    shell.readers = {
      granted: ['approvals'],
      payGranted: [],
      healthGranted: [],
      apps: [app('notes', 'Notes'), app('payroll', 'Payroll data', ['employee@1', 'compensation@1']), app('approvals', 'Approvals'), app('cad', 'CAD'), app('legal', 'Contracts', ['legal-entity@1'])],
    }
    shell.locale = 'en'
    renderToString(createElement(AppAccess))
    const [section] = of('Section')
    expect(section!.title).toBe('App access')
    const tables = of('Table')
    expect(tables).toHaveLength(1)
    const [table] = tables
    expect((table!.columns as { key: string; label: string }[]).filter((c) => c.label).map((c) => c.label)).toEqual(['App', 'People', 'Pay', 'Health facts'])
    expect((table!.rows as { id: string; wants: string; people: boolean }[]).map((r) => [r.id, r.wants, r.people])).toEqual([
      ['approvals', '', true],
      ['legal', 'Asks for HR Core’s data', false],
      ['payroll', 'Asks for people of the company · Asks for pay', false],
    ])
    const others = of('Disclosure').find((d) => d.title === 'All other apps')
    expect(others?.count).toBe(2)
    // Pay and health facts say they are never on by default.
    const hints = of('Text').map((t) => String((t as { children?: unknown }).children ?? ''))
    expect(hints.filter((h) => h.includes('Never on by default'))).toHaveLength(2)
  })

  it('stops at the cap with a clear message and leaves the history of changes', () => {
    const many = Array.from({ length: MAX_APPS + 1 }, (_, i) => app(`a${i}`, `App ${String(i).padStart(2, '0')}`, ['employment@1']))
    shell.readers = { granted: [], payGranted: many.slice(0, MAX_APPS).map((a) => a.id), healthGranted: [], apps: many }
    shell.locale = 'de-DE'
    renderToString(createElement(AppAccess))
    expect(of('Banner').map((b) => String((b as { children?: unknown }).children))).toEqual([`Die Spalte Vergütung ist voll: höchstens ${MAX_APPS} Apps. Schalte eine aus, bevor du eine weitere einschaltest.`])
    const boxes = of('Checkbox')
    const last = `a${MAX_APPS}`
    const pay = boxes.filter((b) => b.checked === false && b.disabled === true)
    expect(pay).toHaveLength(1)
    expect(boxes.filter((b) => b.disabled).length).toBe(1)
    expect(shell.drawn.some((d) => d.name === 'TableCell' && d.props.row === last && d.props.column === 'pay')).toBe(true)
    expect(of('Disclosure').map((d) => d.title)).toContain('Verlauf der Änderungen')
    expect(of('AuditLog').map((a) => [a.collection, a.id, a.version])).toEqual([['readerGrants', 'grant', 3]])
  })

  it('names what an app asks of HR Core in words', () => {
    expect(wantsOf(['approval@1'])).toEqual([])
    expect(wantsOf(['team@1', 'location@1'])).toEqual(['wantsPeople'])
    expect(wantsOf(['pay-component@1'])).toEqual(['wantsPay'])
    expect(wantsOf(['location@1'])).toEqual(['wantsHrData'])
  })
})
