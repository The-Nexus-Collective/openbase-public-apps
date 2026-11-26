import { useEffect } from 'react'

export type PageInMessage = { type: 'blockToPageIn'; block: string; title: string; body: string }
export type PageInProps = { pageInLink?: { block: string; slug: string; title: string; at: number } | null }

type LinkEditor = {
  isEditable: boolean
  getBlock(id: string): { id: string } | undefined
  replaceBlocks(remove: { id: string }[], insert: unknown[]): unknown
}

export function placePageLink(editor: LinkEditor, link: NonNullable<PageInProps['pageInLink']>): boolean {
  const block = editor.getBlock(link.block)
  if (!block || !editor.isEditable) return false
  editor.replaceBlocks([block], [{ type: 'pageLink', props: { slug: link.slug, title: link.title } }])
  return true
}

export function usePageIn(editor: LinkEditor, props: PageInProps | undefined) {
  const link = props?.pageInLink ?? null
  useEffect(() => {
    if (link) placePageLink(editor, link)
  }, [editor, link?.at])
}
