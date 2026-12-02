// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { stringsFor } from '../src/i18n'
import { emailsOf, grantsOf, withLevel, type ShareLists } from '../src/pages/share-levels'

const PEOPLE = [{ id: 'p-ana', name: 'Ana Ruiz' }, { id: 'p-bo', name: 'Bo Lind' }]
const TEAMS = [{ id: 't-drivers', name: 'Drivers' }]

vi.mock('@openbase/app-sdk/react', () => ({
  usePeople: (_app: unknown, q: { query?: string; ids?: string[] }) => {
    const people = q.query ? PEOPLE.filter((p) => p.name.toLowerCase().includes(q.query!.toLowerCase())) : PEOPLE.filter((p) => q.ids?.includes(p.id))
    return { people, name: (id: string) => PEOPLE.find((p) => p.id === id)?.name ?? '' }
  },
  useTeams: (_app: unknown, q: { query?: string; ids?: string[] }) => {
    const teams = q.query ? TEAMS.filter((p) => p.name.toLowerCase().includes(q.query!.toLowerCase())) : TEAMS.filter((p) => q.ids?.includes(p.id))
    return { teams, name: (id: string) => TEAMS.find((p) => p.id === id)?.name ?? '' }
  },
}))

vi.mock('@openbase/app-sdk/ui', async () => {
  const React = await import('react')
  const e = React.createElement
  const box = (tag: string) => ({ children }: { children?: unknown }) => e('div', { 'data-el': tag }, children as never)
  return {
    Stack: box('stack'),
    Section: ({ title, children }: { title: string; children?: unknown }) => e('section', { 'data-section': title }, children as never),
    List: box('list'),
    Text: ({ children }: { children?: unknown }) => e('p', null, children as never),
    Dialog: ({ open, children }: { open: boolean; children?: unknown }) => (open ? e('div', { 'data-el': 'dialog' }, children as never) : null),
    Button: ({ children, onPress }: { children?: unknown; onPress?: () => void }) => e('button', { onClick: onPress }, children as never),
    TextField: ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => e('input', { 'data-field': label, value, onChange: (ev: { target: { value: string } }) => onChange(ev.target.value) }),
    Select: ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => e('input', { 'data-field': label, value, onChange: (ev: { target: { value: string } }) => onChange(ev.target.value) }),
    ListItem: ({ title, subtitle, menu, onPress, onMenuSelect }: { title: string; subtitle?: string; menu?: { id?: string; checked?: boolean }[]; onPress?: () => void; onMenuSelect?: (id: string) => void }) =>
      e(
        'div',
        { 'data-item': title, 'data-subtitle': subtitle ?? '', 'data-checked': (menu ?? []).find((m) => m.checked)?.id ?? '' },
        onPress ? e('button', { 'data-press': title, onClick: onPress }) : null,
        ...(menu ?? []).filter((m) => m.id).map((m) => e('button', { key: m.id, 'data-menu': `${title}:${m.id}`, onClick: () => onMenuSelect?.(m.id!) })),
      ),
  }
})

const t = stringsFor('en')
const mounted: Root[] = []
const EMPTY: ShareLists = { editors: [], editorTeams: [], contributors: [], contributorTeams: [], rowEditors: [], rowEditorTeams: [], adders: [], adderTeams: [], commenters: [], commenterTeams: [], viewers: [], viewerTeams: [] }

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount())
  document.body.replaceChildren()
})

function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function panel(start: ShareLists, database = false) {
  const { SharePeople } = await import('../src/pages/share-people')
  let draft = start
  const invited: { emails: string[]; level: string }[] = []
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  const draw = () => root.render(createElement(SharePeople, { t, draft, database, me: 'p-ana', inviting: false, onChange: (next: ShareLists) => {
    draft = next
    draw()
  }, onInvite: (emails: string[], level: string) => void invited.push({ emails, level }) }))
  await act(async () => draw())
  return { host, now: () => draft, invited }
}

