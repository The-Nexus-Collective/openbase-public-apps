// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { linkLabels, withButtonLabels } from '../shared/buttons'
import { starterDoc } from '../shared/starter'
import { Landing, type LandingProps } from '../src/canvas/landing'
import { model } from './landing-model'

describe('the visitor canvas', () => {
  const emit = vi.fn()
  const scroll = vi.fn()
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    document.head.innerHTML = '<base href="/events/">'
    window.history.replaceState(null, '', '/events/canvas.html#entry=landing')
    document.body.innerHTML = '<div id="root"></div>'
    root = createRoot(document.getElementById('root')!)
    HTMLElement.prototype.scrollIntoView = scroll
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function render(props: LandingProps) {
    act(() => root.render(createElement(Landing, {
      props, emit, context: { theme: 'light', locale: props.model.event.language, tokens: {} },
      files: [], document: null, readFile: vi.fn(), saveFile: vi.fn(),
    })))
  }

  function click(target: Element) {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('keeps both starter links in the canvas, then submits and retains the confirmation after seats refresh', () => {
    const page = model(starterDoc('de'))
    page.event.language = 'de'
    render({ mode: 'live', model: page })
    const form = document.querySelector<HTMLFormElement>('form[data-ev="register"]')!
    const links = document.querySelectorAll<HTMLAnchorElement>('a[href="#register"]')
    expect(links).toHaveLength(2)
    for (const link of links) {
      expect(link.textContent).toBe('Reservieren')
      expect(new URL(link.href).pathname).toBe('/events/')
      expect(click(link)).toBe(true)
      expect(document.activeElement).toBe(form)
    }
    expect(scroll).toHaveBeenCalledTimes(2)
    expect(emit).not.toHaveBeenCalled()
    form.querySelector<HTMLInputElement>('[name="name"]')!.value = 'Test'
    form.querySelector<HTMLInputElement>('[name="email"]')!.value = 'test@example.org'
    form.querySelector<HTMLInputElement>('[name="consent"]')!.checked = true
    expect(click(form.querySelector('button')!)).toBe(true)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'reserve' }))
    const outcome = { n: 1, value: { status: 'confirmed' as const, email: 'test@example.org', code: 'ABC123' } }
    render({ mode: 'live', model: page, outcome })
    expect(document.activeElement?.className).toBe('ev-result')
    render({ mode: 'live', model: { ...page, state: 'full', seatsLeft: 0 }, outcome })
    expect(document.querySelector('.ev-result-code')?.textContent).toBe('ABC123')
  })

  it('handles Enter and resend without relying on native form submission in a sandbox', () => {
    render({ mode: 'live', model: model() })
    const form = document.querySelector<HTMLFormElement>('form[data-ev="resend"]')!
    const email = form.querySelector('input')!
    email.value = 'test@example.org'
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    email.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    expect(emit).toHaveBeenCalledWith({ type: 'resend', email: email.value })
    expect(click(form.querySelector('button')!)).toBe(true)
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('preserves icons and unrelated links, supports a custom section and keeps the editor pickable', () => {
    const doc = starterDoc('en')
    doc.body = [
      { t: 'a', a: { href: '#book', 'aria-label': 'Book' }, k: [{ t: 'span', k: ['Book'] }, { t: 'svg', k: [{ t: 'path' }] }] },
      { t: 'a', a: { href: '#info' }, k: ['More'] },
      { t: 'section', id: 'info' },
      { t: 'section', id: 'book', k: [{ s: 'registration' }] },
    ]
    doc.body = [{ t: 'main', id: 'top', k: [...doc.body, { t: 'a', a: { href: '#top' }, k: ['Top'] }] }]
    const changed = withButtonLabels(doc, 'Join <us>', 'Count me in')
    expect(linkLabels(doc)).toEqual(['Book'])
    const page = model(changed)
    render({ mode: 'live', model: page })
    const link = document.querySelector('a')!
    expect(link.getAttribute('aria-label')).toBe('Join <us>')
    expect(link.querySelector('span')?.textContent).toBe('Join <us>')
    expect(click(link.querySelector('path')!)).toBe(true)
    expect(document.activeElement?.id).toBe('book')
    expect(document.querySelector('a[href="#info"]')?.textContent).toBe('More')
    expect(document.querySelector('a[href="#top"]')?.textContent).toBe('Top')
    expect(document.querySelector('button')?.textContent).toBe('Count me in')
    render({ mode: 'edit', model: page })
    expect(click(document.querySelector('a')!)).toBe(true)
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'pick' }))
  })

  it('reaches the form without a section id and keeps waiting-list and closed states clear', () => {
    const doc = withButtonLabels(starterDoc('en'), 'Join', 'Book now')
    doc.body = [doc.body[0]!, { s: 'registration' }]
    render({ mode: 'live', model: { ...model(doc), state: 'waitlist' } })
    expect(click(document.querySelector('a')!)).toBe(true)
    expect(document.activeElement?.tagName).toBe('FORM')
    expect(document.querySelector('button')?.textContent).toBe('Join the waiting list')
    render({ mode: 'live', model: { ...model(doc), state: 'closed' } })
    expect(click(document.querySelector('a')!)).toBe(true)
    expect(document.activeElement?.textContent).toBe('Reservations are closed.')
  })
})
