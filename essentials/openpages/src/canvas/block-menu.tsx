import { useContext } from 'react'
import { SideMenuExtension } from '@blocknote/core/extensions'
import {
  DragHandleMenu,
  RemoveBlockItem,
  SideMenu,
  TableColumnHeaderItem,
  TableRowHeaderItem,
  useBlockNoteEditor,
  useComponentsContext,
  useDictionary,
  useExtensionState,
  usePortalElement,
} from '@blocknote/react'
import type { PartialBlock } from '@blocknote/core'
import { countText } from '../../shared/blocks/count'
import { turnShapes } from './actions'
import type { PageEditor } from './schema'
import type { TurnMore } from './turn-more'
import type { Words } from './words'
import { InlineContext } from './blocks'
import { BlockColours, fitTable, tableRoom } from './block-controls'
import { editorWordsFor, useEditorWords } from './words-editor'
import { useDatabaseBlockWords } from './words-databases'

type Hooks = { words: Words; onComment: (block: string) => void; onAi: (block: string) => void; onPage: (block: string, title: string, body: string) => void; onLink: (block: string) => void; onMove: (block: AnyBlock) => void; onSearch: (block: string) => void; suggest?: { label: string; run: () => void }; more?: TurnMore[]; skills?: SkillHooks; databaseMoves?: DatabaseMoves; lastEdit?: (block: string) => string | null; pageIn?: { label: string; run: (block: string, title: string, body: string) => void } }
type DatabaseMoves = { duplicate: (block: AnyBlock) => void; toTable: (block: AnyBlock) => void; duplicateLabel: string; tableLabel: string }
export type SavedSkill = { id: string; name: string; prompt: string }
type SkillHooks = { label: string; edit: string; none: string; list: () => SavedSkill[]; run: (block: AnyBlock, skill: SavedSkill) => void; manage: () => void }
export type AnyBlock = { id: string; type: string; props: Record<string, unknown>; content: unknown; children: AnyBlock[] }

const OWN_PAGE = new Set(['database', 'subpage'])

export const holdsPage = (block: AnyBlock): boolean => OWN_PAGE.has(block.type) || block.children.some(holdsPage)

export const copyOf = (block: AnyBlock): PartialBlock => {
  const children = block.children.filter((child) => !OWN_PAGE.has(child.type)).map(copyOf)
  return { type: block.type, props: block.props, content: block.content, children: block.type === 'column' && !children.length ? [{ type: 'paragraph' }] : children } as PartialBlock
}

function useBlock() {
  const editor = useBlockNoteEditor()
  return useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.block }) as AnyBlock | undefined
}

const SLASH_KEYS: Record<string, string> = { codeBlock: 'code_block', table: 'table', image: 'image', video: 'video', audio: 'audio', file: 'file', divider: 'divider' }

export function blockTypeName(editor: PageEditor, words: Words, block: AnyBlock, extra: { aiBlock: string } = editorWordsFor('en')): string {
  const shape = turnShapes(editor, words).find((s) => s.type === block.type && Object.entries(s.props).every(([k, v]) => block.props[k] === v))
  if (shape) return shape.name
  const own: Record<string, string> = {
    subpage: words.subpage,
    database: words.database,
    tableOfContents: words.tableOfContents,
    bookmark: words.bookmark,
    cloudFile: words.cloudFile,
    synced: words.synced,
    button: words.button,
    actionButton: words.button,
    equation: words.equation,
    embed: words.embed,
    aiBlock: extra.aiBlock,
    breadcrumb: words.breadcrumb,
    columnList: words.columns[0]!,
  }
  const slash = editor.dictionary.slash_menu as unknown as Record<string, { title: string } | undefined>
  return own[block.type] ?? slash[SLASH_KEYS[block.type] ?? block.type]?.title ?? block.type
}

export function blockCount(block: AnyBlock, words: Words): string {
  const { words: n, characters } = countText(textOf(block.content))
  return `${(n === 1 ? words.oneWord : words.wordCount).replace('{n}', String(n))}, ${(characters === 1 ? words.oneCharacter : words.characterCount).replace('{n}', String(characters))}`
}

function Head({ words, onSearch }: { words: Words; onSearch: (block: string) => void }) {
  const Components = useComponentsContext()!
  const editor = useBlockNoteEditor()
  const block = useBlock()
  const extra = useEditorWords()
  if (!block) return null
  return (
    <>
      {editor.isEditable ? (
        <Components.Generic.Menu.Item className="bn-menu-item block-menu-search" icon={<span aria-hidden>⌕</span>} onClick={() => onSearch(block.id)}>
          {words.searchActions}
        </Components.Generic.Menu.Item>
      ) : null}
      <Components.Generic.Menu.Label className="block-menu-type">{blockTypeName(editor as unknown as PageEditor, words, block, extra)}</Components.Generic.Menu.Label>
    </>
  )
}

