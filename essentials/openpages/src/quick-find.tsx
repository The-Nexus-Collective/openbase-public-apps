import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Command, Dialog, List, ListItem, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { PagesResult, TreeResult } from '../server/index'
import type { SearchHit } from '../server/search'
import { useStrings } from './i18n'

type Hit = { id: string; title: string; icon: string | null; meta?: string }

const SHOWN = 12
const WAIT_MS = 250

export function QuickFind() {
  const t = useStrings()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<Hit[]>([])
  const [titles, setTitles] = useState<TreeResult['nodes']>([])
  const [found, setFound] = useState<Hit[]>([])
  const loadRecent = useAction<PagesResult>(app, 'recent')
  const loadTree = useAction<TreeResult>(app, 'tree')
  const search = useAction<{ hits: SearchHit[] }>(app, 'search')

  useEffect(() => {
    if (!open) return
    setQuery('')
    setFound([])
    void loadRecent.run({}).then((res) => setRecent(res.pages), () => setRecent([]))
    void loadTree.run({}).then((res) => setTitles(res.nodes), () => setTitles([]))
  }, [open])

  const words = query.trim().toLowerCase()
  useEffect(() => {
    if (!open || words.length < 2) {
      setFound([])
      return
    }
    let live = true
    const timer = setTimeout(() => {
      void search.run({ query: words, limit: SHOWN }).then(
        (res) => live && setFound(res.hits.map((h) => ({ id: h.page, title: h.title, icon: null, meta: h.path.join(' / ') || undefined }))),
        () => live && setFound([]),
      )
    }, WAIT_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, words])

  const byTitle: Hit[] = words
    ? titles.filter((n) => (n.kind === 'page' || n.kind === 'database') && n.title.toLowerCase().includes(words)).map((n) => ({ id: n.id, title: n.title, icon: null }))
    : []
  const seen = new Set<string>()
  const hits = (words ? [...byTitle, ...found] : recent).filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true))).slice(0, SHOWN)

  const go = (id: string) => {
    setOpen(false)
    navigate(`/pages/${id}`)
  }

  return (
    <>
      <Command label={t.quickFind} shortcut="Mod+P" icon="search" group={t.pages} onRun={() => setOpen(true)} />
      <Dialog open={open} title={t.quickFind} description={t.quickFindHint} onClose={() => setOpen(false)}>
        <TextField label={t.searchPages} value={query} onChange={setQuery} />
        {hits.length ? (
          <List>
            {hits.map((h) => (
              <ListItem key={h.id} icon={h.icon ? undefined : 'document'} title={h.icon ? `${h.icon} ${h.title}` : h.title} subtitle={h.meta} onPress={() => go(h.id)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{words ? t.noResults : t.recentEmpty}</Text>
        )}
      </Dialog>
    </>
  )
}
