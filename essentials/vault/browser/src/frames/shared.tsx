import { useCallback, useEffect, useRef, useState, type KeyboardEventHandler, type ReactNode } from 'react'
import { BrandIcon } from '../BrandIcon'
import type { Answer, FrameRequest, FrameResponses } from '../messages'
import { translator, type T } from '../strings'
import { frameIdentity, frameLabel, type FramePage } from './location'
import '../popup/styles.css'
import './frames.css'

const { token, scheme } = frameIdentity(location.hash)
document.documentElement.dataset.vaultScheme = scheme
export { token }

export async function ask<R extends FrameRequest>(message: R): Promise<FrameResponses[R['type']]> {
  const answer = (await chrome.runtime.sendMessage(message)) as Answer<FrameResponses[R['type']]> | undefined
  if (!answer?.ok) throw new Error(answer?.ok === false ? answer.error : 'failed')
  return answer.value
}

export function useView<V extends { language: string }>(load: () => Promise<V>, page: FramePage) {
  const [view, setView] = useState<V | null>(null)
  const [failed, setFailed] = useState(false)
  const reload = useCallback(() => {
    load().then((next) => {
      setFailed(false)
      setView(next)
    }, () => setFailed(true))
  }, [load])
  useEffect(() => {
    reload()
    const changed = (changes: Record<string, chrome.storage.StorageChange>) => {
      if ('unlocked' in changes) reload()
    }
    chrome.storage.session.onChanged.addListener(changed)
    return () => chrome.storage.session.onChanged.removeListener(changed)
  }, [reload])
  const locale = view?.language ?? chrome.i18n.getUILanguage()
  const label = frameLabel(page, locale)
  useEffect(() => {
    document.title = label.title
    document.documentElement.lang = label.language
    void ask({ type: 'frameLanguage', token, language: label.language }).catch(() => undefined)
  }, [label.title, label.language])
  const t: T = translator(locale).t
  return { view, failed, t, reload, language: label.language, title: label.title }
}

type VisibilityInit = IntersectionObserverInit & { trackVisibility: boolean; delay: number }
type VisibilityEntry = IntersectionObserverEntry & { isVisible?: boolean }

type GuardedProps = {
  children: ReactNode
  title: string
  role?: 'dialog' | 'region'
  focusFirstButton?: boolean
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
}

export function Guarded({ children, title, role = 'dialog', focusFirstButton, onKeyDown }: GuardedProps) {
  const ref = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const init: VisibilityInit = { threshold: [1], trackVisibility: true, delay: 100 }
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1) as VisibilityEntry | undefined
      setVisible(!!last && last.isIntersecting && last.isVisible !== false)
    }, init)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const panel = ref.current
    const body = bodyRef.current
    if (!panel || !body) return
    let previous = 0
    const observer = new ResizeObserver(() => {
      // The inner panel is not constrained by the iframe height. Measure it, not
      // the outer viewport, so an already scrollable panel can also shrink.
      const chromeHeight = panel.offsetHeight - panel.clientHeight
      const height = Math.min(10_000, Math.ceil(body.getBoundingClientRect().height + chromeHeight))
      if (height <= 0 || height === previous) return
      previous = height
      void ask({ type: 'frameSize', token, height }).catch(() => undefined)
    })
    observer.observe(body, { box: 'border-box' })
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!visible || !focusFirstButton) return
    const focus = () => {
      const panel = ref.current
      if (panel && document.hasFocus() && !panel.contains(document.activeElement)) {
        panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
      }
    }
    focus()
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [visible, focusFirstButton])
  return (
    <div ref={ref} className="guard" role={role} aria-label={title} inert={!visible || undefined} onKeyDown={onKeyDown}>
      <div ref={bodyRef} className="guard-body">
        <BrandIcon />
        {children}
      </div>
    </div>
  )
}

// Focus an action error only when the user is already working in this
// extension frame. Passive prompts must not pull them away from a website.
export function ActionError({ children }: { children: string }) {
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (document.hasFocus()) ref.current?.focus({ preventScroll: true })
  }, [children])
  return <p className="field-error" role="alert" tabIndex={-1} ref={ref}>{children}</p>
}
