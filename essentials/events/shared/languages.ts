import type { DocNode, PageDoc } from './doc'
import type { LandingModel, PublicEvent, PublicTicket } from './render'
import type { Locale } from './strings'

export const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', de: 'Deutsch', pl: 'Polski', nb: 'Norsk bokmål' }
export type Translation = { source: string } & Partial<Record<Locale, string>>
export type PageCopy = {
  event: Pick<PublicEvent, 'title' | 'summary' | 'tagline' | 'language'>
  tickets: Pick<PublicTicket, 'name' | 'description' | 'price'>[]
  doc: PageDoc
}

export function preferredLanguage(preferences: readonly string[], available: readonly string[], fallback: string) {
  for (const preference of preferences) {
    const base = preference.toLowerCase().split(/[-_]/)[0]!
    const language = base === 'no' ? 'nb' : base
    if (available.includes(language)) return language
  }
  return fallback
}

/** One allowlist for extraction and display. Never rewrite links, styles, IDs, or the values submitted to the original form. */
function mapCopy<T extends PageCopy>(page: T, replace: (source: string) => string): T {
  function text(value: string) {
    const source = value.trim()
    return /\p{L}/u.test(source) ? value.replace(source, () => replace(source)) : value
  }
  function visit(node: DocNode): DocNode {
    if (typeof node === 'string') return text(node)
    if ('s' in node) return node.label ? { ...node, label: text(node.label) } : node
    const a = { ...node.a }
    for (const key of ['alt', 'title', 'aria-label']) if (a[key]) a[key] = text(a[key])
    return { ...node, ...(node.a && { a }), ...(node.k && { k: node.k.map(visit) }) }
  }
  const { event, tickets, doc } = page
  const { form } = doc
  return {
    ...page,
    event: { ...event, title: text(event.title), summary: event.summary && text(event.summary), tagline: event.tagline && text(event.tagline) },
    tickets: tickets.map(t => ({ ...t, name: text(t.name), description: t.description && text(t.description), price: t.price && text(t.price) })),
    doc: {
      ...doc,
      body: doc.body.map(visit),
      form: {
        ...form, title: form.title && text(form.title), submit: form.submit && text(form.submit), success: form.success && text(form.success),
        questions: form.questions.map(q => ({
          ...q, label: text(q.label), help: q.help && text(q.help),
          ...(q.options && { optionLabels: q.options.map(text) }),
        })),
      },
    },
  }
}

export function pageTexts(page: PageCopy): string[] {
  const sources = new Set<string>()
  mapCopy(page, source => {
    sources.add(source)
    return source
  })
  return [...sources]
}

export function localizedPage(page: LandingModel, language: string): LandingModel {
  if (language === page.event.language || !page.translations?.length) return page
  const translated = new Map(page.translations.map(row => [row.source, row[language as Locale]]))
  if (!page.translations.every(row => translated.get(row.source))) return page
  const result = mapCopy(page, source => translated.get(source) ?? source)
  result.event.language = language
  return result
}

export function currentRows(cache: { from: string; rows: Translation[] } | null | undefined, page: PageCopy): Translation[] {
  const saved = cache?.from === page.event.language ? cache.rows : []
  const dictionary = new Map(saved.map(row => [row.source, row]))
  return pageTexts(page).map(source => ({ source, ...dictionary.get(source) }))
}

export function translatedText(cache: { from: string; rows: Translation[] } | null | undefined, from: string, to: Locale, text: string) {
  return cache?.from === from ? cache.rows.find(row => row.source === text.trim())?.[to] ?? text : text
}
