export type Count = { words: number; characters: number }

const WORD = /[\p{L}\p{N}]/u

export function countText(text: string): Count {
  const flat = text.replace(/\s+/g, ' ').trim()
  return { words: flat ? flat.split(' ').filter((w) => WORD.test(w)).length : 0, characters: [...flat].length }
}

export function plainOfMarkdown(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(details|summary)>/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/@\[([^\]]*)\]\(person:[^)]+\)/g, '$1')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_m, slug: string, label?: string) => label || slug)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/gm, '')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, '')
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, '')
    .replace(/[*~`|$]/g, '')
}

export const countMarkdown = (markdown: string): Count => countText(plainOfMarkdown(markdown))
