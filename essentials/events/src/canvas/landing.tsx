import { useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import type { FileRef } from '@openbase/app-sdk'
import { errorText, renderPage } from '../../shared/render'
import type { LandingModel, RenderMode, ReserveOutcome } from '../../shared/render'
import { purpose, response } from '../../shared/rsvp'
import { publicStrings } from '../../shared/strings'

export type LandingProps = {
  model: LandingModel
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
  | { type: 'reserve'; input: { ticket: string; name: string; email: string; seats: number; answers: Record<string, string | boolean>; consent: boolean } }
  | { type: 'resend'; email: string }
  | { type: 'pick'; ref: string; text: string }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE = 390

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
          const url = URL.createObjectURL(await readFile(f))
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
  const reply = response(questions, values)
  for (const q of questions) {
    const field = form.elements.namedItem(`q_${q.id}`) as HTMLInputElement | null
    const label = field?.closest('label')
    if (label) label.hidden = !reply.visible(q)
  }
  const seats = form.querySelector('[name="seats"]')?.closest('label')
  if (seats) seats.hidden = reply.declined
  const tickets = form.querySelector<HTMLElement>('.ev-tickets')
  if (tickets) tickets.hidden = reply.declined
  const button = form.querySelector('button')
  if (button && !button.disabled) button.textContent = reply.declined ? publicStrings(model.event.language).decline : button.dataset.label ?? ''
  return reply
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
  const name = value('name')
  const email = value('email')
  if (!name) mark('name')
  if (!EMAIL.test(email)) mark('email')
  const consent = (get('consent') as HTMLInputElement | null)?.checked ?? false
  if (!consent) mark('consent')
  const reply = syncReply(form, model)
  const answers: Record<string, string | boolean> = {}
  for (const q of model.doc.form.questions) {
    if (!reply.visible(q)) continue
    const field = `q_${q.id}`
    if (q.type === 'checkbox') {
      const checked = (get(field) as HTMLInputElement | null)?.checked ?? false
      if (checked) answers[q.id] = true
      else if (q.required || purpose(q) === 'attendance') mark(field)
      continue
    }
    const v = value(field)
    if (v) answers[q.id] = v
    else if (q.required || purpose(q) === 'attendance') mark(field)
  }
  const ticket = value('ticket') || (reply.declined ? model.tickets.find((t) => t.state !== 'ended')?.id ?? '' : '')
  if (!ticket) {
    const first = form.querySelector<HTMLElement>('input[name="ticket"]')
    if (first) invalid.push(first)
  }
  const seats = reply.companion ? 2 : Number(value('seats') || '1')
  if (invalid.length) return { input: null, invalid }
  return { input: { ticket, name, email, seats, answers, consent }, invalid }
}

/** An event's page, drawn from the shared renderer; the form, countdown and pointing work here. */
export function Landing({ props, emit, files, readFile }: CanvasComponentProps<LandingProps, LandingMessage>) {
  const root = useRef<HTMLDivElement>(null)
  const mode = props?.mode ?? 'live'
  const urls = useBlobUrls(files, readFile, mode === 'edit' && files.length > 0)
  const model = props?.model

  const phone = mode === 'edit' && props?.device === 'mobile'
  const answer = props?.outcome?.value
  const confirmation = answer && 'status' in answer ? answer : undefined
  const rendered = useMemo(() => {
    if (!model || !urls) return null
    const page = renderPage(model, { mode, confirmation, fileUrl: (id) => urls[id] ?? `api/_files/${id}` })
    if (!phone) return page
    return {
      html: page.html,
      css: `${atWidth(page.css, PHONE)}\nhtml,body{background:#e7e5e4}.ev-frame{width:${PHONE}px;margin:24px auto;border-radius:36px;overflow:hidden;box-shadow:0 0 0 10px #18181b,0 30px 60px -20px rgba(0,0,0,.45)}.ev-frame .ev-page{min-height:780px}`,
    }
  }, [model, mode, urls, phone, confirmation])

  useEffect(() => {
    const el = root.current
    if (!el || !model) return
    const s = publicStrings(model.event.language)
    const send = (form: HTMLFormElement) => {
      if (form.querySelector('button:disabled')) return
      if (mode === 'edit') {
        setStatus(form, s.previewOnly, 'info')
        return
      }
      if (form.dataset.ev === 'register') {
        for (const x of form.querySelectorAll('.ev-invalid')) {
          x.classList.remove('ev-invalid')
          x.removeAttribute('aria-invalid')
        }
        const { input, invalid } = collect(form, model)
        if (!input) {
          for (const x of invalid) {
            x.classList.add('ev-invalid')
            x.setAttribute('aria-invalid', 'true')
          }
          invalid[0]?.focus()
          setStatus(form, s.errorInvalid, 'error')
          return
        }
        const button = form.querySelector<HTMLButtonElement>('.ev-button')
        if (button) {
          button.disabled = true
          button.textContent = s.submitting
        }
        setStatus(form, '', 'info')
        emit({ type: 'reserve', input })
      } else if (form.dataset.ev === 'resend') {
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
      if (mode === 'live') {
        const button = e.target.closest<HTMLButtonElement>('button[type="submit"]')
        if (button?.form) {
          e.preventDefault()
          send(button.form)
          return
        }
        // The runtime's <base> points at the app root. Following a fragment
        // normally would unload canvas.html and its entry instead of scrolling.
        const href = e.target.closest('a')?.getAttribute('href')
        if (!href?.startsWith('#')) return
        e.preventDefault()
        const section = href === '#' ? el : document.getElementById(href.slice(1))
        const target = href === '#register' ? el.querySelector<HTMLElement>('[data-ev="register"], .ev-registration, .ev-result') ?? section : section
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
    const update = () => { if (form && mode === 'live') syncReply(form, model) }
    update()
    form?.addEventListener('change', update)
    el.addEventListener('keydown', onKeyDown)
    el.addEventListener('submit', onSubmit)
    el.addEventListener('click', onClick, true)
    return () => {
      form?.removeEventListener('change', update)
      el.removeEventListener('keydown', onKeyDown)
      el.removeEventListener('submit', onSubmit)
      el.removeEventListener('click', onClick, true)
    }
  }, [model, mode, emit, rendered])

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
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [rendered])

  if (!rendered) return <div style={{ minHeight: '100vh' }} />
  return (
    <>
      <style>{rendered.css}</style>
      <div ref={root} className={phone ? 'ev-frame' : undefined} dangerouslySetInnerHTML={{ __html: rendered.html }} />
    </>
  )
}
