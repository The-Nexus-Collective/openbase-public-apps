import { useEffect, useState } from 'react'
import { useAction, usePeople } from '@openbase/app-sdk/react'
import { Button, Command, Dialog, Filter, FilterBar, Heading, List, ListItem, Pane, Section, Split, Stack, Text, Toggle, useNavigate, type FilterValue } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { PagesResult, TreeResult } from '../server/index'
import type { SearchHit } from '../server/search'
import { useDate, useStrings } from './i18n'
import { groupHits, sinceOf, type DateSpan } from './library'

type Hit = { id: string; title: string; icon: string | null; meta?: string; excerpt?: string; updatedAt?: string; by?: string | null }
type Preview = { id: string; markdown: string }

const SHOWN = 20
const WAIT_MS = 250
const PREVIEW_CHARS = 1_500
const SPANS: DateSpan[] = ['today', 'week', 'month', 'year']

const SORTS = ['best', 'edited', 'created'] as const
type Sort = (typeof SORTS)[number]
type Range = { from?: string; to?: string }

const text = (v: FilterValue | undefined) => (typeof v === 'string' ? v : '')
const rangeOf = (v: FilterValue | undefined): Range => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const endOfDay = (day: string) => new Date(`${day}T23:59:59.999`).toISOString()
const startOfDay = (day: string) => new Date(`${day}T00:00:00`).toISOString()

