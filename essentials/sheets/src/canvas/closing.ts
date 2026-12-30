import { useEffect } from 'react'
import { fieldOf, writeInto } from './field'
import { closeBrackets } from './suggest'

/**
 * A formula is committed as the person meant it. Excel closes the brackets still open
 * when Enter or Tab ends the entry; BetterOffice stores the half-written formula as
 * text, so the cell shows an error for a formula that only lacked its last bracket.
 */
export function useClosedBrackets(active: boolean): void {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.isTrusted || (e.key !== 'Enter' && e.key !== 'Tab')) return
      if (e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return
      // The function list owns Enter and Tab while it is open.
      if (window.document.querySelector('.ob-fx-list')) return
      const field = fieldOf(e.target)
      if (!field) return
      const closed = closeBrackets(field.value)
      if (closed !== field.value) writeInto(field, closed, closed.length)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])
}
