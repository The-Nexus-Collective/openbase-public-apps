import { createCodeBlockSpec } from '@blocknote/core'
import { codeBlockOptions } from '@blocknote/code-block'
import { isDiagram, renderDiagram } from './mermaid'
import { wordsFor, type Words } from './words'

export type DiagramView = 'code' | 'preview' | 'split'
export const DIAGRAM_VIEWS: readonly DiagramView[] = ['code', 'preview', 'split']

const DRAW_AFTER_MS = 250
const views = new Map<string, DiagramView>()
let words: Words = wordsFor('en')

export const setDiagramWords = (next: Words) => {
  words = next
}

export const diagramView = (block: string, editable: boolean): DiagramView => views.get(block) ?? (editable ? 'split' : 'preview')

type Drawn = { update: (node: { attrs: Record<string, unknown>; textContent: string }) => boolean; destroy: () => void; ignoreMutation: (mutation: { target: Node }) => boolean }

function diagram(block: string, editable: boolean, dom: HTMLElement | DocumentFragment, code: HTMLElement, source: string): Drawn {
  const doc = code.ownerDocument
  const tabs = doc.createElement('div')
  tabs.className = 'diagram-tabs'
  tabs.contentEditable = 'false'
  const preview = doc.createElement('div')
  preview.className = 'diagram-preview'
  preview.contentEditable = 'false'
  const figure = doc.createElement('div')
  figure.className = 'diagram-figure'
  const note = doc.createElement('p')
  note.className = 'diagram-note'
  preview.append(figure, note)
  const buttons = DIAGRAM_VIEWS.map((view) => {
    const button = doc.createElement('button')
    button.type = 'button'
    button.dataset.view = view
    button.textContent = words[`diagram_${view}`]
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      show(view)
    })
    return button
  })
  const show = (view: DiagramView) => {
    views.set(block, view)
    tabs.dataset.view = view
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.view === view))
  }
  tabs.append(...buttons)
  show(diagramView(block, editable))
  dom.appendChild(tabs)
  dom.appendChild(preview)

  let shown: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let live = true
  const draw = (text: string) => {
    if (text === shown) return
    shown = text
    note.textContent = ''
    if (!text.trim()) {
      figure.replaceChildren()
      note.textContent = words.diagramEmpty
      return
    }
    const dark = Boolean(preview.closest('.bn-root')?.classList.contains('dark'))
    renderDiagram(text, dark).then(
      (svg) => {
        if (!live || shown !== text) return
        figure.innerHTML = svg
      },
      () => {
        if (!live || shown !== text) return
        note.textContent = words.diagramError
      },
    )
  }
  draw(source)
  return {
    update: (node) => {
      if (!isDiagram(node.attrs.language)) return false
      if (timer) clearTimeout(timer)
      const text = node.textContent
      timer = setTimeout(() => draw(text), DRAW_AFTER_MS)
      return true
    },
    destroy: () => {
      live = false
      if (timer) clearTimeout(timer)
    },
    ignoreMutation: (mutation) => !code.contains(mutation.target),
  }
}

const base = createCodeBlockSpec(codeBlockOptions)
const render = base.implementation.render!
const languages = codeBlockOptions.supportedLanguages ?? {}

export function knownLanguage(language: unknown): string {
  const asked = typeof language === 'string' ? language.trim().toLowerCase() : ''
  if (asked in languages) return asked
  const found = Object.entries(languages).find(([id, { aliases }]) => id.toLowerCase() === asked || aliases?.some((a) => a.toLowerCase() === asked))
  return found?.[0] ?? 'text'
}

export const codeBlock: typeof base = {
  ...base,
  implementation: {
    ...base.implementation,
    render(block, editor) {
      const language = knownLanguage(block.props.language)
      const made = render.call(this, language === block.props.language ? block : { ...block, props: { ...block.props, language } }, editor)
      if (!isDiagram(block.props.language) || !made.contentDOM) return made
      const text = Array.isArray(block.content) ? block.content.map((part: { text?: string }) => part.text ?? '').join('') : ''
      const drawn = diagram(block.id, editor.isEditable, made.dom, made.contentDOM, text)
      return {
        ...made,
        update: drawn.update,
        ignoreMutation: drawn.ignoreMutation,
        destroy: () => {
          drawn.destroy()
          made.destroy?.()
        },
      }
    },
  },
}
