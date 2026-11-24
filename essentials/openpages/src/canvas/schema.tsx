import { BlockNoteSchema, createCodeBlockSpec, defaultBlockSpecs, defaultInlineContentSpecs } from '@blocknote/core'
import { codeBlockOptions } from '@blocknote/code-block'
import { createReactBlockSpec, createReactInlineContentSpec } from '@blocknote/react'
import { Bookmark, Callout, Contents, DatabaseBlock } from './blocks'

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

export const CALLOUT_EMOJI = '💡'

const callout = createReactBlockSpec(
  { type: 'callout', propSchema: { emoji: { default: CALLOUT_EMOJI } }, content: 'inline' },
  { render: (props) => <Callout {...(props as unknown as Parameters<typeof Callout>[0])} /> },
)

const contents = createReactBlockSpec(
  { type: 'tableOfContents', propSchema: {}, content: 'none' },
  { render: (props) => <Contents {...(props as unknown as Parameters<typeof Contents>[0])} /> },
)

const bookmark = createReactBlockSpec(
  { type: 'bookmark', propSchema: { url: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <Bookmark {...(props as unknown as Parameters<typeof Bookmark>[0])} /> },
)

const database = createReactBlockSpec(
  { type: 'database', propSchema: { page: { default: '' }, title: { default: '' } }, content: 'none' },
  { render: (props) => <DatabaseBlock {...(props as unknown as Parameters<typeof DatabaseBlock>[0])} /> },
)

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    codeBlock: createCodeBlockSpec(codeBlockOptions),
    callout: callout(),
    tableOfContents: contents(),
    bookmark: bookmark(),
    database: database(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageMention: PageMention, personMention: PersonMention },
})

export type PageEditor = typeof schema.BlockNoteEditor

export const FRAGMENT = 'blocks'
