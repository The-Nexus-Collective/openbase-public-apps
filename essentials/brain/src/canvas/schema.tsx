import { BlockNoteSchema, defaultBlockSpecs, defaultInlineContentSpecs } from '@blocknote/core'
import { createReactInlineContentSpec } from '@blocknote/react'

export const PageMention = createReactInlineContentSpec(
  { type: 'pageMention', propSchema: { slug: { default: '' }, label: { default: '' } }, content: 'none' },
  {
    render: ({ inlineContent }) => (
      <span className="brain-mention" data-page={inlineContent.props.slug}>
        {inlineContent.props.label || inlineContent.props.slug}
      </span>
    ),
  },
)

const { audio: _audio, video: _video, ...blockSpecs } = defaultBlockSpecs

export const schema = BlockNoteSchema.create({
  blockSpecs,
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageMention: PageMention },
})

export const FRAGMENT = 'blocks'
