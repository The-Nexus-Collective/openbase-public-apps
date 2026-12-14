import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { drawPass } from './Pass'
import { covers, iconVars } from './art'
import { themeOf } from '../../shared/starter'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import type { FileRef } from '@openbase/app-sdk'
import { errorText, renderPage } from '../../shared/render'
import type { LandingModel, RenderMode, ReserveOutcome } from '../../shared/render'
import { resolveForm } from '../../shared/conditions'
import { publicStrings, type Locale } from '../../shared/strings'
import { LANGUAGE_NAMES, localizedPage, preferredLanguage } from '../../shared/languages'

export type LandingProps = {
  model: LandingModel
  accountLocale?: string
  verifiedEmail?: string
  canManage?: boolean
  mode: Exclude<RenderMode, 'static'>
  /** Path of the element the organizer points at, in the editor. */
  picked?: string | null
  /** The answer to the last reservation sent, with a counter so the same answer twice is seen. */
  outcome?: { n: number; value: ReserveOutcome } | null
  resend?: { n: number; ok: boolean } | null
  /** In the editor: draw the page as a phone of 390 pixels would. */
  device?: 'desktop' | 'mobile'
}

export type LandingMessage =
  | {
      type: 'reserve'
      input: { locale: string; ticket: string; name: string; firstName?: string; lastName?: string; email?: string; seats: number; answers: Record<string, string | boolean>; consent: boolean }
    }
  | { type: 'resend'; email: string }
  | { type: 'manage' }
  | { type: 'external'; href: string; locale: string }
  | { type: 'pick'; ref: string; text: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE = 390
const artStyles =
  `:root{${iconVars}}` +
  Object.entries(covers)
    .map(([name, url]) => `.ev-cover.${name}{background-image:url("${url}")}`)
    .join('')

/**
 * The page's CSS as a viewport of `width` pixels sees it: width conditions of
 * media queries decided for that width and `vw` turned into pixels, so the
 * editor can show the phone layout inside a wider frame.
 */
export function atWidth(css: string, width: number): string {
  const decide = (cond: string): boolean => {
    let ok = true
    for (const m of cond.matchAll(/\(\s*(min|max)-width\s*:\s*([\d.]+)(px|em|rem)\s*\)/gi)) {
      const px = Number(m[2]) * (m[3]!.toLowerCase() === 'px' ? 1 : 16)
      ok &&= m[1]!.toLowerCase() === 'min' ? width >= px : width <= px
    }
    return ok
  }
  return css
    .replace(/@media([^{]*)\{/gi, (whole, cond: string) => (/(min|max)-width/i.test(cond) ? (decide(cond) ? '@media all{' : '@media not all{') : whole))
    .replace(/(-?\d*\.?\d+)vw\b/g, (_m, n: string) => `${((Number(n) * width) / 100).toFixed(2)}px`)
}

function useBlobUrls(files: FileRef[], readFile: (f: FileRef) => Promise<Blob>, enabled: boolean): Record<string, string> | null {
  const [urls, setUrls] = useState<Record<string, string> | null>(enabled ? null : {})
  const key = files.map((f) => f.id).join(',')
  useEffect(() => {
    if (!enabled) {
      setUrls({})
      return
    }
    let alive = true
    const made: string[] = []
    Promise.all(
      files.map(async (f) => {
        try {
          const blob = await readFile(f)
          if (!alive) return null
          const url = URL.createObjectURL(blob)
          made.push(url)
          return [f.id, url] as const
        } catch {
          return null
        }
      }),
    ).then((pairs) => {
      if (alive) setUrls(Object.fromEntries(pairs.filter((p): p is readonly [string, string] => p !== null)))
    })
    return () => {
      alive = false
      for (const u of made) URL.revokeObjectURL(u)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])
  return urls
}

function setStatus(form: HTMLElement, text: string, tone: 'info' | 'error') {
  const status = form.querySelector<HTMLElement>('.ev-status')
  if (!status) return
  status.textContent = text
  status.dataset.tone = tone
}

function syncReply(form: HTMLFormElement, model: LandingModel) {
  const questions = model.doc.form.questions
  const values: Record<string, string | boolean> = {}
  for (const q of questions) {
    const field = form.elements.namedItem(`q_${q.id}`) as HTMLInputElement | null
    if (field) values[q.id] = q.type === 'checkbox' ? field.checked : field.value
  }
  const state = resolveForm(questions, values)
  const { reply } = state
  for (const q of questions) {
    const field = form.elements.namedItem(`q_${q.id}`) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null
    const label = field?.closest('label')
    if (!field || !label) continue
    const hidden = !state.visible.has(q.id)
    label.hidden = hidden
    field.disabled = hidden
    if (field instanceof HTMLInputElement && field.type === 'checkbox') {
      if (hidden) field.checked = false
    } else if (hidden) field.value = ''
    if (!(field instanceof HTMLSelectElement)) continue
    const allowed = state.options.get(q.id) ?? []
    for (const option of field.options) {
      const unavailable = option.value ? !allowed.includes(option.value) : state.automatic.has(q.id)
      option.hidden = unavailable
      option.disabled = unavailable
    }
    field.value = String(state.answers[q.id] ?? '')
    const group = label.nextElementSibling
    if (group instanceof HTMLElement && group.classList.contains('ev-choices')) {
      group.hidden = hidden
      for (const button of group.querySelectorAll('button')) {
        const index = Number(button.dataset.choice)
        button.disabled = button.hidden = hidden || !!field.options[index]?.disabled
        button.setAttribute('aria-pressed', String(index === field.selectedIndex))
      }
    }
  }
  const seats = form.querySelector('[name="seats"]')?.closest('label')
  if (seats) seats.hidden = reply.declined
  const tickets = form.querySelector<HTMLElement>('.ev-tickets')
  if (tickets) tickets.hidden = reply.declined
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  if (button && !button.disabled) {
    const s = publicStrings(model.event.language)
    const ticket = form.querySelector<HTMLInputElement>('[name=ticket]:checked, input[type=hidden][name=ticket]')
    const wait = model.tickets.some((t) => t.id === ticket?.value && t.state === 'waitlist')
    button.textContent = reply.declined ? s.decline : wait ? s.submitWaitlist : (button.dataset.label ?? '')
  }
  return state
}

function collect(form: HTMLFormElement, model: LandingModel): { input: Extract<LandingMessage, { type: 'reserve' }>['input'] | null; invalid: HTMLElement[] } {
  const invalid: HTMLElement[] = []
  const get = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | RadioNodeList | null
  const value = (name: string): string => {
    const el = get(name)
    if (!el) return ''
    return 'value' in el ? String(el.value ?? '').trim() : ''
  }
  const mark = (name: string) => {
    const el = form.querySelector<HTMLElement>(`[name="${name}"]`)
    if (el) invalid.push(el)
  }
  const split = model.doc.form.splitName
  const firstName = value('firstName')
  const lastName = value('lastName')
  if (split && !firstName) mark('firstName')
  if (split && !lastName) mark('lastName')
  const name = split ? [firstName, lastName].join(' ') : value('name')
  const email = value('email')
  if (!name) mark('name')
  if (!model.doc.form.noEmail && !EMAIL.test(email)) mark('email')
  const consent = (get('consent') as HTMLInputElement | null)?.checked ?? false
  if (!consent) mark('consent')
  const { reply, answers, missing } = syncReply(form, model)
  for (const q of missing) mark(`q_${q.id}`)
  const ticket = value('ticket') || (reply.declined ? (model.tickets.find((t) => t.state !== 'ended')?.id ?? '') : '')
  if (!ticket) {
    const first = form.querySelector<HTMLElement>('input[name="ticket"]')
    if (first) invalid.push(first)
  }
  const seats = reply.companion ? 2 : Number(value('seats') || '1')
  if (invalid.length) return { input: null, invalid }
  return { input: { ticket, name, ...(split ? { firstName, lastName } : {}), ...(!model.doc.form.noEmail && { email }), seats, answers, consent, locale: model.event.language }, invalid }
}

/** An event's page, drawn from the shared renderer; the form, countdown and pointing work here. */
export function Landing({ props, emit, files, readFile }: CanvasComponentProps<LandingProps, LandingMessage>) {
  const root = useRef<HTMLDivElement>(null)
  const mode = props?.mode ?? 'live'
  const urls = useBlobUrls(files, readFile, mode === 'edit' && files.length > 0)
  const original = props?.model
  const [chosen, setChosen] = useState<string>()
  const available = (Object.keys(LANGUAGE_NAMES) as Locale[]).filter(
    (lang) => lang === original?.event.language || (original?.translations?.length && original.translations.every((row) => row[lang])),
  )
  const preferred = props?.accountLocale ? [props.accountLocale] : navigator.languages
  const language = mode === 'edit' ? original?.event.language : preferredLanguage(chosen ? [chosen] : preferred, available, original?.event.language ?? '')
  const model = useMemo(() => (original && language ? localizedPage(original, language) : original), [original, language])

  const draft = useRef<FormData[] | null>(null)
  function changeLanguage(value: string) {
    if (!root.current || root.current.querySelector('.ev-form button[type=submit]:disabled')) return
    draft.current = Array.from(root.current.querySelectorAll('form'), (form) => new FormData(form))
    setChosen(value)
  }

  const phone = mode === 'edit' && props?.device === 'mobile'
  const answer = props?.outcome?.value
  const confirmation = answer && 'status' in answer ? answer : undefined
  const rendered = useMemo(() => {
    if (!model || !urls) return null
    const page = renderPage(model, { mode, confirmation, canManage: props?.canManage, fileUrl: (id) => urls[id] ?? `api/_files/${id}` })
    if (!phone) return page
    return {
      html: page.html,
      css: `${atWidth(page.css, PHONE)}\nhtml,body{background:#e7e5e4}.ev-frame{width:${PHONE}px;margin:24px auto;border-radius:36px;overflow:hidden;box-shadow:0 0 0 10px #18181b,0 30px 60px -20px rgba(0,0,0,.45)}.ev-frame .ev-page{min-height:780px}`,
    }
  }, [model, mode, urls, phone, confirmation, props?.canManage])

  useLayoutEffect(() => {
    const canvas = root.current?.querySelector<HTMLCanvasElement>('.ev-qr')
    if (canvas && confirmation?.code) drawPass(canvas, confirmation.code)
  }, [rendered, confirmation])

  // Some designs clip a long, unbreakable event name at the edge of the hero.
  // Prefer a slightly smaller heading to splitting a word across two lines.
  useLayoutEffect(() => {
    const el = root.current
    if (!el || !rendered || typeof ResizeObserver === 'undefined') return
    const headings = [...el.querySelectorAll('h1')].map((node) => ({ node, size: node.style.fontSize, wrap: node.style.overflowWrap }))
    if (!headings.length) return
    let width = 0
    const fit = () => {
      width = el.clientWidth
      for (const { node, size, wrap } of headings) {
        node.style.fontSize = size
        node.style.overflowWrap = 'normal'
        const font = parseFloat(getComputedStyle(node).fontSize)
        if (font > 24 && node.clientWidth && node.scrollWidth > node.clientWidth) {
          node.style.fontSize = Math.max(24, Math.floor((font * node.clientWidth) / node.scrollWidth)) + 'px'
        }
        node.style.overflowWrap = wrap
      }
    }
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth) fit()
    })
    observer.observe(el)
    fit()
    document.fonts?.addEventListener('loadingdone', fit)
    return () => {
      observer.disconnect()
      document.fonts?.removeEventListener('loadingdone', fit)
    }
  }, [rendered])

  // The markup is replaced on a language change. Keep answers in memory only, using the original option values.
  useLayoutEffect(() => {
    const saved = draft.current
    if (!saved || !root.current) return
    draft.current = null
    root.current.querySelectorAll('form').forEach((form, i) => {
      const data = saved[i]
      if (!data) return
      for (const field of form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[name]')) {
        const value = data.get(field.name)
        if (field.type === 'checkbox' || field.type === 'radio') (field as HTMLInputElement).checked = value === field.value
        else if (typeof value === 'string') field.value = value
      }
    })
  }, [rendered])

  useLayoutEffect(() => {
    const el = root.current
    if (!el || !model) return
    const address = el.querySelector<HTMLInputElement>('.ev-form [name=email]')
    if (address && props?.verifiedEmail) {
      address.value = props.verifiedEmail
      address.readOnly = true
    }
    const s = publicStrings(model.event.language)
    const clear = (field: Element) => {
      field.classList.remove('ev-invalid')
      field.removeAttribute('aria-invalid')
      field.removeAttribute('aria-describedby')
      if (field instanceof HTMLSelectElement && field.hidden) field.closest('label')?.nextElementSibling?.removeAttribute('aria-describedby')
      field.closest('label')?.querySelector('.ev-invalid-text')?.remove()
    }
    const editing = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.matches('.ev-invalid')) return
      clear(e.target)
      const form = e.target.closest('form')
      if (form && !form.querySelector('.ev-invalid')) setStatus(form, '', 'info')
    }
    const cover = el.querySelector<HTMLImageElement>('.ev-cover img')
    const hideBroken = () => {
      if (cover) cover.style.display = 'none'
    }
    cover?.addEventListener('error', hideBroken)
    if (cover?.complete && !cover.naturalWidth) hideBroken()
    const send = (form: HTMLFormElement) => {
      if (form.querySelector('button[type=submit]:disabled')) return
      if (form.dataset.ev === 'register') {
        for (const x of form.querySelectorAll('.ev-invalid')) {
          clear(x)
        }
        const { input, invalid } = collect(form, model)
        if (!input) {
          const fields = [...form.querySelectorAll<HTMLElement>('[name]')].filter((field) => invalid.includes(field))
          for (const field of fields) {
            field.classList.add('ev-invalid')
            field.setAttribute('aria-invalid', 'true')
            const name = field.getAttribute('name')
            const message = document.createElement('span')
            message.className = 'ev-invalid-text'
            message.id = 'ev-error-' + name
            message.textContent =
              name === 'name'
                ? s.missingName
                : name === 'email'
                  ? s.invalidEmail
                  : name === 'consent'
                    ? s.missingConsent
                    : field instanceof HTMLSelectElement
                      ? s.chooseAnswer
                      : s.missingValue
            field.setAttribute('aria-describedby', message.id)
            if (field.hidden) field.closest('label')?.nextElementSibling?.setAttribute('aria-describedby', message.id)
            field.closest('label')?.append(message)
          }
          const first = fields[0]
          if (first?.hidden) first.closest('label')?.nextElementSibling?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
          else first?.focus()
          setStatus(form, s.errorInvalid, 'error')
          return
        }
        if (mode === 'edit') {
          setStatus(form, s.previewOnly, 'info')
          return
        }
        const button = form.querySelector<HTMLButtonElement>('.ev-button')
        if (button) {
          button.disabled = true
          button.textContent = s.submitting
        }
        setStatus(form, '', 'info')
        emit({ type: 'reserve', input })
      } else if (mode === 'live' && form.dataset.ev === 'resend') {
        const email = (form.elements.namedItem('email') as HTMLInputElement | null)?.value.trim() ?? ''
        if (!EMAIL.test(email)) {
          setStatus(form, s.errorInvalid, 'error')
          return
        }
        emit({ type: 'resend', email })
        setStatus(form, s.submitting, 'info')
      }
    }
    // Sandboxed canvases can lose native submissions before the submit event.
    // Send through the app for both button activation and implicit Enter.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.isComposing || !(e.target instanceof HTMLInputElement)) return
      const form = e.target.form
      if (!form || !['text', 'email'].includes(e.target.type)) return
      e.preventDefault()
      send(form)
    }
    const onSubmit = (e: Event) => {
      if (!(e.target instanceof HTMLFormElement)) return
      e.preventDefault()
      send(e.target)
    }
    const onClick = (e: MouseEvent) => {
      if (!(e.target instanceof Element)) return
      if (mode === 'live' || e.target.closest('form[data-ev="register"] :is(button,input,textarea,select,label,a)')) {
        const option = e.target.closest<HTMLButtonElement>('button[data-choice]')
        if (option) {
          if (option.disabled) return
          const select = option.parentElement?.previousElementSibling?.querySelector('select')
          if (select) {
            select.selectedIndex = select.selectedIndex === Number(option.dataset.choice) && !select.required ? 0 : Number(option.dataset.choice)
            select.dispatchEvent(new Event('change', { bubbles: true }))
          }
          return
        }
        if (e.target.closest('[data-ev="manage"]')) {
          emit({ type: 'manage' })
          return
        }
        const button = e.target.closest<HTMLButtonElement>('button[type="submit"]')
        if (button?.form) {
          e.preventDefault()
          send(button.form)
          return
        }
        if (mode === 'edit') {
          if (e.target.closest('a')) e.preventDefault()
          return
        }
        // The runtime's <base> points at the app root. Following a fragment
        // normally would unload canvas.html and its entry instead of scrolling.
        const href = e.target.closest('a')?.getAttribute('href')
        if (!href) return
        e.preventDefault()
        if (!href.startsWith('#')) {
          emit({ type: 'external', href, locale: model.event.language })
          return
        }
        const section = href === '#' ? el : document.getElementById(href.slice(1))
        const target = href === '#register' ? (el.querySelector<HTMLElement>('[data-ev="register"], .ev-registration, .ev-result') ?? section) : section
        if (!target || !el.contains(target)) return
        if (!target.hasAttribute('tabindex')) target.tabIndex = -1
        target.focus({ preventScroll: true })
        target.scrollIntoView({ block: 'start' })
        return
      }
      const target = e.target.closest<HTMLElement>('[data-ref]')
      if (!target) return
      e.preventDefault()
      e.stopPropagation()
      emit({ type: 'pick', ref: target.dataset.ref!, text: (target.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) })
    }
    const form = el.querySelector<HTMLFormElement>('form[data-ev="register"]')
    const update = () => {
      if (!form) return
      syncReply(form, model)
      const errors = form.querySelectorAll('.ev-invalid')
      for (const field of errors) {
        if (field.closest('label[hidden]') || (field instanceof HTMLSelectElement && field.value)) clear(field)
      }
      if (errors.length && !form.querySelector('.ev-invalid')) setStatus(form, '', 'info')
    }
    update()
    form?.addEventListener('change', update)
    form?.addEventListener('input', editing)
    form?.addEventListener('change', editing)
    el.addEventListener('keydown', onKeyDown)
    el.addEventListener('submit', onSubmit)
    el.addEventListener('click', onClick, true)
    return () => {
      cover?.removeEventListener('error', hideBroken)
      form?.removeEventListener('change', update)
      form?.removeEventListener('input', editing)
      form?.removeEventListener('change', editing)
      el.removeEventListener('keydown', onKeyDown)
      el.removeEventListener('submit', onSubmit)
      el.removeEventListener('click', onClick, true)
    }
  }, [model, mode, emit, rendered, props?.verifiedEmail])

  useEffect(() => {
    const el = root.current
    if (!el) return
    for (const x of el.querySelectorAll('[data-picked]')) x.removeAttribute('data-picked')
    if (props?.picked) el.querySelector(`[data-ref="${CSS.escape(props.picked)}"]`)?.setAttribute('data-picked', '')
  }, [props?.picked, rendered])

  useEffect(() => {
    const el = root.current
    const outcome = props?.outcome
    if (!el || !model || !outcome) return
    if ('status' in outcome.value) {
      const result = el.querySelector<HTMLElement>('.ev-result')
      result?.focus({ preventScroll: true })
      result?.scrollIntoView({ block: 'center' })
      return
    }
    const form = el.querySelector<HTMLFormElement>('form[data-ev="register"]')
    if (!form) return
    const button = form.querySelector<HTMLButtonElement>('.ev-button')
    if (button) {
      button.disabled = false
      syncReply(form, model)
    }
    for (const name of outcome.value.fields ?? []) form.querySelector(`[name="${CSS.escape(name)}"]`)?.classList.add('ev-invalid')
    setStatus(form, errorText(model, outcome.value.error), 'error')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props?.outcome?.n])

  useEffect(() => {
    const el = root.current
    const resend = props?.resend
    if (!el || !model || !resend) return
    const s = publicStrings(model.event.language)
    const form = el.querySelector<HTMLFormElement>('form[data-ev="resend"]')
    if (form) setStatus(form, resend.ok ? s.resendDone : s.errorGeneric, resend.ok ? 'info' : 'error')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props?.resend?.n])

  useEffect(() => {
    const el = root.current
    if (!el) return
    const tick = () => {
      for (const cd of el.querySelectorAll<HTMLElement>('[data-ev="countdown"]')) {
        let left = Math.max(0, Math.floor((new Date(cd.dataset.at ?? '').getTime() - Date.now()) / 1000))
        if (!Number.isFinite(left)) continue
        const d = Math.floor(left / 86_400)
        left -= d * 86_400
        const h = Math.floor(left / 3_600)
        left -= h * 3_600
        const m = Math.floor(left / 60)
        const values: Record<string, number> = { d, h, m, s: left - m * 60 }
        for (const num of cd.querySelectorAll<HTMLElement>('.ev-cd-num')) {
          const v = values[num.dataset.unit ?? '']
          if (v !== undefined) num.textContent = String(v).padStart(2, '0')
        }
      }
    }
    if (!el.querySelector('[data-ev=countdown]')) return
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [rendered])

  if (!rendered) return <div style={{ minHeight: '100vh' }} />
  const branded = themeOf(model?.doc)
  return (
    <>
      <style>{artStyles + rendered.css}</style>
      {mode === 'live' && (branded || available.length > 1) ? (
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            background: 'var(--ev-bg)',
            color: 'var(--ev-text)',
            alignItems: 'center',
            padding: '10px clamp(20px, 5vw, 72px)',
          }}
        >
          {branded && (
            <strong
              style={{ display: 'flex', alignItems: 'center', gap: 7, marginRight: 'auto', font: '800 17px var(--ev-font-body)', letterSpacing: '-.04em' }}
            >
              <span style={{ background: 'currentColor', mask: 'var(--icon-ticket) center/23px no-repeat', width: 24, height: 28 }} />
              OpenEvents
            </strong>
          )}
          {available.length > 1 && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                <circle cx="12" cy="12" r="10" />
                <ellipse cx="12" cy="12" rx="4" ry="10" />
                <path d="M2 12h20" />
              </svg>
              <select
                aria-label={publicStrings(language).language}
                style={{ background: 'var(--ev-bg)', color: 'inherit', border: 0, minHeight: 40, font: '500 14px var(--ev-font-body)', cursor: 'pointer' }}
                value={language}
                onChange={(e) => changeLanguage(e.target.value)}
              >
                {available.map((lang) => (
                  <option key={lang} value={lang} lang={lang}>
                    {LANGUAGE_NAMES[lang]}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      ) : null}
      <div ref={root} className={phone ? 'ev-frame' : undefined} dangerouslySetInnerHTML={{ __html: rendered.html }} />
    </>
  )
}
