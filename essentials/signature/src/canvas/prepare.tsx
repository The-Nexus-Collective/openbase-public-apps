import { useEffect, useRef, useState } from 'react'
import type { CanvasComponentProps } from '@openbase/app-sdk/canvas'
import { FIELD_TYPES, FIXED, MAX_KEY, VALUE_KEY, defaultSize, type FieldType } from '../../shared/types'
import { stringsFor } from '../strings'
import { Notice, PdfPages, usePdf } from './pdfview'
import { colorOf, type EditorField, type PrepareMessage, type PrepareProps } from './types'

const SIGNER_TYPES = FIELD_TYPES.filter((t) => !FIXED.includes(t))
const EVERYONE = '__everyone__'
const MIN = 0.012

let counter = 0
const newKey = () => `new-${Date.now().toString(36)}-${++counter}`

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const keyOk = (key: string | null) => !!key && key.length <= MAX_KEY && VALUE_KEY.test(key)

type Drag = { key: string; mode: 'move' | 'resize'; startX: number; startY: number; field: EditorField; pageW: number; pageH: number }

const side: React.CSSProperties = { width: 240, flex: 'none', borderRight: '1px solid var(--ob-border, #e5e5e5)', background: 'var(--ob-background, #fff)', overflow: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }
const small: React.CSSProperties = { font: '600 11px var(--ob-font, system-ui)', textTransform: 'uppercase', letterSpacing: '.04em', color: 'var(--ob-muted-foreground, #666)' }
const control: React.CSSProperties = { font: '14px var(--ob-font, system-ui)', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--ob-border, #ccc)', background: 'var(--ob-background, #fff)', color: 'inherit', width: '100%', boxSizing: 'border-box' }

/** Where each signer fills in what: pick a signer and a field type, click on the page, drag to adjust. */
export function Prepare({ props, emit, readFile, context }: CanvasComponentProps<PrepareProps, PrepareMessage>) {
  const t = stringsFor(context.locale)
  const { pdf, error } = usePdf(props?.source, readFile)
  const [fields, setFields] = useState<EditorField[]>([])
  const [dirty, setDirty] = useState(false)
  const [signer, setSigner] = useState<string>('')
  const [tool, setTool] = useState<FieldType | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const drag = useRef<Drag | null>(null)

  const signers = props?.signers ?? []
  const savedAt = props?.savedAt ?? 0
  useEffect(() => {
    if (!props) return
    setFields(props.fields)
    setDirty(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedAt, props === undefined])
  useEffect(() => {
    if (!signer || (signer !== EVERYONE && !signers.some((s) => s.id === signer))) setSigner(signers[0]?.id ?? EVERYONE)
  }, [signers, signer])
  useEffect(() => emit({ type: 'dirty', dirty }), [dirty]) // eslint-disable-line react-hooks/exhaustive-deps

  const change = (next: (all: EditorField[]) => EditorField[]) => {
    setFields(next)
    setDirty(true)
  }
  const update = (key: string, patch: Partial<EditorField>) => change((all) => all.map((f) => (f.key === key ? { ...f, ...patch } : f)))
  const remove = (key: string) => {
    change((all) => all.filter((f) => f.key !== key))
    setSelected(null)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (!selected || (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        remove(selected)
      } else if (e.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!props) return <Notice>{t.common.loading}</Notice>
  if (error) return <Notice>{t.common.error}</Notice>

  const indexOf = (id: string | null) => signers.findIndex((s) => s.id === id)
  const colorFor = (f: EditorField) => (f.signer ? colorOf(Math.max(0, indexOf(f.signer))) : '#475569')

  const place = (e: React.PointerEvent<HTMLDivElement>, page: number) => {
    if (e.target !== e.currentTarget && !(e.target as HTMLElement).matches('canvas')) return
    if (!tool) {
      setSelected(null)
      return
    }
    const r = e.currentTarget.getBoundingClientRect()
    const size = defaultSize(tool)
    const x = clamp((e.clientX - r.left) / r.width - size.w / 2, 0, 1 - size.w)
    const y = clamp((e.clientY - r.top) / r.height - size.h / 2, 0, 1 - size.h)
    const everyone = FIXED.includes(tool)
    const field: EditorField = {
      key: newKey(),
      signer: everyone ? null : signer === EVERYONE ? (signers[0]?.id ?? null) : signer,
      type: tool,
      page,
      x,
      y,
      w: size.w,
      h: size.h,
      required: tool === 'signature' || tool === 'initials' || tool === 'value',
      label: null,
      options: tool === 'dropdown' ? 'A\nB' : null,
      value: tool === 'label' ? t.fieldTypes.label : null,
      valueKey: null,
    }
    change((all) => [...all, field])
    setSelected(field.key)
    setTool(null)
  }

  const start = (e: React.PointerEvent<HTMLElement>, f: EditorField, mode: Drag['mode']) => {
    e.stopPropagation()
    const pageEl = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-page]')
    if (!pageEl) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const r = pageEl.getBoundingClientRect()
    drag.current = { key: f.key, mode, startX: e.clientX, startY: e.clientY, field: f, pageW: r.width, pageH: r.height }
    setSelected(f.key)
  }
  const move = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    const dx = (e.clientX - d.startX) / d.pageW
    const dy = (e.clientY - d.startY) / d.pageH
    if (d.mode === 'move') update(d.key, { x: clamp(d.field.x + dx, 0, 1 - d.field.w), y: clamp(d.field.y + dy, 0, 1 - d.field.h) })
    else update(d.key, { w: clamp(d.field.w + dx, MIN, 1 - d.field.x), h: clamp(d.field.h + dy, MIN, 1 - d.field.y) })
  }
  const end = () => (drag.current = null)

  const overlay = (page: number) =>
    fields
      .filter((f) => f.page === page)
      .map((f) => {
        const color = colorFor(f)
        const active = f.key === selected
        const name = f.type === 'label' ? (f.value ?? '') : f.type === 'value' ? (f.valueKey ? `{{${f.valueKey}}}` : t.fieldTypes.value) : (f.label ?? t.fieldTypes[f.type])
        return (
          <div
            key={f.key}
            role="button"
            tabIndex={0}
            aria-label={name}
            onPointerDown={(e) => start(e, f, 'move')}
            onPointerMove={move}
            onPointerUp={end}
            onFocus={() => setSelected(f.key)}
            style={{
              position: 'absolute',
              left: `${f.x * 100}%`,
              top: `${f.y * 100}%`,
              width: `${f.w * 100}%`,
              height: `${f.h * 100}%`,
              boxSizing: 'border-box',
              border: `${active ? 2 : 1.5}px solid ${color}`,
              background: `${color}1f`,
              borderRadius: 3,
              cursor: 'move',
              touchAction: 'none',
              color,
              font: `600 ${Math.max(9, Math.min(13, f.h * 300))}px var(--ob-font, system-ui)`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden',
              whiteSpace: 'nowrap',
              userSelect: 'none',
              outline: 'none',
            }}
          >
            {name}
            {f.required ? ' *' : ''}
            <span onPointerDown={(e) => start(e, f, 'resize')} onPointerMove={move} onPointerUp={end} style={{ position: 'absolute', right: -1, bottom: -1, width: 10, height: 10, background: color, cursor: 'nwse-resize', borderRadius: 2 }} />
          </div>
        )
      })

  const current = fields.find((f) => f.key === selected) ?? null
  const types: readonly FieldType[] = signer === EVERYONE ? (props.template ? FIXED : ['label']) : SIGNER_TYPES
  const badKeys = fields.some((f) => f.type === 'value' && !keyOk(f.valueKey))
  const counts = new Map<string, number>()
  for (const f of fields) counts.set(f.signer ?? EVERYONE, (counts.get(f.signer ?? EVERYONE) ?? 0) + 1)

  return (
    <div style={{ display: 'flex', height: '100%', font: '14px var(--ob-font, system-ui)', color: 'var(--ob-foreground, #111)' }}>
      <aside style={side}>
        <div style={small}>{t.prepare.for}</div>
        {signers.length ? null : <div style={{ color: 'var(--ob-muted-foreground, #666)' }}>{t.prepare.noSigners}</div>}
        <div style={{ display: 'grid', gap: 4 }}>
          {[...signers.map((s, i) => ({ id: s.id, label: s.label, color: colorOf(i) })), { id: EVERYONE, label: props.template ? t.prepare.everyoneTemplate : t.prepare.everyone, color: '#475569' }].map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                setSigner(s.id)
                setTool(null)
              }}
              aria-pressed={signer === s.id}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 6, border: `1px solid ${signer === s.id ? s.color : 'transparent'}`, background: signer === s.id ? `${s.color}14` : 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}
            >
              <span style={{ width: 10, height: 10, borderRadius: 5, background: s.color, flex: 'none' }} />
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
              <span style={{ color: 'var(--ob-muted-foreground, #666)', fontSize: 12 }}>{counts.get(s.id) ?? 0}</span>
            </button>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
          {types.map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={tool === type}
              onClick={() => setTool(tool === type ? null : type)}
              disabled={!FIXED.includes(type) && !signers.length}
              style={{ padding: '6px 4px', borderRadius: 6, border: `1px solid ${tool === type ? 'var(--ob-primary, #7c3aed)' : 'var(--ob-border, #ddd)'}`, background: tool === type ? 'var(--ob-primary, #7c3aed)' : 'var(--ob-background, #fff)', color: tool === type ? 'var(--ob-primary-foreground, #fff)' : 'inherit', font: '13px var(--ob-font, system-ui)', cursor: 'pointer' }}
            >
              {t.fieldTypes[type]}
            </button>
          ))}
        </div>
        <div style={{ color: 'var(--ob-muted-foreground, #666)', fontSize: 12, lineHeight: 1.4 }}>{t.prepare.hint}</div>
        {current ? (
          <div style={{ display: 'grid', gap: 8, borderTop: '1px solid var(--ob-border, #e5e5e5)', paddingTop: 12 }}>
            <div style={small}>{t.fieldTypes[current.type]}</div>
            {current.type === 'value' ? (
              <>
                <input
                  value={current.valueKey ?? ''}
                  onChange={(e) => update(current.key, { valueKey: e.target.value.trim() || null })}
                  placeholder={t.prepare.key}
                  aria-label={t.prepare.key}
                  aria-invalid={!keyOk(current.valueKey)}
                  maxLength={MAX_KEY}
                  spellCheck={false}
                  style={{ ...control, fontFamily: 'var(--ob-font-mono, ui-monospace, monospace)', borderColor: keyOk(current.valueKey) ? undefined : '#b91c1c' }}
                />
                <div style={{ color: keyOk(current.valueKey) ? 'var(--ob-muted-foreground, #666)' : '#b91c1c', fontSize: 12, lineHeight: 1.4 }}>{keyOk(current.valueKey) ? t.prepare.keyHint : t.prepare.badKey}</div>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="checkbox" checked={current.required} onChange={(e) => update(current.key, { required: e.target.checked })} />
                  {t.prepare.required}
                </label>
                <input value={current.label ?? ''} onChange={(e) => update(current.key, { label: e.target.value || null })} placeholder={t.prepare.label} maxLength={80} style={control} />
              </>
            ) : current.type !== 'label' ? (
              <>
                <select value={current.signer ?? ''} onChange={(e) => update(current.key, { signer: e.target.value })} style={control} aria-label={t.prepare.for}>
                  {signers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input type="checkbox" checked={current.required} onChange={(e) => update(current.key, { required: e.target.checked })} />
                  {t.prepare.required}
                </label>
                <input value={current.label ?? ''} onChange={(e) => update(current.key, { label: e.target.value || null })} placeholder={t.prepare.label} maxLength={80} style={control} />
              </>
            ) : (
              <textarea value={current.value ?? ''} onChange={(e) => update(current.key, { value: e.target.value })} placeholder={t.prepare.value} maxLength={500} rows={3} style={control} />
            )}
            {current.type === 'dropdown' ? <textarea value={current.options ?? ''} onChange={(e) => update(current.key, { options: e.target.value })} placeholder={t.prepare.options} rows={4} style={control} /> : null}
            <button type="button" onClick={() => remove(current.key)} style={{ ...control, color: '#b91c1c', cursor: 'pointer' }}>
              {t.prepare.remove}
            </button>
          </div>
        ) : null}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          disabled={!dirty || props.saving || badKeys}
          onClick={() => emit({ type: 'save', fields })}
          style={{ padding: '10px 12px', borderRadius: 8, border: 'none', background: 'var(--ob-primary, #7c3aed)', color: 'var(--ob-primary-foreground, #fff)', font: '600 14px var(--ob-font, system-ui)', cursor: 'pointer', opacity: !dirty || props.saving || badKeys ? 0.5 : 1 }}
        >
          {dirty ? t.prepare.save : t.prepare.saved}
        </button>
      </aside>
      <main style={{ flex: 1, overflow: 'auto', background: 'var(--ob-muted, #f4f4f6)', cursor: tool ? 'crosshair' : 'default' }}>{pdf ? <PdfPages pdf={pdf} overlay={overlay} onPointerDown={place} /> : <Notice>{t.common.loading}</Notice>}</main>
    </div>
  )
}
