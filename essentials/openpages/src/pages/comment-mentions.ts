import { useState } from 'react'
import { useShellContext, type Suggestion, type SuggestionSource } from '@openbase/app-sdk/ui'
import { addDays, datesFor, dateShown, localDay } from '../canvas/dates'
import { wordsFor } from '../canvas/words'
import { useFoundPages } from '../places'

type Linkable = { id: string; title: string }

const MENTION = '@'

export function commentMentions(query: string, pages: Linkable[], locale: string, today: string): Suggestion[] {
  const words = wordsFor(locale)
  const q = query.trim()
  const full = (date: string) => dateShown(date, '', 'full', today, locale, words)
  const fixed = [
    { label: words.today, date: today },
    { label: words.tomorrow, date: addDays(today, 1) },
    { label: words.yesterday, date: addDays(today, -1) },
    { label: words.nextWeek, date: addDays(today, 7) },
  ]
  const typed = datesFor(q, today, locale).filter((date) => !fixed.some((f) => f.date === date && f.label.toLowerCase().includes(q.toLowerCase())))
  const dates = [
    ...fixed.map((f) => ({ id: `date:${f.label}`, label: f.label, description: full(f.date), icon: 'calendar', insert: `${full(f.date)} ` })),
    ...typed.map((date) => {
      const shown = full(date)
      return { id: `date:${date}`, label: shown.toLowerCase().includes(q.toLowerCase()) ? shown : `${shown} · ${q}`, description: words.dates, icon: 'calendar', insert: `${shown} ` }
    }),
  ]
  const linked = pages.map((p) => {
    const title = p.title.replace(/[[\]]/g, '').trim() || words.untitled
    return { id: `page:${p.id}`, label: title, description: words.pages, icon: 'document', insert: `[${title}](/pages/${p.id}) ` }
  })
  return [...dates, ...linked]
}

export function useCommentMentions(page: string): { suggestions: SuggestionSource[]; onSuggest: (detail: { trigger: string; query: string }) => void } {
  const { locale } = useShellContext()
  const [query, setQuery] = useState('')
  const pages = useFoundPages(query).filter((p) => p.id !== page)
  return {
    suggestions: [{ trigger: MENTION, items: commentMentions(query, pages, locale, localDay(new Date())) }],
    onSuggest: ({ trigger, query: typed }) => {
      if (trigger === MENTION) setQuery(typed)
    },
  }
}
