import { COLORS_DEFAULT } from '@blocknote/core'
import { SideMenuExtension } from '@blocknote/core/extensions'
import { useBlockNoteEditor, useComponentsContext, useExtensionState, usePortalElement } from '@blocknote/react'
import { COLOURS } from './actions'
import type { PageEditor } from './schema'

export type Colour = { style: 'textColor' | 'backgroundColor'; value: string }
type Cell = { props?: { colspan?: number } }
type Table = { type: 'tableContent'; columnWidths?: (number | null | undefined)[]; rows: { cells: Cell[] }[] }
type AnyBlock = { id: string; type: string; props: Record<string, unknown>; content: unknown }

const KEPT = 3
const COLUMN = 120
const used: Colour[] = []

export const lastColours = (): Colour[] => used.slice()

export function rememberColour(colour: Colour): void {
  if (colour.value === 'default') return
  const at = used.findIndex((c) => c.style === colour.style && c.value === colour.value)
  if (at >= 0) used.splice(at, 1)
  used.unshift(colour)
  used.length = Math.min(used.length, KEPT)
}

export function forgetColours(): void {
  used.length = 0
}

export function Swatch({ colour }: { colour: Colour }) {
  const look = COLORS_DEFAULT[colour.value]
  return (
    <span aria-hidden className="colour-swatch" style={colour.style === 'textColor' ? { color: look?.text } : { background: look?.background }}>
      A
    </span>
  )
}

export function colourName(editor: PageEditor, words: { textColourOf: string; backgroundColourOf: string }, colour: Colour): string {
  const name = (editor.dictionary.color_picker.colors as Record<string, string>)[colour.value] ?? colour.value
  return (colour.style === 'textColor' ? words.textColourOf : words.backgroundColourOf).replace('{colour}', name)
}

export function colourBlock(editor: PageEditor, id: string, colour: Colour): boolean {
  const block = editor.getBlock(id) as AnyBlock | undefined
  const props = block ? ((editor.schema.blockSchema as Record<string, { propSchema: object }>)[block.type]?.propSchema ?? {}) : {}
  if (!block || !(colour.style in props)) return false
  editor.updateBlock(id, { props: { [colour.style]: colour.value } } as never)
  rememberColour(colour)
  return true
}

const spanOf = (cell: Cell) => Math.max(1, Number(cell.props?.colspan ?? 1) || 1)

export function fitTable(editor: PageEditor, id: string, width: number): boolean {
  const block = editor.getBlock(id) as AnyBlock | undefined
  if (!block || block.type !== 'table' || !(width > 0)) return false
  const table = block.content as Table
  const count = Math.max(0, ...table.rows.map((row) => row.cells.reduce((n, cell) => n + spanOf(cell), 0)))
  if (!count) return false
  const now = Array.from({ length: count }, (_, i) => table.columnWidths?.[i] ?? COLUMN)
  const sum = now.reduce((a, b) => a + b, 0)
  const widths = now.map((w) => Math.floor((w * width) / sum))
  editor.updateBlock(id, { content: { ...table, columnWidths: widths } } as never)
  return true
}

export function tableRoom(editor: PageEditor, id: string): number {
  const holder = editor.prosemirrorView?.dom.querySelector<HTMLElement>(`[data-node-type="blockContainer"][data-id="${CSS.escape(id)}"] > .bn-block-content`)
  const width = holder?.clientWidth ?? 0
  return width > 2 ? width - 2 : 0
}

type ColourWords = { lastUsed: string; textColourOf: string; backgroundColourOf: string }

export function BlockColours({ label, words }: { label: string; words: ColourWords }) {
  const Components = useComponentsContext()!
  const editor = useBlockNoteEditor()
  const portal = usePortalElement()
  const block = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.block }) as AnyBlock | undefined
  if (!block) return null
  const page = editor as unknown as PageEditor
  const props = (editor.schema.blockSchema as Record<string, { propSchema: object }>)[block.type]?.propSchema ?? {}
  const fits = (style: Colour['style']) => style in props
  if (!fits('textColor') && !fits('backgroundColor')) return null
  const dictionary = editor.dictionary.color_picker
  const recent = lastColours().filter((c) => fits(c.style))
  const item = (colour: Colour, key: string, title: string) => (
    <Components.Generic.Menu.Item
      key={key}
      className="bn-menu-item"
      icon={<Swatch colour={colour} />}
      checked={block.props[colour.style] === colour.value}
      onClick={() => colourBlock(page, block.id, colour)}
    >
      {title}
    </Components.Generic.Menu.Item>
  )
  const section = (style: Colour['style'], title: string) =>
    fits(style) ? (
      <>
        <Components.Generic.Menu.Label>{title}</Components.Generic.Menu.Label>
        {COLOURS.map((value) => item({ style, value }, `${style}-${value}`, (dictionary.colors as Record<string, string>)[value] ?? value))}
      </>
    ) : null
  return (
    <Components.Generic.Menu.Root position="right" sub portalElement={portal}>
      <Components.Generic.Menu.Trigger sub>
        <Components.Generic.Menu.Item className="bn-menu-item" subTrigger>
          {label}
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown bn-color-picker-dropdown block-colours">
        {recent.length ? (
          <>
            <Components.Generic.Menu.Label>{words.lastUsed}</Components.Generic.Menu.Label>
            {recent.map((colour) => item(colour, `last-${colour.style}-${colour.value}`, colourName(page, words, colour)))}
          </>
        ) : null}
        {section('textColor', dictionary.text_title)}
        {section('backgroundColor', dictionary.background_title)}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  )
}

export function LastColourButton({ words, apply }: { words: ColourWords; apply: (colour: Colour) => void }) {
  const Components = useComponentsContext()
  const editor = useBlockNoteEditor()
  const last = lastColours()[0]
  if (!Components || !last) return null
  const name = `${words.lastUsed}: ${colourName(editor as unknown as PageEditor, words, last)}`
  return <Components.FormattingToolbar.Button className="bn-button last-colour" mainTooltip={name} label={name} icon={<Swatch colour={last} />} onClick={() => apply(last)} />
}
