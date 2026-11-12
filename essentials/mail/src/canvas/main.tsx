import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { mountCanvas, type CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { cleanHtml, linkify, splitText } from './clean'

type BodyProps = { html: string | null; text: string; labels: { showQuoted: string; imagesBlocked: string } }
type BodyMessage = { type: 'height'; height: number } | { type: 'link'; href: string }

const BASE_CSS = `
:root { color-scheme: light dark; }
html, body { margin: 0; padding: 0; background: transparent; }
body { font: 15px/1.55 var(--ob-font, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif); color: var(--ob-foreground, #1f1f1f); overflow-wrap: anywhere; -webkit-text-size-adjust: 100%; }
a { color: var(--ob-primary, #0b57d0); }
.text { white-space: pre-wrap; margin: 0; font: inherit; }
.mail { overflow-x: auto; }
.mail.html.paper { background: #fff; color: #1f1f1f; border-radius: calc(var(--ob-radius, 8px) * 0.75); padding: 8px; color-scheme: light; }
.mail.html.paper a { color: #0b57d0; }
.mail.html:not(.paper) *:not(a) { color: inherit !important; background-color: transparent !important; font-family: inherit !important; }
.mail.html:not(.paper) blockquote { color: var(--ob-muted-foreground, #5f6368) !important; }
.mail img { max-width: 100%; height: auto; }
.mail img[data-blocked] { display: inline-block; min-width: 16px; min-height: 16px; background: repeating-linear-gradient(45deg, #f1f3f4, #f1f3f4 6px, #e8eaed 6px, #e8eaed 12px); border-radius: 4px; }
.mail table { max-width: 100%; }
.mail blockquote, .quoted blockquote { margin: 0 0 0 .8ex; border-left: 2px solid var(--ob-border, #dadce0); padding-left: 1ex; color: var(--ob-muted-foreground, #5f6368); }
.toggle { display: inline-flex; align-items: center; justify-content: center; margin: 8px 0 0; width: 32px; height: 18px; border: 0; border-radius: 9px; background: var(--ob-muted, #e8eaed); color: var(--ob-muted-foreground, #5f6368); cursor: pointer; font: 700 14px/1 sans-serif; letter-spacing: 1px; }
.toggle:hover, .toggle:focus-visible { background: var(--ob-accent, #dadce0); outline: none; }
.notice { font-size: 12px; color: var(--ob-muted-foreground, #5f6368); margin: 0 0 8px; }
.quoted { margin-top: 8px; color: var(--ob-muted-foreground, #5f6368); }
`

function Body({ props, emit }: CanvasComponentProps<BodyProps, BodyMessage>) {
  const ref = useRef<HTMLDivElement>(null)
  const [showQuoted, setShowQuoted] = useState(false)
  const content = useMemo(() => {
    if (!props) return null
    if (props.html && props.html.trim()) return { kind: 'html' as const, ...cleanHtml(props.html) }
    const { main, quoted } = splitText(props.text ?? '')
    return { kind: 'text' as const, html: linkify(main), quoted: quoted ? linkify(quoted) : '', blocked: 0, designed: false }
  }, [props])

  useEffect(() => setShowQuoted(false), [props])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const report = () => emit({ type: 'height', height: el.getBoundingClientRect().height + 4 })
    report()
    const observer = new ResizeObserver(report)
    observer.observe(el)
    return () => observer.disconnect()
  }, [emit, content, showQuoted])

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
  return (
    <div ref={ref}>
      <style>{BASE_CSS}</style>
      {content.blocked > 0 ? <p className="notice">{props.labels.imagesBlocked}</p> : null}
      {content.kind === 'html' ? (
        <div className={content.designed ? 'mail html paper' : 'mail html'} dangerouslySetInnerHTML={{ __html: content.html }} />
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
              <div className={content.designed ? 'mail html paper quoted' : 'mail html quoted'} dangerouslySetInnerHTML={{ __html: content.quoted }} />
            ) : (
              <pre className="text quoted" dangerouslySetInnerHTML={{ __html: content.quoted }} />
            )
          ) : null}
        </>
      ) : null}
    </div>
  )
}

mountCanvas({ body: Body })
