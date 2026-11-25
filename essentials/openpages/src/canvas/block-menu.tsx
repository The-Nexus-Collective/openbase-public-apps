import { SideMenuExtension } from '@blocknote/core/extensions'
import {
  BlockColorsItem,
  blockTypeSelectItems,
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
import { CALLOUT_EMOJI } from './schema'
import type { Words } from './words'

type Hooks = { words: Words; onComment: (block: string) => void; onAi: (block: string) => void; onPage: (block: string, title: string, body: string) => void; onLink: (block: string) => void; onMove: (block: AnyBlock) => void }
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

function TurnInto({ label, callout }: { label: string; callout: string }) {
  const Components = useComponentsContext()!
  const editor = useBlockNoteEditor()
  const portal = usePortalElement()
  const block = useBlock()
  if (!block || !Array.isArray(block.content)) return null
  const items = [
    ...blockTypeSelectItems(editor)
      .filter((item) => !(item.type === 'heading' && Number(item.props?.level) > 3))
      .map((item) => ({ ...item, icon: <item.icon size={16} /> })),
    { name: callout, type: 'callout', props: {}, icon: <span aria-hidden>{CALLOUT_EMOJI}</span> },
  ]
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

function BlockMenu({ words, onComment, onAi, onPage, onLink, onMove }: Hooks) {
  const editor = useBlockNoteEditor()
  const dictionary = useDictionary()
  return (
    <DragHandleMenu>
      <TurnInto label={words.turnInto} callout={words.callout} />
      <Action hidden={(block) => OWN_PAGE.has(block.type)} run={(block) => editor.insertBlocks([copyOf(block)], block.id, 'after')}>
        {words.duplicate}
      </Action>
      <Action
        hidden={(block) => !Array.isArray(block.content) || block.type === 'table'}
        run={(block) => onPage(block.id, textOf(block.content).replace(/\s+/g, ' ').trim().slice(0, 300), block.children.length ? editor.blocksToMarkdownLossy(block.children as never) : '')}
      >
        {words.turnIntoPage}
      </Action>
      <Action run={(block) => onLink(block.id)}>{words.copyBlockLink}</Action>
      <Action hidden={holdsPage} run={onMove}>
        {words.moveTo}
      </Action>
      <Action run={(block) => onComment(block.id)}>{words.comment}</Action>
      <Action run={(block) => onAi(block.id)}>{words.ai}</Action>
      <BlockColorsItem>{dictionary.drag_handle.colors_menuitem}</BlockColorsItem>
      <TableRowHeaderItem>{dictionary.drag_handle.header_row_menuitem}</TableRowHeaderItem>
      <TableColumnHeaderItem>{dictionary.drag_handle.header_column_menuitem}</TableColumnHeaderItem>
      <RemoveBlockItem>{dictionary.drag_handle.delete_menuitem}</RemoveBlockItem>
    </DragHandleMenu>
  )
}

export function blockSideMenu(hooks: Hooks) {
  const Menu = () => <BlockMenu {...hooks} />
  return function PageSideMenu() {
    return <SideMenu dragHandleMenu={Menu} />
  }
}