describe('who has access, as levels', () => {
  it('lists each person and group once at their highest level', () => {
    expect(grantsOf({ ...EMPTY, viewers: ['a', 'b'], editors: ['a'], commenterTeams: ['g'] })).toEqual([
      { id: 'a', team: false, level: 'full' },
      { id: 'b', team: false, level: 'view' },
      { id: 'g', team: true, level: 'comment' },
    ])
  })

  it('moves someone to one level, or takes them off', () => {
    const lists = { ...EMPTY, viewers: ['a'], contributors: ['a', 'b'] }
    expect(withLevel(lists, 'a', false, 'comment')).toMatchObject({ viewers: [], contributors: ['b'], commenters: ['a'] })
    expect(withLevel(lists, 'b', false, null)).toMatchObject({ viewers: ['a'], contributors: ['a'] })
  })

  it('reads e-mail addresses only when everything typed is one', () => {
    expect(emailsOf('ana@depot.example, bo@depot.example')).toEqual(['ana@depot.example', 'bo@depot.example'])
    expect(emailsOf('Ana')).toBeNull()
    expect(emailsOf('ana@depot.example Ana')).toBeNull()
  })
})

describe('the Share panel', () => {
  it('adds a person found by name at the level chosen in the invite box', async () => {
    const { host, now } = await panel(EMPTY)
    await act(async () => type(host.querySelector<HTMLInputElement>(`[data-field="${t.inviteLevel}"]`)!, 'comment'))
    await act(async () => type(host.querySelector<HTMLInputElement>(`[data-field="${t.inviteBox}"]`)!, 'bo'))
    await act(async () => host.querySelector<HTMLButtonElement>('[data-press="Bo Lind"]')!.click())
    expect(now()).toMatchObject({ commenters: ['p-bo'] })
    expect(host.querySelector('[data-item="Bo Lind"]')?.getAttribute('data-subtitle')).toBe(t.everyone_comment)
  })

  it('adds a group, and changes a level or removes someone from their menu', async () => {
    const { host, now } = await panel({ ...EMPTY, editors: ['p-ana'], viewers: ['p-bo'] })
    await act(async () => type(host.querySelector<HTMLInputElement>(`[data-field="${t.inviteBox}"]`)!, 'driv'))
    await act(async () => host.querySelector<HTMLButtonElement>('[data-press="Drivers"]')!.click())
    expect(now().contributorTeams).toEqual(['t-drivers'])
    expect(host.querySelector(`[data-item="${'Ana Ruiz (you)'}"]`)?.getAttribute('data-checked')).toBe('full')
    await act(async () => host.querySelector<HTMLButtonElement>('[data-menu="Bo Lind:edit"]')!.click())
    expect(now()).toMatchObject({ viewers: [], contributors: ['p-bo'] })
    await act(async () => host.querySelector<HTMLButtonElement>('[data-menu="Drivers:remove"]')!.click())
    expect(now().contributorTeams).toEqual([])
  })

  it('offers Can edit content only on a database', async () => {
    const page = await panel({ ...EMPTY, viewers: ['p-bo'] })
    expect(page.host.querySelector('[data-menu="Bo Lind:content"]')).toBeNull()
    const db = await panel({ ...EMPTY, viewers: ['p-bo'] }, true)
    expect(db.host.querySelector('[data-menu="Bo Lind:content"]')).not.toBeNull()
  })

  it('invites typed e-mail addresses at the chosen level', async () => {
    const { host, invited } = await panel(EMPTY)
    await act(async () => type(host.querySelector<HTMLInputElement>(`[data-field="${t.inviteBox}"]`)!, 'ana@depot.example, kim@out.example'))
    const send = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Invite ana@depot.example, kim@out.example')!
    await act(async () => send.click())
    expect(invited).toEqual([{ emails: ['ana@depot.example', 'kim@out.example'], level: 'edit' }])
  })

  it('explains sharing in the app', async () => {
    const { SharingHelp } = await import('../src/pages/share-people')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    mounted.push(root)
    await act(async () => root.render(createElement(SharingHelp, { t, open: true, onClose: () => {}, database: false })))
    expect(host.textContent).toContain(t.sharingHelpEveryone)
    expect([...host.querySelectorAll('[data-item]')].map((i) => i.getAttribute('data-item'))).toEqual([t.everyone_full, t.everyone_edit, t.everyone_comment, t.everyone_view])
  })
})
