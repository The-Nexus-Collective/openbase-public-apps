import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs, defaultStyleSpecs } from '@blocknote/core'
import { createReactBlockSpec, createReactInlineContentSpec } from '@blocknote/react'
import { useContext } from 'react'
import { codeBlock } from './code-block'
import { Bookmark, Breadcrumb, Callout, Contents, DatabaseBlock, InlineContext, LinkedViewBlock, SubpageBlock, SyncedBlock, TemplateButton } from './blocks'
import { PageLinkBlock } from './page-link'
import { startResize } from './columns'
import { CloudFileBlock } from './cloud-file'
import { EmbedBlock } from './embed'
import { imageBlock } from './image'
import { EquationBlock, InlineEquation as InlineEquationView, typedEquation } from './equations'
import { DateMention } from './date-mention'
import { LinkMentionView } from './link-mention'
import { suggestStyles } from './suggest'
import { tabsBlocks } from './tabs'
import { ActionButton } from './action-button'
import { HtmlEmbedBlock } from './html-embed'
import { pdfBlock } from './pdf-block'
import { AiBlock } from './ai-block'

export const PageMention = createReactInlineContentSpec(
  { type: 'pageMention', propSchema: { slug: { default: '' }, label: { default: '' } }, content: 'none' },
  {
    render: ({ inlineContent }) => <PageMentionView {...inlineContent.props} />,
  },
)

function PageMentionView({ slug, label }: { slug: string; label: string }) {
  const { pages } = useContext(InlineContext)
  const page = pages.find((p) => p.slug === slug)
  return (
    <span className="page-mention" data-page={slug}>
      {page?.title || label || slug}
    </span>
  )
}

export const GroupMention = createReactInlineContentSpec(
  { type: 'groupMention', propSchema: { id: { default: '' }, label: { default: '' } }, content: 'none' },
  { render: ({ inlineContent }) => <GroupMentionView {...inlineContent.props} /> },
)

function GroupMentionView({ id, label }: { id: string; label: string }) {
  const { groups } = useContext(InlineContext)
  return (
    <span className="group-mention" data-group={id}>
      @{groups?.find((g) => g.id === id)?.name || label}
    </span>
  )
}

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
  { type: 'callout', propSchema: { emoji: { default: CALLOUT_EMOJI }, iconImage: { default: '' } }, content: 'inline' },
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

const pageLink = createReactBlockSpec(
  { type: 'pageLink', propSchema: { slug: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <PageLinkBlock {...(props as unknown as Parameters<typeof PageLinkBlock>[0])} /> },
)

const synced = createReactBlockSpec(
  { type: 'synced', propSchema: { page: { default: '' }, block: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <SyncedBlock {...(props as unknown as Parameters<typeof SyncedBlock>[0])} /> },
)

const button = createReactBlockSpec(
  { type: 'button', propSchema: { label: { default: '' }, mode: { default: 'insert' }, template: { default: '' }, open: { default: 'true' } }, content: 'none' },
  { render: (props) => <TemplateButton {...(props as unknown as Parameters<typeof TemplateButton>[0])} /> },
)

const actionButton = createReactBlockSpec(
  {
    type: 'actionButton',
    propSchema: { label: { default: '' }, emoji: { default: '' }, color: { default: 'default' }, place: { default: 'below' }, template: { default: '' }, page: { default: '' }, url: { default: '' }, actions: { default: '' }, open: { default: 'true' } },
    content: 'none',
  },
  { render: (props) => <ActionButton {...(props as unknown as Parameters<typeof ActionButton>[0])} /> },
)

const htmlEmbed = createReactBlockSpec(
  { type: 'htmlEmbed', propSchema: { html: { default: '' }, height: { default: 240 } }, content: 'none' },
  { render: (props) => <HtmlEmbedBlock {...(props as unknown as Parameters<typeof HtmlEmbedBlock>[0])} /> },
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

const aiBlock = createReactBlockSpec(
  { type: 'aiBlock', propSchema: { prompt: { default: '' } }, content: 'none' },
  { render: (props) => <AiBlock {...(props as unknown as Parameters<typeof AiBlock>[0])} /> },
)

const embed = createReactBlockSpec(
  { type: 'embed', propSchema: { url: { default: '' }, height: { default: 0 } }, content: 'none' },
  { render: (props) => <EmbedBlock {...(props as unknown as Parameters<typeof EmbedBlock>[0])} /> },
)

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    image: imageBlock,
    codeBlock,
    callout: callout(),
    tableOfContents: contents(),
    bookmark: bookmark(),
    cloudFile: cloudFile(),
    breadcrumb: breadcrumb(),
    database: database(),
    linkedView: linkedView(),
    subpage: subpage(),
    pageLink: pageLink(),
    synced: synced(),
    button: button(),
    actionButton: actionButton(),
    htmlEmbed: htmlEmbed(),
    pdf: pdfBlock(),
    columnList: columnList(),
    column: column(),
    equation: equation(),
    embed: embed(),
    aiBlock: aiBlock(),
    ...tabsBlocks,
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageMention: PageMention, personMention: PersonMention, groupMention: GroupMention, inlineEquation: InlineEquation, dateMention: DateMention, linkMention: LinkMention },
  styleSpecs: { ...defaultStyleSpecs, ...suggestStyles },
})

export type PageEditor = typeof schema.BlockNoteEditor

export const FRAGMENT = 'blocks'
