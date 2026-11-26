import { COLORS_DEFAULT } from '@blocknote/core'
import { SuggestionMenu } from '@blocknote/core/extensions'
import { blockTypeSelectItems, type DefaultReactSuggestionItem } from '@blocknote/react'
import type { ReactElement } from 'react'
import { TextSelection } from 'prosemirror-state'
import { colourName, lastColours, rememberColour, Swatch, type Colour } from './block-controls'
import { duplicateBlocks, selectedBlocks, turnBlocksInto, type KeyHooks } from './keys'
import { CALLOUT_EMOJI, type PageEditor } from './schema'
import type { TurnMore } from './turn-more'
import type { Words } from './words'

export const ACTIONS = '⌘/'
export const COLOURS = ['default', 'gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'] as const

export type ActionHooks = {
  comment: (block: string) => void
  ai: (block: string) => void
  blockLink: (block: string) => void
  move: (block: string) => void
  toPage: KeyHooks['toPage']
}

type AnyBlock = ReturnType<typeof selectedBlocks>[number]
export type TurnShape = { name: string; type: string; props: Record<string, unknown>; icon: ReactElement }

const MOST_LEVEL = 4

export function turnShapes(editor: PageEditor, words: Words): TurnShape[] {
  const items = blockTypeSelectItems(editor)
    .filter((item) => !(item.type === 'heading' && Number(item.props?.level) > MOST_LEVEL))
    .map((item) => ({ name: item.name, type: item.type, props: (item.props ?? {}) as Record<string, unknown>, icon: <item.icon size={16} /> }))
  const lastToggle = items.map((item) => item.type === 'heading' && item.props.isToggleable === true).lastIndexOf(true)
  const heading4 = items.find((item) => item.type === 'heading' && item.props.level === MOST_LEVEL)
  if (lastToggle >= 0 && heading4) items.splice(lastToggle + 1, 0, { name: words.toggleHeading4, type: 'heading', props: { level: MOST_LEVEL, isToggleable: true }, icon: heading4.icon })
  return [...items, { name: editor.dictionary.slash_menu.code_block.title, type: 'codeBlock', props: {}, icon: <span aria-hidden>{'</>'}</span> }, { name: words.callout, type: 'callout', props: {}, icon: <span aria-hidden>{CALLOUT_EMOJI}</span> }]
}

export function openActions(editor: PageEditor): string[] {
  const ids = selectedBlocks(editor).map((b) => b.id)
  const { selection } = editor.prosemirrorState
  if (!selection.empty) editor.transact((tr) => tr.setSelection(TextSelection.near(tr.doc.resolve(selection.to), -1)))
  editor.getExtension(SuggestionMenu)?.openSuggestionMenu(ACTIONS, { deleteTriggerCharacter: false, ignoreQueryLength: true })
  return ids
}

export function actionItems(editor: PageEditor, words: Words, hooks: ActionHooks, ids: string[], more: TurnMore[] = [], colours?: { lastUsed: string; textColourOf: string; backgroundColourOf: string }): DefaultReactSuggestionItem[] {
  const blocks = () => ids.flatMap((id) => (editor.getBlock(id) as AnyBlock | undefined) ?? [])
  const first = ids[0]
  if (!first) return []
  const dictionary = editor.dictionary
  const turn = words.turnInto
  const shapes = turnShapes(editor, words).map((item) => ({ title: item.name, shape: { type: item.type, props: item.props }, icon: item.icon }))
  const coloured = (style: 'textColor' | 'backgroundColor', colour: string) => {
    editor.transact(() => {
      for (const b of blocks()) if (style in ((editor.schema.blockSchema as Record<string, { propSchema: object }>)[b.type]?.propSchema ?? {})) editor.updateBlock(b.id, { props: { [style]: colour } } as never)
    })
    rememberColour({ style, value: colour })
  }
  const recent = colours
    ? lastColours().map((colour: Colour) => ({
        title: colourName(editor, colours, colour),
        group: `${dictionary.drag_handle.colors_menuitem}: ${colours.lastUsed}`,
        aliases: ['color', 'colour', 'last', colour.value],
        icon: <Swatch colour={colour} />,
        onItemClick: () => coloured(colour.style, colour.value),
      }))
    : []
  return [
    ...shapes.map(({ title, shape, icon }) => ({
      title,
      group: turn,
      aliases: ['turn', 'turn into'],
      icon,
      onItemClick: () => void turnBlocksInto(editor, shape, blocks(), hooks.toPage),
    })),
    { title: words.turnIntoPage, group: turn, aliases: ['turn', 'page'], icon: <span aria-hidden>📄</span>, onItemClick: () => void turnBlocksInto(editor, 'page', blocks(), hooks.toPage) },
    ...more
      .filter((item) => blocks().some((b) => item.applies(editor, b as never)))
      .map((item) => ({ title: item.name, group: turn, aliases: ['turn', 'turn into'], icon: item.icon, onItemClick: () => item.run(editor, blocks() as never) })),
    { title: words.duplicate, group: words.actions, aliases: ['duplicate', 'copy'], icon: <span aria-hidden>⧉</span>, onItemClick: () => void duplicateBlocks(editor, blocks()) },
    { title: words.copyBlockLink, group: words.actions, aliases: ['link', 'copy link'], icon: <span aria-hidden>🔗</span>, onItemClick: () => hooks.blockLink(first) },
    { title: words.moveTo, group: words.actions, aliases: ['move', 'move to', 'moveto'], icon: <span aria-hidden>↪</span>, onItemClick: () => hooks.move(first) },
    { title: words.comment, group: words.actions, aliases: ['comment'], icon: <span aria-hidden>💬</span>, onItemClick: () => hooks.comment(first) },
    { title: words.ai, group: words.actions, aliases: ['ai', 'ask ai'], icon: <span aria-hidden>✨</span>, onItemClick: () => hooks.ai(first) },
    { title: dictionary.drag_handle.delete_menuitem, group: words.actions, aliases: ['delete', 'remove'], icon: <span aria-hidden>🗑</span>, onItemClick: () => editor.removeBlocks(blocks().map((b) => b.id)) },
    ...recent,
    ...(['textColor', 'backgroundColor'] as const).flatMap((style) =>
      COLOURS.map((colour) => ({
        title: dictionary.color_picker.colors[colour],
        group: `${dictionary.drag_handle.colors_menuitem}: ${style === 'textColor' ? dictionary.color_picker.text_title : dictionary.color_picker.background_title}`,
        aliases: ['color', 'colour', colour, style === 'textColor' ? 'text' : 'background'],
        icon: <span aria-hidden className="colour-swatch" style={style === 'textColor' ? { color: COLORS_DEFAULT[colour]?.text } : { background: COLORS_DEFAULT[colour]?.background }}>A</span>,
        onItemClick: () => coloured(style, colour),
      })),
    ),
  ]
}
