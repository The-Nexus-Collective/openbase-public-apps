// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Directory, Themes, type DirectoryProps } from '../src/canvas/Directory'
import { stringsFor } from '../src/i18n'
import { calendarLink } from '../src/pages/manage'

describe('the agenda', () => {
  const t = stringsFor('de')
  const canvas = {
    emit: vi.fn(),
    context: { theme: 'light' as const, locale: 'de', tokens: {} },
    files: [],
    document: null,
    readFile: vi.fn(),
    saveFile: vi.fn(),
  }
  const event = {
    id: 'one',
    title: 'Party',
    venue: 'Hamburg',
    tagline: '',
    date: '12. Mai',
    weekday: 'Samstag',
    time: '18:00',
    theme: 'alpine' as const,
    published: true,
    upcoming: true,
    closed: false,
  }
  const props: DirectoryProps = {
    title: t.titles.events,
    locale: 'de',
    labels: t.experience,
    home: t.home,
    visitor: false,
    organizer: true,
    loading: null,
    events: [event, { ...event, id: 'two', title: 'Dinner', venue: 'Berlin', published: false }, { ...event, id: 'three', title: 'Brunch', upcoming: false }],
  }
  let root: ReturnType<typeof createRoot>
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    document.body.innerHTML = '<div id="root"></div>'
    root = createRoot(document.getElementById('root')!)
  })
  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it('finds an upcoming venue, opens the right draft and keeps past events accessible', () => {
    act(() => root.render(createElement(Directory, { ...canvas, props })))
    const rows = () => [...document.querySelectorAll('.listing strong')].map((n) => n.textContent)
    expect(rows()).toEqual(['Party', 'Dinner'])
    const input = document.querySelector('input')!
    const search = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    search('hAMb')
    expect(rows()).toEqual(['Party'])
    search('')
    const filters = document.querySelectorAll<HTMLButtonElement>('.filters button')
    act(() => filters[1]!.click())
    expect(rows()).toEqual(['Dinner'])
    document.querySelector<HTMLButtonElement>('.listing')!.click()
    expect(canvas.emit).toHaveBeenCalledWith({ type: 'open', id: 'two' })
    act(() => filters[2]!.click())
    expect(rows()).toEqual(['Brunch'])
    document.querySelector<HTMLButtonElement>('.create')!.click()
    expect(canvas.emit).toHaveBeenCalledWith({ type: 'create' })
  })

  it('shows no organizer actions on the public agenda', () => {
    act(() => root.render(createElement(Directory, { ...canvas, props: { ...props, visitor: true, organizer: false, events: [event] } })))
    expect(document.querySelector('.create,.filters,.status')).toBeNull()
    expect(document.querySelector('.listing strong')?.textContent).toBe(event.title)
  })

  it('marks the active cover and passes the chosen theme back to the editor', () => {
    act(() => root.render(createElement(Themes, { ...canvas, props: { labels: t.experience, selected: 'midnight' } })))
    expect(document.querySelector('[aria-pressed=true]')?.textContent).toBe(t.experience.midnight)
    document.querySelectorAll('button')[1]!.click()
    expect(canvas.emit).toHaveBeenCalledWith('bloom')
  })
})

it('only includes public facts and UTC instants in the calendar link', () => {
  const event = {
    title: 'Jazz & Co',
    slug: 'jazz',
    startsAt: '2030-05-01T22:30:00+02:00',
    endsAt: null,
    timeZone: 'Europe/Berlin',
    venue: 'Club',
    address: null,
    language: 'de',
    past: false,
    token: 'private',
  }
  const link = new URL(calendarLink(event))
  expect(Object.fromEntries(link.searchParams)).toEqual({ action: 'TEMPLATE', text: event.title, location: 'Club', dates: '20300501T203000Z/20300501T213000Z' })
})
