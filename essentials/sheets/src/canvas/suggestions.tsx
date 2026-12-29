import { useEffect, useRef, useState } from 'react'
import { argText, signature, type SheetFunction } from './functions'
import { argumentAt, complete, hintFor, type Hint } from './suggest'
import './suggestions.css'

type Field = HTMLInputElement | HTMLTextAreaElement

/** Where BetterOffice's editor takes a formula: the cell being edited and the formula bar. */
const FIELDS = '[data-testid="xlsx-cell-editor"], [data-testid="xlsx-formula-input"]'

const WORDS = {
  en: 'Functions',
  de: 'Funktionen',
  pl: 'Funkcje',
  nb: 'Funksjoner',
}

const CARET_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End'])

function words(locale: string) {
  const lang = locale.toLowerCase().split(/[-_]/)[0]
  return WORDS[(lang === 'no' || lang === 'nn' ? 'nb' : lang) as keyof typeof WORDS] ?? WORDS.en
}

const fieldOf = (target: EventTarget | null): Field | null =>
  (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.matches(FIELDS) && !target.readOnly && !target.disabled
    ? target
    : null

const LIST = 'ob-fx-list'
const OPTION = 'ob-fx-option-'

/** `picked`: the person moved through the list, so Enter means the function and not the cell. */
type Shown = { field: Field; hint: Hint; chosen: number; picked: boolean; left: number; top: number; above: boolean }

/** Under the field, or over it where the window ends too soon. */
function place(field: Field): Pick<Shown, 'left' | 'top' | 'above'> {
  const box = field.getBoundingClientRect()
  const below = window.innerHeight - box.bottom
  const above = below < 200 && box.top > below
  return { left: Math.max(4, Math.min(box.left, window.innerWidth - 280)), top: above ? box.top - 4 : box.bottom + 4, above }
}

function shownFor(field: Field, chosen = 0, picked = false): Shown | null {
  const caret = field.selectionStart
  const hint = caret === null ? null : hintFor(field.value, caret)
  if (!hint) return null
  const at = hint.kind === 'names' ? Math.min(chosen, hint.names.length - 1) : chosen
  return { field, hint, chosen: at, picked, ...place(field) }
}

/** The function the list still offers for what the field holds now, so a moved caret completes nothing. */
function stillOffered(field: Field, want: SheetFunction): SheetFunction | null {
  const live = shownFor(field)
  if (live?.hint.kind !== 'names') return null
  return live.hint.names.some((f) => f.name === want.name) ? want : null
}

/**
 * The editor holds the field's value in React, so a completion has to arrive
 * the way typing does: through the value setter of the element itself, with
 * the caret set before the event the editor listens for.
 */
function accept(field: Field, picked: SheetFunction) {
  const caret = field.selectionStart ?? field.value.length
  const next = complete(field.value, caret, picked)
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(field, next.text)
  field.setSelectionRange(next.caret, next.caret)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

/**
 * The functions a half-typed name could become, and the arguments of the call
 * being filled in. BetterOffice offers neither and its plugins see a cell only
 * once it is written, so the keys and the field are taken as they are typed:
 * in the capture phase, before the grid reads them.
 */
export function FormulaSuggestions({ active, locale }: { active: boolean; locale: string }) {
  const [shown, setShown] = useState<Shown | null>(null)
  const open = useRef<Shown | null>(null)
  const set = useRef((next: Shown | null) => {
    open.current = next
    setShown(next)
  }).current

  // A screen reader follows the list through the field it is typing in, which keeps the focus.
  useEffect(() => {
    const field = shown?.field
    if (!field) return
    field.setAttribute('aria-expanded', 'true')
    field.setAttribute('aria-controls', LIST)
    if (shown.hint.kind === 'names') field.setAttribute('aria-activedescendant', `${OPTION}${shown.chosen}`)
    else field.removeAttribute('aria-activedescendant')
    return () => {
      field.removeAttribute('aria-expanded')
      field.removeAttribute('aria-controls')
      field.removeAttribute('aria-activedescendant')
    }
  }, [shown])

  useEffect(() => {
    if (!active) {
      set(null)
      return
    }
    const stop = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
    }
    const onInput = (e: Event) => {
      const field = fieldOf(e.target)
      if (field) set(shownFor(field))
    }
    const onKeyUp = (e: KeyboardEvent) => {
      const field = CARET_KEYS.has(e.key) ? fieldOf(e.target) : null
      if (field) set(shownFor(field))
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const at = open.current
      if (!at || !e.isTrusted || fieldOf(e.target) !== at.field) return
      if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return
      if (at.hint.kind !== 'names') {
        if (e.key === 'Escape') set(null)
        return
      }
      if (e.key === 'Escape') {
        stop(e)
        set(null)
        return
      }
      if (e.shiftKey) return
      const names = at.hint.names
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        stop(e)
        set({ ...at, chosen: (at.chosen + (e.key === 'ArrowDown' ? 1 : names.length - 1)) % names.length, picked: true })
        return
      }
      // Enter commits the cell unless the person went through the list, as it does in Excel.
      const want = e.key === 'Tab' || (e.key === 'Enter' && at.picked) ? names[at.chosen] : null
      const picked = want ? stillOffered(at.field, want) : null
      if (!picked) return
      stop(e)
      accept(at.field, picked)
    }
    const onFocusOut = (e: FocusEvent) => {
      if (fieldOf(e.target)) set(null)
    }
    /** A caret moved by mouse or by a select-all fires neither input nor a caret key. */
    const onSelection = () => {
      const at = open.current
      const field = at && fieldOf(window.document.activeElement)
      if (at && field === at.field) set(shownFor(at.field, at.chosen, at.picked))
    }
    const onMoved = () => {
      const at = open.current
      if (at) set(at.field.isConnected ? { ...at, ...place(at.field) } : null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('input', onInput)
    window.addEventListener('focusout', onFocusOut)
    window.addEventListener('scroll', onMoved, true)
    window.addEventListener('resize', onMoved)
    window.document.addEventListener('selectionchange', onSelection)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('input', onInput)
      window.removeEventListener('focusout', onFocusOut)
      window.removeEventListener('scroll', onMoved, true)
      window.removeEventListener('resize', onMoved)
      window.document.removeEventListener('selectionchange', onSelection)
      set(null)
    }
  }, [active, set])

  if (!shown) return null
  const { hint } = shown
  const style = shown.above ? { left: shown.left, bottom: window.innerHeight - shown.top } : { left: shown.left, top: shown.top }
  return (
    <div className="ob-fx" style={style} onMouseDown={(e) => e.preventDefault()}>
      {hint.kind === 'names' ? (
        <ul className="ob-fx-list" id={LIST} role="listbox" aria-label={words(locale)}>
          {hint.names.map((f, i) => (
            <li
              key={f.name}
              id={`${OPTION}${i}`}
              role="option"
              aria-selected={i === shown.chosen}
              className={i === shown.chosen ? 'ob-fx-item ob-fx-chosen' : 'ob-fx-item'}
              onMouseDown={() => accept(shown.field, f)}
            >
              <span className="ob-fx-name">{f.name}</span>
              <span className="ob-fx-args">{signature(f).slice(f.name.length)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="ob-fx-hint" role="status" aria-live="polite">
          <span className="ob-fx-name">{hint.fn.name}</span>
          {'('}
          {hint.fn.args.map((arg, i) => (
            <span key={arg.name} className={i === argumentAt(hint.fn, hint.argument) ? 'ob-fx-arg ob-fx-now' : 'ob-fx-arg'}>
              {argText(arg)}
              {i < hint.fn.args.length - 1 ? ', ' : ''}
            </span>
          ))}
          {')'}
        </div>
      )}
    </div>
  )
}
