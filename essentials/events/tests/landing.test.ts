// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { linkLabels, withButtonLabels } from '../shared/buttons'
import { pageTexts } from '../shared/languages'
import { starterDoc } from '../shared/starter'
import { Landing, type LandingProps } from '../src/canvas/landing'
import { conditionalQuestions } from './conditional-form'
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
    act(() =>
      root.render(
        createElement(Landing, {
          props,
          emit,
          context: { theme: 'light', locale: props.model.event.language, tokens: {} },
          files: [],
          document: null,
          readFile: vi.fn(),
          saveFile: vi.fn(),
        }),
      ),
    )
  }

  it('requires both names and keeps the verified address fixed for invitation-only forms', () => {
    const page = model()
    page.doc.form = { questions: [], splitName: true }
    const verifiedEmail = 'guest@example.org'
    render({ mode: 'live', model: page, verifiedEmail })
    const form = document.querySelector<HTMLFormElement>('form[data-ev="register"]')!
    const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement
    expect(input('email').readOnly).toBe(true)
    expect(input('email').value).toBe(verifiedEmail)
    expect(input('name')).toBeNull()
    input('firstName').value = 'Jo'
    input('consent').checked = true
    click(form.querySelector('button[type="submit"]')!)
    expect(input('lastName').getAttribute('aria-invalid')).toBe('true')
    expect(emit).not.toHaveBeenCalled()
    input('lastName').value = 'Example'
    click(form.querySelector('button[type="submit"]')!)
    expect(emit.mock.calls[0]![0].input).toMatchObject({ firstName: 'Jo', lastName: 'Example', name: 'Jo Example', email: verifiedEmail })
  })

  it('submits names without email or recovery and shows a private confirmation without a seat count', () => {
    const page = model(starterDoc('en'))
    page.doc.form = { questions: [], splitName: true, noEmail: true, hideAvailability: true }
    page.doc.body.push({ t: 'div', k: [{ t: 'strong', k: ['Already reserved?'] }, { s: 'resend' }] })
    render({ mode: 'live', model: page })
    const form = document.querySelector<HTMLFormElement>('form[data-ev="register"]')!
    expect(document.querySelector('[name=email], [data-ev=resend]')).toBeNull()
    expect(document.body.textContent).not.toMatch(/already reserved|email|seats left/i)
    form.querySelector<HTMLInputElement>('[name=firstName]')!.value = 'Jo'
    form.querySelector<HTMLInputElement>('[name=lastName]')!.value = 'Example'
    form.querySelector<HTMLInputElement>('[name=consent]')!.checked = true
    click(form.querySelector('button[type=submit]')!)
    expect(emit.mock.calls[0]![0].input).not.toHaveProperty('email')
    const outcome = { n: 1, value: { status: 'confirmed' as const, email: '', code: '' } }
    render({ mode: 'live', model: page, outcome, canManage: true })
    expect(document.querySelector('[data-ev=manage]')).not.toBeNull()
    expect(document.body.textContent).toContain('save the link')
  })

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
    expect(click(form.querySelector('button[type="submit"]')!)).toBe(true)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'reserve' }))
    const outcome = { n: 1, value: { status: 'confirmed' as const, email: 'test@example.org', code: 'ABC123' } }
    render({ mode: 'live', model: page, outcome })
    expect(document.activeElement?.classList.contains('ev-result')).toBe(true)
    expect(document.querySelector('.ev-qr')).not.toBeNull()
    render({ mode: 'live', model: { ...page, state: 'full', seatsLeft: 0 }, outcome })
    expect(document.querySelector('.ev-result-code')?.textContent).toBe('ABC123')
  })

  it('explains invalid fields inline and offers the private reservation only for a new booking', () => {
    const page = model()
    render({ mode: 'live', model: page })
    click(document.querySelector('.ev-form button[type=submit]')!)
    expect(emit).not.toHaveBeenCalled()
    expect(document.querySelectorAll('.ev-invalid-text')).toHaveLength(3)
    const name = document.querySelector<HTMLInputElement>('[name=name]')!
    expect(document.activeElement).toBe(name)
    name.value = 'Ada'
    name.dispatchEvent(new Event('input', { bubbles: true }))
    expect(document.querySelectorAll('.ev-invalid-text')).toHaveLength(2)
    const value = { status: 'confirmed' as const, email: 'a@example.org', code: 'ABC123' }
    render({ mode: 'live', model: page, canManage: true, outcome: { n: 1, value } })
    click(document.querySelector('[data-ev=manage]')!)
    expect(emit).toHaveBeenCalledWith({ type: 'manage' })
    render({ mode: 'live', model: page, outcome: { n: 2, value: { ...value, again: true } } })
    expect(document.querySelector('.ev-qr, [data-ev=manage], .ev-result-code')).toBeNull()
    render({ mode: 'live', model: page, canManage: true, outcome: { n: 3, value: { ...value, status: 'waitlisted' } } })
    expect(document.querySelector('.ev-qr')).toBeNull()
    expect(document.querySelector('[data-ev=manage]')).not.toBeNull()
  })

  it('hides irrelevant answers, switches to a decline and never shows an admission code for it', () => {
    const page = model(starterDoc('de'))
    page.event.language = 'de'
    page.doc.form.questions = [
      { id: 'teilnahme', label: 'Teilnahme?', type: 'select', options: ['Ja', 'Nein'] },
      { id: 'plus1', label: 'Plus 1?', type: 'select', options: ['Ja', 'Nein'] },
      { id: 'plus1_name', label: 'Name', type: 'text', required: true },
    ]
    render({ mode: 'live', model: page })
    const form = document.querySelector<HTMLFormElement>('form[data-ev="register"]')!
    const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement
    const set = (name: string, value: string) => {
      input(name).value = value
      input(name).dispatchEvent(new Event('change', { bubbles: true }))
    }
    expect(form.elements.namedItem('seats')).toBeNull()
    expect(input('q_plus1_name').closest('label')!.hidden).toBe(true)
    set('name', 'A')
    set('email', 'a@example.org')
    input('consent').checked = true
    const [attendance, companion] = form.querySelectorAll('.ev-choices')
    click(attendance!.querySelector('button')!)
    click(companion!.querySelector('button')!)
    expect(input('q_plus1').value).toBe('Ja')
    expect(companion!.querySelector('[aria-pressed=true]')?.textContent).toBe('Ja')
    expect(input('q_plus1_name').closest('label')!.hidden).toBe(false)
    click(attendance!.querySelectorAll('button')[1]!)
    expect(companion!.hasAttribute('hidden')).toBe(true)
    expect(input('q_plus1').closest('label')!.hidden).toBe(true)
    expect(form.querySelector('button[type="submit"]')!.textContent).toBe('Absage senden')
    click(form.querySelector('button[type="submit"]')!)
    expect(emit.mock.calls[0]![0].input.answers).toEqual({ teilnahme: 'Nein' })
    render({ mode: 'live', model: page, outcome: { n: 1, value: { status: 'declined', email: 'a@example.org', code: '' } } })
    expect(document.querySelector('.ev-result-title')?.textContent).toBe('Absage gespeichert')
    expect(document.querySelector('.ev-result-code')).toBeNull()
  })

  it.each(['edit', 'live'] as const)('filters, clears and auto-selects choices in %s mode', mode => {
    const page = model(starterDoc('de'))
    page.event.language = 'de'
    page.doc.form.questions = conditionalQuestions()
    render({ mode, model: page })
    const form = document.querySelector<HTMLFormElement>('form[data-ev="register"]')!
    const get = (name: string) => form.querySelector<HTMLInputElement>(`[name="${name}"]`)!
    const choices = (id: string) => [...get('q_' + id).closest('label')!.nextElementSibling!.querySelectorAll('button')]
    const pick = (id: string, index: number) => click(choices(id)[index]!)
    const room = get('q_hotel_zimmer')
    expect(room.disabled).toBe(true)
    pick('plus1', 1)
    pick('hotel', 0)
    expect(room.value).toBe('1 Person')
    expect(choices('hotel_zimmer')[1]!.disabled).toBe(true)
    expect(choices('hotel_zimmer')[1]!.hidden).toBe(true)
    pick('plus1', 0)
    get('q_guest_name').value = 'Test'
    expect(choices('hotel_zimmer').every(b => !b.hidden && !b.disabled)).toBe(true)
    pick('hotel_zimmer', 1)
    expect(room.value).toBe('2 Personen')
    pick('plus1', 1)
    expect(room.value).toBe('1 Person')
    expect(get('q_guest_name').value).toBe('')
    expect(get('q_guest_name').disabled).toBe(true)
    pick('hotel', 1)
    expect(room.value).toBe('')
    expect(room.disabled).toBe(true)
    pick('anreise', 0)
    get('q_origin').value = 'Hamburg'
    pick('transport', 0)
    pick('anreise', 1)
    expect(get('q_origin').value).toBe('')
    expect(get('q_transport').value).toBe('')
    get('name').value = 'Test'
    get('email').value = 'test@example.org'
    get('consent').checked = true
    click(form.querySelector('button[type=submit]')!)
    expect(form.querySelector('.ev-invalid')).toBeNull()
    if (mode === 'live') expect(emit.mock.calls[0]![0].input.answers).toEqual({ plus1: 'Nein', hotel: 'Nein', anreise: 'Nein' })
    else expect(emit).not.toHaveBeenCalled()
  })

  it('clears a native select and its follow-up when a checkbox restricts the selection', () => {
    const page = model()
    page.doc.form.questions = [
      { id: 'extra', type: 'checkbox', label: 'Extra' },
      { id: 'choice', type: 'select', label: 'Choice', options: ['A', 'B', 'C'], required: true,
        optionRules: [{ option: 'C', showIf: [{ question: 'extra', equals: true }] }] },
      { id: 'detail', type: 'text', label: 'Detail', showIf: [{ question: 'choice', equals: 'C' }] },
    ]
    render({ mode: 'edit', model: page })
    const extra = document.querySelector<HTMLInputElement>('[name=q_extra]')!
    const choice = document.querySelector<HTMLSelectElement>('[name=q_choice]')!
    const detail = document.querySelector<HTMLInputElement>('[name=q_detail]')!
    expect(choice.options[3]!.disabled).toBe(true)
    extra.click()
    expect(choice.options[3]!.disabled).toBe(false)
    choice.value = 'C'
    choice.dispatchEvent(new Event('change', { bubbles: true }))
    expect(detail.disabled).toBe(false)
    detail.value = 'Test'
    extra.click()
    expect(choice.options[3]!.hidden).toBe(true)
    expect(choice.value).toBe('')
    expect(detail.disabled).toBe(true)
    expect(detail.value).toBe('')
    extra.click()
    expect(choice.value).toBe('')
    expect(emit).not.toHaveBeenCalled()
  })

  it('restores original option values when switching language with restricted choices', () => {
    const page = model(starterDoc('de'))
    page.event.language = 'de'
    page.doc.form.questions = conditionalQuestions()
    page.translations = pageTexts(page).map(source => ({ source, en: 'EN ' + source }))
    render({ mode: 'live', model: page, accountLocale: 'de' })
    const get = (name: string) => document.querySelector<HTMLSelectElement>(`[name="q_${name}"]`)!
    for (const [name, value] of [['plus1', 'Nein'], ['hotel', 'Ja']] as const) {
      get(name).value = value
      get(name).dispatchEvent(new Event('change', { bubbles: true }))
    }
    const picker = document.querySelector<HTMLSelectElement>('select[aria-label="Sprache"]')!
    act(() => {
      picker.value = 'en'
      picker.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(get('hotel_zimmer').value).toBe('1 Person')
    expect(get('hotel_zimmer').selectedOptions[0]!.textContent).toBe('EN 1 Person')
    expect(get('hotel_zimmer').options[2]!.disabled).toBe(true)
    expect(get('guest_name').disabled).toBe(true)
  })

  it('switches languages without losing entered data or changing the meaning of the RSVP', () => {
    const page = model()
    page.doc.form.questions = [{ id: 'teilnahme', label: 'Attending?', type: 'select', options: ['Yes', 'No'] }]
    page.translations = pageTexts(page).map((source) => ({ source, de: source === 'No' ? 'Nein' : 'DE ' + source }))
    render({ mode: 'live', model: page, accountLocale: 'de-AT' })
    expect(document.querySelector('.ev-page')?.getAttribute('lang')).toBe('de')
    const get = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!
    get('name').value = 'Test'
    get('email').value = 'test@example.org'
    get('consent').checked = true
    get('q_teilnahme').value = 'No'
    const picker = document.querySelector<HTMLSelectElement>('select[aria-label="Sprache"]')!
    expect(get('q_teilnahme').textContent).toContain('Nein')
    act(() => {
      picker.value = 'en'
      picker.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(document.querySelector('.ev-page')?.getAttribute('lang')).toBe('en')
    expect(get('name').value).toBe('Test')
    expect(get('consent').checked).toBe(true)
    const button = document.querySelector('.ev-form button[type="submit"]')!
    expect(button.textContent).toBe('Send decline')
    click(button)
    expect(emit.mock.calls[0]![0].input).toMatchObject({ locale: 'en', answers: { teilnahme: 'No' } })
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
    expect(click(form.querySelector('button[type="submit"]')!)).toBe(true)
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('preserves icons and unrelated links, supports a custom section and keeps the editor pickable', () => {
    const doc = starterDoc('en')
    doc.body = [
      {
        t: 'a',
        a: { href: '#book', 'aria-label': 'Book' },
        k: [
          { t: 'span', k: ['Book'] },
          { t: 'svg', k: [{ t: 'path' }] },
        ],
      },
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
