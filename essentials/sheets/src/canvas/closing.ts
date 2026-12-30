import { useEffect } from 'react'
import { fieldOf, writeInto, type Field } from './field'
import { closeBrackets } from './suggest'

function close(field: Field) {
  const closed = closeBrackets(field.value)
  // The caret stays put: a press on the toolbar can leave the entry open.
  if (closed !== field.value) writeInto(field, closed, field.selectionStart ?? closed.length)
}

/**
 * A formula is committed as the person meant it. Excel closes the brackets still open
 * when an entry ends; BetterOffice stores the half-written formula as text, so the
 * cell shows an error for a formula that only lacked its last bracket.
 */
export function useClosedBrackets(active: boolean): void {
  useEffect(() => {
    if (!active) return
    // Escape drops the entry, and writing into the field as it loses the focus would commit it after all.
    let cancelled = false
    /**
     * Only an entry the person wrote is closed, so opening a cell that already holds broken text
     * and leaving it again does not rewrite it. The editor types into the cell through React and
     * fires no input event, so the value it opened with is what tells us.
     */
    let opened: { field: Field; value: string } | null = null
    const wrote = (field: Field) => opened?.field === field && field.value !== opened.value
    const onFocusIn = (e: FocusEvent) => {
      const field = fieldOf(e.target)
      if (field) opened = { field, value: field.value }
    }
    // A key the function list takes never gets here: its listener is a child's, so it is added first and stops the event.
    const onKey = (e: KeyboardEvent) => {
      cancelled = e.key === 'Escape'
      if (!e.isTrusted || (e.key !== 'Enter' && e.key !== 'Tab')) return
      if (e.isComposing || e.keyCode === 229) return
      const field = fieldOf(e.target)
      if (field && wrote(field)) close(field)
    }
    /**
     * Not pointerdown: a finger panning the sheet fires that too. A press that writes a reference
     * is cancelled on pointerdown and so fires no mousedown at all, which is what keeps the two
     * apart — asking whether a reference could go here would also stand down where none was written.
     */
    const onDown = (e: MouseEvent) => {
      cancelled = false
      const field = fieldOf(window.document.activeElement)
      if (!e.isTrusted || !field || e.target === field) return
      if (e.target instanceof Element && e.target.closest('.ob-fx')) return
      if (wrote(field)) close(field)
    }
    const onFocusOut = (e: FocusEvent) => {
      const field = fieldOf(e.target)
      if (field && !cancelled && wrote(field)) close(field)
      if (field) opened = null
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('focusin', onFocusIn, true)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('focusout', onFocusOut, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('focusout', onFocusOut, true)
    }
  }, [active])
}
