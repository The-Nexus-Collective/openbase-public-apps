import { useEffect, useMemo, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { DRAWN, type FieldValue, type SigningField } from '../../shared/types'
import { publicStrings, fill as fillText } from '../../shared/strings'
import { stringsFor } from '../strings'
import { decodeBase64, Notice, PdfPages, usePdf } from './pdfview'
import { SignaturePad, SignaturePreview } from './pad'
import type { FillMessage, FillProps } from './types'

function filled(f: SigningField, v: FieldValue | undefined): boolean {
  if (!v) return false
  if (DRAWN.includes(f.type)) return !!v.drawing || !!v.text?.trim()
  if (f.type === 'checkbox') return !!v.checked
  return !!v.text?.trim()
}

function today(locale: string): string {
  try {
    return new Date().toLocaleDateString(locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

const input: React.CSSProperties = { width: '100%', height: '100%', boxSizing: 'border-box', border: 'none', background: 'transparent', padding: '0 4px', color: '#111', outline: 'none' }

/** The PDF with the signer's fields to fill in; the page around it holds consent and the button to sign. */
export function Fill({ props, emit, readFile }: CanvasComponentProps<FillProps, FillMessage>) {
  const locale = props?.locale ?? 'en'
  const s = publicStrings(locale)
  const types = stringsFor(locale).fieldTypes
  const { pdf, error } = usePdf(props?.source, readFile)
  const mine = useMemo(() => (props?.mode === 'sign' ? (props.fields ?? []).filter((f) => f.mine && f.type !== 'label') : []), [props?.fields, props?.mode])
  const [values, setValues] = useState<Record<string, FieldValue>>({})
  const [pad, setPad] = useState<SigningField | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  const fieldKey = mine.map((f) => f.id).join(',')
  useEffect(() => {
    if (!props) return
    const start: Record<string, FieldValue> = {}
    for (const f of mine) {
      if (f.type === 'name' && props.prefill.name) start[f.id] = { text: props.prefill.name }
      else if (f.type === 'email' && props.prefill.email) start[f.id] = { text: props.prefill.email }
      else if (f.type === 'date') start[f.id] = { text: today(locale) }
    }
    setValues(start)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldKey])

  const missing = mine.filter((f) => f.required && !filled(f, values[f.id])).length
  useEffect(() => {
    const out: Record<string, FieldValue> = {}
    for (const f of mine) if (filled(f, values[f.id])) out[f.id] = values[f.id]!
    emit({ type: 'values', values: out, missing })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, missing])

  const set = (id: string, v: FieldValue) => setValues((all) => ({ ...all, [id]: v }))

  const next = () => {
    const f = mine.find((x) => x.required && !filled(x, values[x.id])) ?? mine.find((x) => !filled(x, values[x.id]))
    if (!f) return
    const el = scroller.current?.querySelector<HTMLElement>(`[data-field="${f.id}"]`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el?.querySelector<HTMLElement>('input,select')?.focus()
    if (DRAWN.includes(f.type)) setPad(f)
  }

  const downloads = useMemo(
    () =>
      (props?.downloads ?? []).map((d) => ({ ...d, url: URL.createObjectURL(new Blob([decodeBase64(d.base64) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })) })),
    [props?.downloads],
  )
  useEffect(() => () => downloads.forEach((d) => URL.revokeObjectURL(d.url)), [downloads])

  if (!props) return <Notice>{s.pad.loading}</Notice>
  if (error) return <Notice>{s.pad.failed}</Notice>

  const overlay = (page: number) =>
    mine
      .filter((f) => f.page === page)
      .map((f) => {
        const v = values[f.id]
        const done = filled(f, v)
        const box: React.CSSProperties = {
          position: 'absolute',
          left: `${f.x * 100}%`,
          top: `${f.y * 100}%`,
          width: `${f.w * 100}%`,
          height: `${f.h * 100}%`,
          boxSizing: 'border-box',
          border: `2px ${done ? 'solid' : 'dashed'} ${done ? 'rgba(22,163,74,.7)' : f.required ? '#7c3aed' : 'rgba(124,58,237,.5)'}`,
          background: done ? 'rgba(22,163,74,.06)' : 'rgba(124,58,237,.08)',
          borderRadius: 4,
          font: `${Math.max(10, Math.min(16, f.h * 400))}px var(--ob-font, system-ui)`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }
        const title = f.label ?? types[f.type]
        if (DRAWN.includes(f.type)) {
          return (
            <button key={f.id} data-field={f.id} type="button" title={title} onClick={() => setPad(f)} style={{ ...box, cursor: 'pointer', color: '#5b21b6', padding: 2 }}>
              {done ? <SignaturePreview value={v!} /> : `${title}${f.required ? ' *' : ''}`}
            </button>
          )
        }
        if (f.type === 'checkbox') {
          return (
            <label key={f.id} data-field={f.id} title={title} style={{ ...box, cursor: 'pointer' }}>
              <input type="checkbox" checked={!!v?.checked} onChange={(e) => set(f.id, { checked: e.target.checked })} style={{ width: '80%', height: '80%', margin: 0, accentColor: '#7c3aed' }} />
            </label>
          )
        }
        if (f.type === 'dropdown') {
          return (
            <div key={f.id} data-field={f.id} style={box}>
              <select value={v?.text ?? ''} onChange={(e) => set(f.id, { text: e.target.value })} title={title} style={{ ...input, font: 'inherit' }}>
                <option value="">{s.pad.choose}</option>
                {f.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>
          )
        }
        return (
          <div key={f.id} data-field={f.id} style={box}>
            <input
              value={v?.text ?? ''}
              onChange={(e) => set(f.id, { text: e.target.value })}
              placeholder={`${title}${f.required ? ' *' : ''}`}
              type={f.type === 'email' ? 'email' : 'text'}
              inputMode={f.type === 'number' ? 'decimal' : undefined}
              maxLength={500}
              aria-label={title}
              style={{ ...input, font: 'inherit' }}
            />
          </div>
        )
      })

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: 'var(--ob-muted, #f4f4f6)', font: '14px var(--ob-font, system-ui)', color: 'var(--ob-foreground, #111)' }}>
      {mine.length || downloads.length ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px', borderBottom: '1px solid var(--ob-border, #e5e5e5)', background: 'var(--ob-background, #fff)', flexWrap: 'wrap' }}>
          {mine.length ? (
            <>
              <span style={{ flex: 1, color: 'var(--ob-muted-foreground, #666)' }}>{missing ? fillText(s.page.missing, { count: missing }) : fillText(s.page.fields, { count: mine.length })}</span>
              <button type="button" onClick={next} style={{ font: '500 14px var(--ob-font, system-ui)', padding: '6px 12px', borderRadius: 8, border: '1px solid var(--ob-border, #ddd)', background: 'var(--ob-background, #fff)', color: 'inherit', cursor: 'pointer' }}>
                {s.pad.next}
              </button>
            </>
          ) : (
            <span style={{ flex: 1 }} />
          )}
          {downloads.map((d) => (
            <a key={d.name} href={d.url} download={d.name} style={{ font: '500 14px var(--ob-font, system-ui)', padding: '6px 12px', borderRadius: 8, background: 'var(--ob-primary, #7c3aed)', color: 'var(--ob-primary-foreground, #fff)', textDecoration: 'none' }}>
              {d.label}
            </a>
          ))}
        </div>
      ) : null}
      <div ref={scroller} style={{ flex: 1, overflow: 'auto' }}>
        {pdf ? <PdfPages pdf={pdf} overlay={overlay} /> : <Notice>{s.pad.loading}</Notice>}
      </div>
      {pad ? (
        <SignaturePad
          kind={pad.type === 'initials' ? 'initials' : 'signature'}
          name={props.prefill.name}
          strings={s.pad}
          onCancel={() => setPad(null)}
          onApply={(v) => {
            set(pad.id, v)
            setPad(null)
          }}
        />
      ) : null}
    </div>
  )
}