function Foot({ words, lastEdit }: { words: Words; lastEdit?: (block: string) => string | null }) {
  const Components = useComponentsContext()!
  const block = useBlock()
  const edited = block && lastEdit ? lastEdit(block.id) : null
  if (!block || (!Array.isArray(block.content) && !edited)) return null
  return (
    <>
      <Components.Generic.Menu.Divider />
      {Array.isArray(block.content) ? <Components.Generic.Menu.Label className="block-menu-count">{blockCount(block, words)}</Components.Generic.Menu.Label> : null}
      {edited ? <Components.Generic.Menu.Label className="block-menu-edited">{edited}</Components.Generic.Menu.Label> : null}
    </>
  )
}

function TurnInto({ label, words, more }: { label: string; words: Words; more: TurnMore[] }) {
  const Components = useComponentsContext()!
  const editor = useBlockNoteEditor()
  const portal = usePortalElement()
  const block = useBlock()
  if (!block) return null
  const items = Array.isArray(block.content) ? turnShapes(editor as unknown as PageEditor, words) : []
  const extra = editor.isEditable ? more.filter((m) => m.applies(editor as unknown as PageEditor, block as never)) : []
  if (!items.length && !extra.length) return null
  return (
    <Components.Generic.Menu.Root position="right" sub portalElement={portal}>
      <Components.Generic.Menu.Trigger sub>
        <Components.Generic.Menu.Item className="bn-menu-item" subTrigger>
          {label}
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown">
        {items.map((item) => (
          <Components.Generic.Menu.Item
            key={`${item.type}-${JSON.stringify(item.props ?? {})}`}
            className="bn-menu-item"
            icon={item.icon}
            checked={block.type === item.type && Object.entries(item.props ?? {}).every(([k, v]) => block.props[k] === v)}
            onClick={() => editor.updateBlock(block.id, { type: item.type, props: item.props } as PartialBlock)}
          >
            {item.name}
          </Components.Generic.Menu.Item>
        ))}
        {extra.map((item) => (
          <Components.Generic.Menu.Item key={item.key} className="bn-menu-item" icon={item.icon} onClick={() => item.run(editor as unknown as PageEditor, [block as never])}>
            {item.name}
          </Components.Generic.Menu.Item>
        ))}
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  )
}

function Skills({ hooks }: { hooks: SkillHooks }) {
  const Components = useComponentsContext()!
  const editor = useBlockNoteEditor()
  const portal = usePortalElement()
  const block = useBlock()
  if (!block || !editor.isEditable) return null
  const list = hooks.list()
  return (
    <Components.Generic.Menu.Root position="right" sub portalElement={portal}>
      <Components.Generic.Menu.Trigger sub>
        <Components.Generic.Menu.Item className="bn-menu-item" subTrigger>
          {hooks.label}
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Trigger>
      <Components.Generic.Menu.Dropdown sub className="bn-menu-dropdown">
        {list.length ? null : <Components.Generic.Menu.Label>{hooks.none}</Components.Generic.Menu.Label>}
        {list.map((skill) => (
          <Components.Generic.Menu.Item key={skill.id} className="bn-menu-item" icon={<span aria-hidden>✨</span>} onClick={() => hooks.run(block, skill)}>
            {skill.name}
          </Components.Generic.Menu.Item>
        ))}
        <Components.Generic.Menu.Divider />
        <Components.Generic.Menu.Item className="bn-menu-item" icon={<span aria-hidden>✎</span>} onClick={hooks.manage}>
          {hooks.edit}
        </Components.Generic.Menu.Item>
      </Components.Generic.Menu.Dropdown>
    </Components.Generic.Menu.Root>
  )
}

function Action({ children, run, hidden }: { children: string; run: (block: AnyBlock) => void; hidden?: (block: AnyBlock) => boolean }) {
  const Components = useComponentsContext()!
  const block = useBlock()
  if (!block || hidden?.(block)) return null
  return (
    <Components.Generic.Menu.Item className="bn-menu-item" onClick={() => run(block)}>
      {children}
    </Components.Generic.Menu.Item>
  )
}

