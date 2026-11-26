import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs, defaultStyleSpecs } from '@blocknote/core'
import { createReactBlockSpec, createReactInlineContentSpec } from '@blocknote/react'
import { codeBlock } from './code-block'
import { Bookmark, Breadcrumb, Callout, Contents, DatabaseBlock, LinkedViewBlock, SubpageBlock, SyncedBlock, TemplateButton } from './blocks'
import { startResize } from './columns'
import { CloudFileBlock } from './cloud-file'
import { EmbedBlock } from './embed'
import { EquationBlock, InlineEquation as InlineEquationView, typedEquation } from './equations'
import { DateMention } from './date-mention'
import { LinkMentionView } from './link-mention'
import { suggestStyles } from './suggest'
import { tabsBlocks } from './tabs'

export const PageMention = createReactInlineContentSpec(
  { type: 'pageMention', propSchema: { slug: { default: '' }, label: { default: '' } }, content: 'none' },
  {
    render: ({ inlineContent }) => (
      <span className="page-mention" data-page={inlineContent.props.slug}>
        {inlineContent.props.label || inlineContent.props.slug}
      </span>
    ),
  },
)

export const PersonMention = createReactInlineContentSpec(
  { type: 'personMention', propSchema: { id: { default: '' }, label: { default: '' } }, content: 'none' },
  {
    render: ({ inlineContent }) => (
      <span className="person-mention" data-person={inlineContent.props.id}>
        @{inlineContent.props.label}
      </span>
    ),
  },
)

export const LinkMention = createReactInlineContentSpec(
  { type: 'linkMention', propSchema: { url: { default: '' }, label: { default: '' }, icon: { default: '' } }, content: 'none' },
  { render: ({ inlineContent }) => <LinkMentionView {...inlineContent.props} /> },
)

export const InlineEquation = createReactInlineContentSpec(
  { type: 'inlineEquation', propSchema: {}, content: 'plain' },
  { meta: { code: true, hasPreview: true }, render: (props) => <InlineEquationView {...(props as unknown as Parameters<typeof InlineEquationView>[0])} /> },
  [typedEquation],
)

export const CALLOUT_EMOJI = '💡'

const callout = createReactBlockSpec(
  { type: 'callout', propSchema: { emoji: { default: CALLOUT_EMOJI } }, content: 'inline' },
  { render: (props) => <Callout {...(props as unknown as Parameters<typeof Callout>[0])} /> },
)

const contents = createReactBlockSpec(
  { type: 'tableOfContents', propSchema: {}, content: 'none' },
  { render: (props) => <Contents {...(props as unknown as Parameters<typeof Contents>[0])} /> },
)

const breadcrumb = createReactBlockSpec({ type: 'breadcrumb', propSchema: {}, content: 'none' }, { render: () => <Breadcrumb /> })

const bookmark = createReactBlockSpec(
  { type: 'bookmark', propSchema: { url: { default: '' }, title: { default: '' }, description: { default: '' }, site: { default: '' }, icon: { default: '' }, image: { default: '' } }, content: 'none' },
  { render: (props) => <Bookmark {...(props as unknown as Parameters<typeof Bookmark>[0])} /> },
)

const cloudFile = createReactBlockSpec(
  {
    type: 'cloudFile',
    propSchema: { url: { default: '' }, connector: { default: '' }, name: { default: '' }, kind: { default: 'file' }, mediaType: { default: '' }, owner: { default: '' }, modified: { default: '' } },
    content: 'none',
  },
  { render: (props) => <CloudFileBlock {...(props as unknown as Parameters<typeof CloudFileBlock>[0])} /> },
)

const database = createReactBlockSpec(
  { type: 'database', propSchema: { page: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <DatabaseBlock {...(props as unknown as Parameters<typeof DatabaseBlock>[0])} /> },
)

const linkedView = createReactBlockSpec(
  { type: 'linkedView', propSchema: { page: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <LinkedViewBlock {...(props as unknown as Parameters<typeof LinkedViewBlock>[0])} /> },
)

const subpage = createReactBlockSpec(
  { type: 'subpage', propSchema: { page: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <SubpageBlock {...(props as unknown as Parameters<typeof SubpageBlock>[0])} /> },
)

const synced = createReactBlockSpec(
  { type: 'synced', propSchema: { page: { default: '' }, block: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <SyncedBlock {...(props as unknown as Parameters<typeof SyncedBlock>[0])} /> },
)

const button = createReactBlockSpec(
  { type: 'button', propSchema: { label: { default: '' }, mode: { default: 'insert' }, template: { default: '' }, open: { default: 'true' } }, content: 'none' },
  { render: (props) => <TemplateButton {...(props as unknown as Parameters<typeof TemplateButton>[0])} /> },
)

const columnList = createReactBlockSpec(
  { type: 'columnList', propSchema: {}, content: 'none', layoutOnly: true, children: { allow: ['column'], min: 2 } },
  { renderFrame: ({ slotRef }) => <div className="column-list" ref={slotRef} /> },
)

const column = createReactBlockSpec(
  { type: 'column', propSchema: { width: { default: 1 } }, content: 'none', layoutOnly: true, placeable: 'namedOnly', children: { exclude: ['columnList'] } },
  {
    renderFrame: ({ block, editor, slotRef }) => (
      <div className="column" style={{ flexGrow: block.props.width }}>
        <div className="column-body" ref={slotRef} />
        <span className="column-resize" contentEditable={false} onPointerDown={(event) => startResize(event, editor, block.id)} />
      </div>
    ),
  },
)

const equation = createReactBlockSpec(
  { type: 'equation', propSchema: {}, content: 'plain' },
  { meta: { code: true, hasPreview: true }, render: (props) => <EquationBlock {...(props as unknown as Parameters<typeof EquationBlock>[0])} /> },
)

const embed = createReactBlockSpec(
  { type: 'embed', propSchema: { url: { default: '' }, height: { default: 0 } }, content: 'none' },
  { render: (props) => <EmbedBlock {...(props as unknown as Parameters<typeof EmbedBlock>[0])} /> },
)

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    codeBlock,
    callout: callout(),
    tableOfContents: contents(),
    bookmark: bookmark(),
    cloudFile: cloudFile(),
    breadcrumb: breadcrumb(),
    database: database(),
    linkedView: linkedView(),
    subpage: subpage(),
    synced: synced(),
    button: button(),
    columnList: columnList(),
    column: column(),
    equation: equation(),
    embed: embed(),
    ...tabsBlocks,
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageMention: PageMention, personMention: PersonMention, inlineEquation: InlineEquation, dateMention: DateMention, linkMention: LinkMention },
  styleSpecs: { ...defaultStyleSpecs, ...suggestStyles },
})

export type PageEditor = typeof schema.BlockNoteEditor

export const FRAGMENT = 'blocks'
