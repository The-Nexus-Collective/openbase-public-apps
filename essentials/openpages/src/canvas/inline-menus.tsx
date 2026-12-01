import { filterSuggestionItems } from '@blocknote/core'
import type { DefaultReactSuggestionItem } from '@blocknote/react'
import type { Transaction } from 'prosemirror-state'
import { matching } from './pickers'
import type { PageEditor } from './schema'
import { EMOJI, type Words } from './words'
import type { EditorWords } from './words-editor'

const MOST_EMOJI = 24
const MOST_PAGES = 12
const MOST_GROUPS = 6

export type MenuPage = { id: string; slug: string; title: string; icon: string | null }
export type MenuGroup = { id: string; name: string }

export function afterSpace(tr: Transaction): boolean {
  const { $from, empty } = tr.selection
  if (!empty || !$from.parent.isTextblock) return false
  if ($from.parentOffset === 0) return true
  return /\s/.test($from.parent.textBetween($from.parentOffset - 1, $from.parentOffset, ' ', ' '))
}

export async function emojiItems(editor: PageEditor, query: string, words: EditorWords): Promise<DefaultReactSuggestionItem[]> {
  const wanted = query.trim().toLowerCase()
  const rank = (said: string) => {
    const names = said.split(' ')
    return names[0] === wanted ? 0 : names.includes(wanted) ? 1 : names.some((n) => n.startsWith(wanted)) ? 2 : 3
  }
  const found = wanted
    ? (await matching(wanted))
        .map((e, i) => ({ e, i, r: rank(e.words) }))
        .sort((a, b) => a.r - b.r || a.i - b.i)
        .map(({ e }) => ({ emoji: e.emoji, name: e.words.split(' ').slice(0, 4).join(' ') }))
    : EMOJI.map((emoji) => ({ emoji, name: emoji }))
  return found.slice(0, MOST_EMOJI).map((e) => ({
    title: e.name,
    group: words.emoji,
    icon: <span aria-hidden>{e.emoji}</span>,
    onItemClick: () => editor.insertInlineContent([e.emoji]),
  }))
}

function blankHere(editor: PageEditor) {
  const block = editor.getTextCursorPosition().block
  return block.type === 'paragraph' && Array.isArray(block.content) && block.content.every((c) => c.type === 'text' && !c.text.trim()) && !block.children.length ? block : null
}

export function placeBlock(editor: PageEditor, block: { type: 'pageLink' | 'subpage'; props: Record<string, string> }): string {
  const blank = blankHere(editor)
  const placed = blank ? editor.replaceBlocks([blank.id], [block as never]).insertedBlocks[0] : editor.insertBlocks([block as never], editor.getTextCursorPosition().block.id, 'after')[0]
  return placed!.id
}

export function linkPageItems(editor: PageEditor, query: string, pages: MenuPage[], words: Words, ed: EditorWords): DefaultReactSuggestionItem[] {
  return filterSuggestionItems(
    pages.map((page) => ({
      title: page.title || words.untitled,
      group: ed.linkPage,
      icon: <span aria-hidden>{page.icon || '📄'}</span>,
      onItemClick: () => void placeBlock(editor, { type: 'pageLink', props: { slug: page.slug, title: page.title } }),
    })),
    query,
  ).slice(0, MOST_PAGES)
}

export function plusItems(editor: PageEditor, query: string, pages: MenuPage[], words: Words, ed: EditorWords, newSubpage: (block: string, title: string) => void): DefaultReactSuggestionItem[] {
  const title = query.trim()
  return [
    {
      title: words.addSubpage,
      ...(title ? { subtext: title } : {}),
      group: words.newPageGroup,
      icon: <span aria-hidden>📄</span>,
      onItemClick: () => newSubpage(placeBlock(editor, { type: 'subpage', props: { title: title || words.untitled } }), title || words.untitled),
    },
    ...linkPageItems(editor, query, pages, words, ed),
  ]
}

export function bracketItems(editor: PageEditor, query: string, pages: MenuPage[], words: Words): DefaultReactSuggestionItem[] {
  return filterSuggestionItems(
    pages.map((page) => ({
      title: page.title || words.untitled,
      group: words.pages,
      icon: <span aria-hidden>{page.icon || '📄'}</span>,
      onItemClick: () => editor.insertInlineContent([{ type: 'pageMention', props: { slug: page.slug, label: page.title } }, ' ']),
    })),
    query,
  ).slice(0, MOST_PAGES)
}

export function groupItems(editor: PageEditor, query: string, groups: MenuGroup[], ed: EditorWords): (DefaultReactSuggestionItem & { group: string })[] {
  return filterSuggestionItems<DefaultReactSuggestionItem & { group: string }>(
    groups.map((group) => ({
      title: group.name,
      group: ed.groups,
      icon: <span aria-hidden>👥</span>,
      onItemClick: () => editor.insertInlineContent([{ type: 'groupMention', props: { id: group.id, label: group.name } }, ' ']),
    })),
    query,
  ).slice(0, MOST_GROUPS)
}
