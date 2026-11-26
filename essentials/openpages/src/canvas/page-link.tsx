import { useContext } from 'react'
import { InlineContext } from './blocks'
import { useWords } from './words'

type Props = { block: { id: string; props: { slug: string; title: string } } }

export function PageLinkBlock({ block }: Props) {
  const words = useWords()
  const { pages } = useContext(InlineContext)
  const page = pages.find((p) => p.slug === block.props.slug)
  return (
    <span className="page-link-block" contentEditable={false} data-page={block.props.slug} title={page ? undefined : words.pageGone}>
      <span className="page-link-icon" aria-hidden>
        {page?.icon || '📄'}
      </span>
      <span className="page-link-title">{page?.title || block.props.title || words.untitled}</span>
      <span className="page-link-arrow" aria-hidden>
        ↗
      </span>
    </span>
  )
}
