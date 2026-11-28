import type { KeyboardEvent } from 'react'
import type { PptxAsyncEditorApi } from '@betteroffice/pptx-react'
import type { SlideAssist } from './assist'

const STEP: Readonly<Record<string, -1 | 1>> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  PageUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
  PageDown: 1,
}

/** The editor's slide list: an `aside` of thumbnail buttons, the current one marked `aria-current`. */
const THUMBNAILS = 'aside > button'

/**
 * Arrows and Page Up/Down step through the slides, as in PowerPoint: in the
 * slide list, and on the slide while nothing on it is selected. The editor
 * itself moves slides only with Alt+arrows in the list and hands focus to
 * the slide on a thumbnail click, where it keeps arrows for shapes and text.
 * With a shape or text selected they stay the editor's.
 */
export function slideKeys(api: () => PptxAsyncEditorApi | null, assist: SlideAssist) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const step = STEP[e.key]
    const target = e.target
    if (!step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(target instanceof Element)) return
    const inList = target.matches(THUMBNAILS)
    const onSlide = target.getAttribute('role') === 'application' && assist.current()?.idle !== false
    const editor = api()
    if ((!inList && !onSlide) || !editor) return
    const thumbnails = [...e.currentTarget.querySelectorAll<HTMLElement>(THUMBNAILS)]
    const from = inList ? thumbnails.indexOf(target as HTMLElement) : thumbnails.findIndex((b) => b.getAttribute('aria-current') === 'page')
    const shown = from + 1 || assist.current()?.slide
    if (!shown) return
    e.preventDefault()
    e.stopPropagation()
    const next = shown + step
    if (next < 1 || (thumbnails.length && next > thumbnails.length)) return
    void editor
      .goToSlide(next)
      .then((moved) => {
        if (moved && inList) requestAnimationFrame(() => thumbnails[next - 1]?.focus())
      })
      .catch(() => {})
  }
}