export function QuickFind({ ask = 0 }: { ask?: number }) {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const people = usePeople(app)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [titleOnly, setTitleOnly] = useState(false)
  const [by, setBy] = useState('')
  const [within, setWithin] = useState('')
  const [span, setSpan] = useState('')
  const [range, setRange] = useState<Range>({})
  const [sort, setSort] = useState<Sort>('best')
  const [previewing, setPreviewing] = useState(false)
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [recent, setRecent] = useState<Hit[]>([])
  const [places, setPlaces] = useState<TreeResult['nodes']>([])
  const [found, setFound] = useState<Hit[]>([])
  const loadRecent = useAction<PagesResult>(app, 'recent')
  const loadTree = useAction<TreeResult>(app, 'tree')
  const search = useAction<{ hits: SearchHit[] }>(app, 'search')
  const read = useAction<{ markdown: string }>(app, 'readPage')

  useEffect(() => {
    if (ask) setOpen(true)
  }, [ask])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setFound([])
    setHighlighted(null)
    void loadRecent.run({}).then((res) => setRecent(res.pages), () => setRecent([]))
    void loadTree.run({}).then((res) => setPlaces(res.nodes), () => setPlaces([]))
  }, [open])

  const words = query.trim()
  const filtered = titleOnly || by !== '' || within !== '' || span !== '' || Boolean(range.from || range.to) || sort !== 'best' || words.includes('"')
  useEffect(() => {
    if (!open || words.length < 2) {
      setFound([])
      return
    }
    let live = true
    const timer = setTimeout(() => {
      const spanned = SPANS.find((s) => s === span)
      const input = {
        query: words,
        limit: SHOWN,
        ...(titleOnly ? { titleOnly: true } : {}),
        ...(by ? { by } : {}),
        ...(within ? { within } : {}),
        ...(spanned ? { since: sinceOf(spanned, new Date()) } : {}),
        ...(range.from ? { since: startOfDay(range.from) } : {}),
        ...(range.to ? { until: endOfDay(range.to) } : {}),
        ...(sort !== 'best' ? { sort } : {}),
      }
      void search.run(input).then(
        (res) => live && setFound(res.hits.map((h) => ({ id: h.page, title: h.title, icon: h.icon, meta: h.path.join(' / ') || undefined, excerpt: h.excerpt, updatedAt: h.updatedAt, by: h.by }))),
        () => live && setFound([]),
      )
    }, WAIT_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, words, titleOnly, by, within, span, range.from, range.to, sort])

  useEffect(() => {
    if (!highlighted) {
      setPreview(null)
      return
    }
    let live = true
    void read.run({ page: highlighted }).then(
      (res) => live && setPreview({ id: highlighted, markdown: res.markdown.slice(0, PREVIEW_CHARS) }),
      () => live && setPreview(null),
    )
    return () => {
      live = false
    }
  }, [highlighted])

  const lowered = words.toLowerCase()
  const byTitle: Hit[] =
    lowered && !filtered
      ? places.filter((n) => (n.kind === 'page' || n.kind === 'database') && n.title.toLowerCase().includes(lowered)).map((n) => ({ id: n.id, title: n.title, icon: n.icon }))
      : []
  const seen = new Set<string>()
  const hits = (lowered ? [...byTitle, ...found] : recent).filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true))).slice(0, SHOWN)
  const dated = hits.filter((h): h is Hit & { updatedAt: string } => typeof h.updatedAt === 'string')
  const groups = lowered ? [...(byTitle.length ? [{ title: t.pages, hits: hits.filter((h) => !h.updatedAt) }] : []), ...groupHits(dated, new Date()).map((g) => ({ title: t[`group_${g.group}`], hits: g.hits }))] : [{ title: t.recentlyVisited, hits }]
  const shown = hits.find((h) => h.id === highlighted) ?? null

  const go = (id: string) => {
    setOpen(false)
    navigate(`/pages/${id}`)
  }
  const press = (id: string) => (previewing ? setHighlighted(id) : go(id))

  const results = hits.length ? (
    groups
      .filter((g) => g.hits.length)
      .map((g) => (
        <Section key={g.title} title={g.title}>
          <List>
            {g.hits.map((h) => (
              <ListItem
                key={h.id}
                icon={h.icon ? undefined : 'document'}
                title={h.icon ? `${h.icon} ${h.title}` : h.title}
                subtitle={h.meta}
                meta={h.updatedAt ? date(h.updatedAt) : undefined}
                selected={previewing && h.id === highlighted}
                onPress={() => press(h.id)}
              />
            ))}
          </List>
        </Section>
      ))
  ) : (
    <Text tone="muted">{words ? t.noResults : t.recentEmpty}</Text>
  )

  return (
    <>
      <Command label={t.quickFind} shortcut="Mod+P" icon="search" group={t.pages} onRun={() => setOpen(true)} />
      <Dialog open={open} title={t.quickFind} description={t.quickFindHint} size={previewing ? 'xl' : 'lg'} onClose={() => setOpen(false)}>
        <FilterBar
          search={query}
          searchPlaceholder={t.searchPages}
          onSearchChange={setQuery}
          onClear={() => {
            setTitleOnly(false)
            setBy('')
            setWithin('')
            setSpan('')
            setRange({})
            setSort('best')
          }}
          actions={
            <Stack direction="horizontal" gap="sm">
              <Toggle label={t.titleOnly} pressed={titleOnly} onChange={setTitleOnly} />
              <Toggle label={t.showPreview} icon="layout" pressed={previewing} onChange={setPreviewing} />
            </Stack>
          }
        >
          <Filter id="by" label={t.createdBy} kind="person" value={by} onChange={(v) => setBy(text(v))} />
          <Filter
            id="in"
            label={t.searchIn}
            searchable
            value={within}
            options={places.filter((n) => n.kind !== 'database').map((n) => ({ value: n.id, label: n.title, icon: n.kind === 'space' ? 'folder' : 'document' }))}
            onChange={(v) => setWithin(text(v))}
          />
          <Filter id="date" label={t.searchDate} value={span} options={SPANS.map((s) => ({ value: s, label: t[`date_${s}`] }))} onChange={(v) => setSpan(text(v))} />
          <Filter id="range" label={t.searchRange} kind="date-range" value={range} onChange={(v) => setRange(rangeOf(v))} />
          <Filter id="sort" label={t.searchSort} value={sort === 'best' ? '' : sort} options={SORTS.map((s) => ({ value: s, label: t[`searchSort_${s}`] }))} onChange={(v) => setSort(SORTS.find((s) => s === text(v)) ?? 'best')} />
        </FilterBar>
        {previewing ? (
          <Split sizes={[50, 50]}>
            <Pane label={t.quickFind}>{results}</Pane>
            <Pane label={t.showPreview}>
              {shown ? (
                <Stack gap="sm">
                  <Heading level={3}>{shown.icon ? `${shown.icon} ${shown.title}` : shown.title}</Heading>
                  {shown.meta ? <Text tone="muted">{shown.meta}</Text> : null}
                  {shown.by ? <Text tone="muted">{`${t.createdBy}: ${people.name(shown.by)}`}</Text> : null}
                  <Text>{preview?.id === shown.id ? preview.markdown : (shown.excerpt ?? '')}</Text>
                  <Button variant="primary" onPress={() => go(shown.id)}>
                    {t.openResult}
                  </Button>
                </Stack>
              ) : (
                <Text tone="muted">{t.noPreview}</Text>
              )}
            </Pane>
          </Split>
        ) : (
          results
        )}
      </Dialog>
    </>
  )
}
