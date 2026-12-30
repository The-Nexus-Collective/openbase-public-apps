import { useEffect } from 'react'
import { defineXlsxPlugin, type XlsxPlugin, type XlsxPluginGeometry } from '@betteroffice/xlsx-react'
import { fieldOf, writeInto, type Field } from './field'
import { a1Range, canReference, type Cell } from './suggest'

type Drag = { field: Field; at: number; through: number; from: Cell; to: Cell; sheet: string }
/** The reference the last drag left, so the next one replaces it instead of writing a second one. */
type Written = { field: Field; at: number; end: number; text: string }

/**
 * Taking a reference from the sheet while a formula is open. The editor commits the
 * cell on any press in the grid and has no mode for this, so the press is taken in the
 * capture phase before the grid sees it; the cell under it comes from the editor's own
 * hit test, which a plugin is the only way to reach.
 */
export class PointMode {
  private geometry: XlsxPluginGeometry | null = null
  readonly plugin: XlsxPlugin

  constructor() {
    const hold = (geometry: XlsxPluginGeometry) => {
      this.geometry = geometry
    }
    this.plugin = defineXlsxPlugin<null>({
      id: 'openbase-point-mode',
      createState: () => null,
      overlay: ({ geometry }) => {
        hold(geometry)
        return null
      },
    })
  }

  /** The cell drawn under the pointer, or null off the grid or before the grid is painted. */
  cellAt(x: number, y: number): (Cell & { sheet: string }) | null {
    const at = this.geometry?.getPositionAtPoint?.(x, y)
    return at ? { row: at.row, col: at.col, sheet: at.sheetId } : null
  }
}

/** The field being typed into, which is the one that has the focus. */
const editing = (): Field | null => fieldOf(window.document.activeElement)

function reference(drag: Drag, to: Cell) {
  const text = a1Range(drag.from, to)
  writeInto(drag.field, `${drag.field.value.slice(0, drag.at)}${text}${drag.field.value.slice(drag.through)}`, drag.at + text.length)
  drag.through = drag.at + text.length
}

export function usePointMode(mode: PointMode, active: boolean): void {
  useEffect(() => {
    if (!active) return
    let drag: Drag | null = null
    let written: Written | null = null
    const stop = (e: Event) => {
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
    }
    const onDown = (e: PointerEvent) => {
      // A finger drags the sheet to scroll it, so only a mouse points at a reference.
      if (!e.isTrusted || e.pointerType !== 'mouse' || e.button !== 0 || e.altKey || e.ctrlKey || e.metaKey) return
      // A press in the field itself moves the caret; only the grid names a cell.
      if (fieldOf(e.target)) return
      const field = editing()
      const start = field?.selectionStart ?? null
      const end = field?.selectionEnd ?? null
      if (!field || start === null || end === null) return
      // A drag that starts where the last one ended rewrites that reference, as Excel does.
      const again = written && written.field === field && start === end && written.end === end && field.value.slice(written.at, written.end) === written.text
      const at = again && written ? written.at : start
      if (!again && !canReference(field.value, start, end)) return
      const cell = mode.cellAt(e.clientX, e.clientY)
      if (!cell) return
      stop(e)
      drag = { field, at, through: end, from: cell, to: cell, sheet: cell.sheet }
      reference(drag, cell)
    }
    const finish = () => {
      if (!drag) return
      drag.field.focus({ preventScroll: true })
      drag.field.setSelectionRange(drag.through, drag.through)
      written = { field: drag.field, at: drag.at, end: drag.through, text: drag.field.value.slice(drag.at, drag.through) }
      drag = null
    }
    const onMove = (e: PointerEvent) => {
      if (!drag) return
      // A release outside the window or during an app switch never arrives as pointerup.
      if ((e.buttons & 1) === 0) return finish()
      stop(e)
      const cell = mode.cellAt(e.clientX, e.clientY)
      // A mouse sends moves far faster than it crosses cells, and every write is a change of the document.
      if (!cell || cell.sheet !== drag.sheet || (cell.row === drag.to.row && cell.col === drag.to.col)) return
      drag.to = cell
      reference(drag, cell)
    }
    const onUp = (e: PointerEvent) => {
      if (!drag) return
      stop(e)
      finish()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
    }
  }, [mode, active])
}
