import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { mountCanvas, type CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { cleanHtml, linkify, splitText } from './clean'

type BodyLabels = {
  showQuoted: string
  imagesBlocked: string
  showImages: string
  lightOriginal: string
  darkAdapted: string
}

type BodyProps = { html: string | null; text: string; labels: BodyLabels }
type BodyMessage = { type: 'height'; height: number } | { type: 'link'; href: string }

const BASE_CSS = `
:root { color-scheme: light dark; }
html, body { margin: 0; padding: 0; background: transparent; }
body { font: 14.5px/1.6 var(--ob-font, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif); color: var(--ob-foreground, #1f1f1f); overflow-wrap: anywhere; -webkit-text-size-adjust: 100%; }
a { color: var(--ob-primary, #0b57d0); text-underline-offset: 2px; }
.text { white-space: pre-wrap; margin: 0; font: inherit; }
.mail { overflow-x: auto; }
.mail.html.paper { background: #ffffff; color: #1f1f1f; border-radius: calc(var(--ob-radius, 10px) * 0.85); padding: 12px 14px; color-scheme: light; border: 1px solid rgba(0, 0, 0, 0.06); }
.mail.html.paper a { color: #0b57d0; }
.mail.html.paper.dark-adapt { filter: invert(0.92) hue-rotate(180deg); border-color: rgba(0, 0, 0, 0.12); }
.mail.html.paper.dark-adapt img,
.mail.html.paper.dark-adapt video,
.mail.html.paper.dark-adapt picture,
.mail.html.paper.dark-adapt [style*="background-image"] { filter: invert(1) hue-rotate(180deg); }
.mail.html:not(.paper) *:not(a) { color: inherit !important; background-color: transparent !important; font-family: inherit !important; }
.mail.html:not(.paper) blockquote { color: var(--ob-muted-foreground, #5f6368) !important; }
.mail img { max-width: 100%; height: auto; }
.mail img[data-blocked] { display: none; }
.mail table { max-width: 100%; }
.mail blockquote, .quoted blockquote { margin: 4px 0 4px .6ex; border-left: 2px solid var(--ob-border, #dadce0); padding-left: 1.2ex; color: var(--ob-muted-foreground, #5f6368); }
.bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin: 0 0 10px; padding: 6px 10px; border-radius: 8px; background: var(--ob-muted, rgba(127, 127, 127, 0.1)); border: 1px solid var(--ob-border, rgba(127, 127, 127, 0.2)); font-size: 12px; color: var(--ob-muted-foreground, #5f6368); }
.bar-actions { display: flex; align-items: center; gap: 6px; margin-left: auto; }
.chip-btn { appearance: none; border: 1px solid var(--ob-border, rgba(127, 127, 127, 0.25)); background: var(--ob-background, #ffffff); color: var(--ob-foreground, #1f1f1f); border-radius: 6px; padding: 3px 9px; font: 500 12px/1.3 inherit; cursor: pointer; transition: background 120ms ease; }
.chip-btn:hover, .chip-btn:focus-visible { background: var(--ob-accent, rgba(127, 127, 127, 0.14)); outline: none; }
.meta-row { display: flex; justify-content: flex-end; margin: 0 0 6px; }
.toggle { display: inline-flex; align-items: center; justify-content: center; margin: 10px 0 0; padding: 0 8px; min-width: 34px; height: 20px; border: 1px solid var(--ob-border, rgba(127, 127, 127, 0.24)); border-radius: 999px; background: var(--ob-muted, rgba(127, 127, 127, 0.1)); color: var(--ob-muted-foreground, #5f6368); cursor: pointer; font: 700 13px/1 sans-serif; letter-spacing: 1.5px; transition: background 120ms ease, color 120ms ease; }
.toggle:hover, .toggle:focus-visible { background: var(--ob-accent, rgba(127, 127, 127, 0.18)); color: var(--ob-foreground, #1f1f1f); outline: none; }
.quoted { margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--ob-border, rgba(127, 127, 127, 0.22)); color: var(--ob-muted-foreground, #5f6368); }
`

function Body({ props, emit, context }: CanvasComponentProps<BodyProps, BodyMessage>) {
  const ref = useRef<HTMLDivElement>(null)
  const [showQuoted, setShowQuoted] = useState(false)
  const [allowImages, setAllowImages] = useState(false)
  const [forceLight, setForceLight] = useState(false)

  useEffect(() => {
    setShowQuoted(false)
    setAllowImages(false)
    setForceLight(false)
  }, [props?.html, props?.text])

  const content = useMemo(() => {
    if (!props) return null
    if (props.html && props.html.trim()) return { kind: 'html' as const, ...cleanHtml(props.html, { allowRemoteImages: allowImages }) }
    const { main, quoted } = splitText(props.text ?? '')
    return { kind: 'text' as const, html: linkify(main), quoted: quoted ? linkify(quoted) : '', blocked: 0, designed: false }
  }, [props, allowImages])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const report = () => emit({ type: 'height', height: el.getBoundingClientRect().height + 6 })
    report()
    const observer = new ResizeObserver(report)
    observer.observe(el)
    const imgs = Array.from(el.querySelectorAll('img'))
    for (const img of imgs) img.addEventListener('load', report)
    return () => {
      observer.disconnect()
      for (const img of imgs) img.removeEventListener('load', report)
    }
  }, [emit, content, showQuoted, forceLight, context.theme])

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a')
      if (!a) return
      e.preventDefault()
      const href = a.getAttribute('href') ?? ''
      if (/^(https?:|mailto:)/i.test(href)) emit({ type: 'link', href })
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [emit])

  if (!content || !props) return <div ref={ref} />
  const isDark = context.theme === 'dark'
  const adaptDark = isDark && content.designed && !forceLight
  const paperClass = content.designed ? (adaptDark ? 'mail html paper dark-adapt' : 'mail html paper') : 'mail html'

  return (
    <div ref={ref}>
      <style>{BASE_CSS}</style>
      {content.blocked > 0 ? (
        <div className="bar">
          <span>{props.labels.imagesBlocked}</span>
          <div className="bar-actions">
            <button type="button" className="chip-btn" onClick={() => setAllowImages(true)}>
              {props.labels.showImages}
            </button>
            {isDark && content.designed ? (
              <button type="button" className="chip-btn" onClick={() => setForceLight((v) => !v)}>
                {forceLight ? props.labels.darkAdapted : props.labels.lightOriginal}
              </button>
            ) : null}
          </div>
        </div>
      ) : isDark && content.designed ? (
        <div className="meta-row">
          <button type="button" className="chip-btn" onClick={() => setForceLight((v) => !v)}>
            {forceLight ? props.labels.darkAdapted : props.labels.lightOriginal}
          </button>
        </div>
      ) : null}
      {content.kind === 'html' ? (
        <div className={paperClass} dangerouslySetInnerHTML={{ __html: content.html }} />
      ) : (
        <pre className="text mail" dangerouslySetInnerHTML={{ __html: content.html }} />
      )}
      {content.quoted ? (
        <>
          <button type="button" className="toggle" title={props.labels.showQuoted} aria-label={props.labels.showQuoted} aria-expanded={showQuoted} onClick={() => setShowQuoted(!showQuoted)}>
            ···
          </button>
          {showQuoted ? (
            content.kind === 'html' ? (
              <div className={`${paperClass} quoted`} dangerouslySetInnerHTML={{ __html: content.quoted }} />
            ) : (
              <pre className="text quoted" dangerouslySetInnerHTML={{ __html: content.quoted }} />
            )
          ) : null}
        </>
      ) : null}
    </div>
  )
}

const SOURCE_CSS = `
html, body { margin: 0; padding: 0; height: 100%; background: transparent; }
.source { box-sizing: border-box; height: 100vh; margin: 0; padding: 10px 12px; overflow: auto; font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ob-foreground, #1f1f1f); user-select: text; }
`

/** A mail's source as plain text: what the sender wrote is never read as markup. */
function Source({ props }: CanvasComponentProps<{ text: string }>) {
  return (
    <>
      <style>{SOURCE_CSS}</style>
      <pre className="source">{props?.text ?? ''}</pre>
    </>
  )
}

mountCanvas({ body: Body, source: Source })