export function textOf(content: unknown): string {
  if (!Array.isArray(content)) return ''
  return content
    .map((item: { type?: string; text?: string; content?: unknown; props?: { label?: string } }) =>
      typeof item.text === 'string' ? item.text : item.type === 'link' ? textOf(item.content) : (item.props?.label ?? ''),
    )
    .join('')
}

function DatabaseTurns({ moves }: { moves?: DatabaseMoves }) {
  const editor = useBlockNoteEditor()
  const { databases } = useContext(InlineContext)
  const words = useDatabaseBlockWords()
  const isDatabase = (block: AnyBlock) => databases.some((d) => d.id === block.props.page)
  return (
    <>
      <Action hidden={(block) => block.type !== 'database' || !block.props.page} run={(block) => editor.updateBlock(block.id, { type: 'subpage' } as never)}>
        {words.turnIntoFullPageDatabase}
      </Action>
      <Action hidden={(block) => block.type !== 'subpage' || !isDatabase(block)} run={(block) => editor.updateBlock(block.id, { type: 'database' } as never)}>
        {words.turnIntoInlineDatabase}
      </Action>
      {moves && editor.isEditable ? (
        <>
          <Action hidden={(block) => block.type !== 'database' || !block.props.page} run={moves.duplicate}>
            {moves.duplicateLabel}
          </Action>
          <Action hidden={(block) => block.type !== 'database' || !block.props.page} run={moves.toTable}>
            {moves.tableLabel}
          </Action>
        </>
      ) : null}
    </>
  )
}

function BlockMenu({ words, onComment, onAi, onPage, onLink, onMove, onSearch, suggest, more, skills, databaseMoves, lastEdit, pageIn }: Hooks) {
  const editor = useBlockNoteEditor()
  const dictionary = useDictionary()
  const own = useEditorWords()
  return (
    <DragHandleMenu>
      <Head words={words} onSearch={onSearch} />
      <TurnInto label={words.turnInto} words={words} more={more ?? []} />
      <Action hidden={(block) => OWN_PAGE.has(block.type)} run={(block) => editor.insertBlocks([copyOf(block)], block.id, 'after')}>
        {words.duplicate}
      </Action>
      <Action
        hidden={(block) => !Array.isArray(block.content) || block.type === 'table'}
        run={(block) => onPage(block.id, textOf(block.content).replace(/\s+/g, ' ').trim().slice(0, 300), block.children.length ? editor.blocksToMarkdownLossy(block.children as never) : '')}
      >
        {words.turnIntoPage}
      </Action>
      {pageIn && editor.isEditable ? (
        <Action
          hidden={(block) => !Array.isArray(block.content) || block.type === 'table' || holdsPage(block)}
          run={(block) => pageIn.run(block.id, textOf(block.content).replace(/\s+/g, ' ').trim().slice(0, 300), block.children.length ? editor.blocksToMarkdownLossy(block.children as never) : '')}
        >
          {pageIn.label}
        </Action>
      ) : null}
      <DatabaseTurns moves={databaseMoves} />
      <Action run={(block) => onLink(block.id)}>{words.copyBlockLink}</Action>
      <Action hidden={holdsPage} run={onMove}>
        {words.moveTo}
      </Action>
      <Action run={(block) => onComment(block.id)}>{words.comment}</Action>
      <Action run={(block) => onAi(block.id)}>{words.ai}</Action>
      {skills ? <Skills hooks={skills} /> : null}
      {suggest ? <Action run={() => suggest.run()}>{suggest.label}</Action> : null}
      <BlockColours label={dictionary.drag_handle.colors_menuitem} words={own} />
      {editor.isEditable ? (
        <Action hidden={(block) => block.type !== 'table'} run={(block) => fitTable(editor as unknown as PageEditor, block.id, tableRoom(editor as unknown as PageEditor, block.id))}>
          {own.fitToWidth}
        </Action>
      ) : null}
      <TableRowHeaderItem>{dictionary.drag_handle.header_row_menuitem}</TableRowHeaderItem>
      <TableColumnHeaderItem>{dictionary.drag_handle.header_column_menuitem}</TableColumnHeaderItem>
      <RemoveBlockItem>{dictionary.drag_handle.delete_menuitem}</RemoveBlockItem>
      <Foot words={words} lastEdit={lastEdit} />
    </DragHandleMenu>
  )
}

export function blockSideMenu(hooks: Hooks) {
  const Menu = () => <BlockMenu {...hooks} />
  return function PageSideMenu() {
    return <SideMenu dragHandleMenu={Menu} />
  }
}
