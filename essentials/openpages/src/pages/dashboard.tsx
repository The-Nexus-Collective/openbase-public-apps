import { useState } from 'react'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Canvas, Checkbox, Dialog, EmptyState, List, ListItem, notify, Select, Stack, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import app, { CHART_KINDS, CHART_MEASURES, CHART_PALETTES, CHART_STEPS, type ChartSpec, type DashboardTile } from '../../openbase.app'
import { useCall } from '../call'
import type { QueryViewResult } from '../../server/index'
import type { DataSourcesResult } from '../../server/data-sources'
import type { DashboardCanvasProps, DashboardMessage, DashboardTileProps } from '../canvas/dashboard'
import type { Strings } from '../i18n'
import { errorText } from '../shared'
import { CHART_DATED, chartPeople, chartView, useSaveChart } from './chart-props'
import { aboutDatabases } from '../live-touches'

type Data = QueryViewResult
type Draft = { id: string | null; view: string; database: string | null; name: string; chart: Partial<ChartSpec>; width: number; height: number }
type Fields = { properties: { id: string; name: string; type: string }[] }

const SOURCES = ['table', 'board', 'list', 'gallery', 'calendar', 'timeline', 'chart', 'feed']
const GROUPABLE = ['select', 'status', 'multi', 'person', 'createdBy', 'editedBy', 'date', 'created', 'edited', 'checkbox', 'text', 'email', 'phone', 'place', 'url']
const MEASURABLE = ['number', 'formula', 'rollup']
const SIZES = [1, 2, 3, 4]
const MAX_TILES = 12

const stored = (tiles: DashboardTile[]) => tiles.map((x) => ({ id: x.id, view: x.view, ...(x.database ? { database: x.database } : {}), ...(x.name ? { name: x.name } : {}), chart: x.chart, width: x.width, height: x.height }))
const sourceKey = (database: string | null, view: string) => `${database ?? ''}|${view}`

export function DashboardLayout({ data, t, hex, writable, act, onOpenRow }: { data: Data; t: Strings; hex: Record<string, string>; writable: boolean; act: (call: () => Promise<unknown>, done?: string) => Promise<unknown>; onOpenRow: (id: string) => void }) {
  const { locale } = useShellContext()
  const setDashboard = useCall('setDashboard')
  const saveChart = useSaveChart(t)
  const [height, setHeight] = useState(320)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [opened, setOpened] = useState<{ tile: string; group: number } | null>(null)
  const tiles = data.tiles ?? []
  const saved = data.view.tiles ?? []
  const sources = data.views.filter((v) => SOURCES.includes(v.type))
  const others = useReadAction<DataSourcesResult>(app, 'dataSources', writable ? { database: data.database.id } : null, { collections: ['pages', 'views'], touches: (c) => c.collection === 'views' || c.record?.kind === 'database' || aboutDatabases([data.database.id])(c) })
  const choices = [...sources.map((v) => ({ value: sourceKey(null, v.id), label: v.name })), ...(others.data?.sources ?? []).flatMap((d) => d.views.filter((v) => SOURCES.includes(v.type)).map((v) => ({ value: sourceKey(d.id, v.id), label: `${d.title || t.untitled} · ${v.name}` })))]
  const fields = useReadAction<Fields>(app, 'databaseProperties', draft?.database ? { database: draft.database } : null, { collections: ['pages'], touches: (c) => c.id === draft?.database })
  const people = usePeople(app, { ids: [...new Set(tiles.flatMap((x) => chartPeople(x.data)))] })
  const views = tiles.map((x) => ({ tile: x, ...chartView(x.data, x.chart, x.properties ?? data.properties, hex, { t, locale, personName: people.name }) }))
  const nameOf = (v: (typeof views)[number]) => v.tile.name || v.tile.viewName || v.measure
  const save = (next: ReturnType<typeof stored>, done?: string) => act(() => setDashboard.run({ view: data.view.id, tiles: next }), done)

  const canvasTiles: DashboardTileProps[] = views.map((v) => ({
    id: v.tile.id,
    name: nameOf(v),
    width: v.tile.width,
    height: v.tile.height,
    ...(!v.tile.data ? { empty: t.dashboardMissingView } : v.tile.chart.kind === 'number' ? { figure: { value: v.textOf(v.tile.data.total), label: v.measure, hint: `${t.chartNumberOf}: ${new Intl.NumberFormat(locale).format(v.tile.rows)}` } } : { chart: v.props }),
  }))
  const props: DashboardCanvasProps = { tiles: canvasTiles, editable: writable, words: { edit: t.dashboardEditTile, resize: t.dashboardResize, move: t.dashboardMove, exporting: { copy: t.chartCopy, png: t.chartSavePng, svg: t.chartSaveSvg, copied: t.chartCopied } } }

  const onMessage = (m: DashboardMessage) => {
    if (typeof m.height === 'number') setHeight(Math.max(160, Math.min(4000, m.height + 4)))
    else if (m.open) setOpened(m.open)
    else if (m.edit) {
      const tile = saved.find((x) => x.id === m.edit)
      if (tile) setDraft({ id: tile.id, view: tile.view, database: tile.database ?? null, name: tile.name ?? '', chart: tile.chart, width: tile.width, height: tile.height })
    } else if (m.resize) {
      const r = m.resize
      void save(stored(saved.map((x) => (x.id === r.tile ? { ...x, width: r.width, height: r.height } : x))))
    } else if (m.move) {
      const from = saved.findIndex((x) => x.id === m.move!.tile)
      if (from < 0) return
      const next = [...saved]
      const [tile] = next.splice(from, 1)
      next.splice(m.move.to, 0, tile!)
      void save(stored(next))
    } else if (m.save) {
      const v = views.find((x) => x.tile.id === m.save!.tile)
      void saveChart(m.save.save, v ? nameOf(v) : data.view.name).catch((err: unknown) => void notify(errorText(err, t)))
    }
  }

  const add = () => {
    const first = sources[0]
    if (first) setDraft({ id: null, view: first.id, database: null, name: '', chart: { kind: 'column', measure: 'count' }, width: 2, height: 2 })
  }
  const commit = () => {
    if (!draft) return
    const tile = { ...(draft.id ? { id: draft.id } : {}), view: draft.view, ...(draft.database ? { database: draft.database } : {}), name: draft.name.trim(), chart: draft.chart, width: draft.width, height: draft.height }
    const next = draft.id ? stored(saved).map((x) => (x.id === draft.id ? tile : x)) : [...stored(saved), tile]
    setDraft(null)
    void save(next as ReturnType<typeof stored>, t.dashboardSaved)
  }
  const remove = () => {
    if (!draft?.id) return
    const id = draft.id
    setDraft(null)
    void save(stored(saved.filter((x) => x.id !== id)))
  }

  const open = opened ? views.find((v) => v.tile.id === opened.tile) : undefined
  const group = open?.tile.data?.groups[opened?.group ?? -1]
  const set = (patch: Partial<ChartSpec>) => draft && setDraft({ ...draft, chart: { ...draft.chart, ...patch } })
  const fieldsOfDraft = draft?.database ? (fields.data?.properties ?? []) : data.properties
  const groupable = fieldsOfDraft.filter((p) => GROUPABLE.includes(p.type))
  const measurable = fieldsOfDraft.filter((p) => MEASURABLE.includes(p.type))
  const spec = draft?.chart
  const number = spec?.kind === 'number'
  const by = spec?.groupBy ? fieldsOfDraft.find((p) => p.id === spec.groupBy) : undefined
  return (
    <Stack>
      {writable ? (
        <Stack direction="horizontal">
          <Button icon="plus" variant="ghost" disabled={!sources.length || saved.length >= MAX_TILES} onPress={add}>
            {t.dashboardAddTile}
          </Button>
        </Stack>
      ) : null}
      {!tiles.length ? (
        <EmptyState icon="chart" title={sources.length ? t.dashboardEmpty : t.dashboardNoViews} description={t.dashboardEmptyHint} />
      ) : (
        <Canvas<DashboardCanvasProps, DashboardMessage> entry="dashboard" height={height} label={data.view.name} props={props} onMessage={onMessage} />
      )}
      <Dialog open={!!group} title={open && group ? `${nameOf(open)} · ${open.label(group)} · ${open.textOf(group.value)}` : ''} onClose={() => setOpened(null)} actions={<Button onPress={() => setOpened(null)}>{t.close}</Button>}>
        {open && group ? (
          group.ids.length ? (
            <List>
              {group.ids.map((id) => {
                const row = open.tile.titles[id]
                return (
                  <ListItem
                    key={id}
                    icon="document"
                    title={row ? `${row.icon ? `${row.icon} ` : ''}${row.title || t.untitled}` : t.untitled}
                    onPress={() => {
                      setOpened(null)
                      onOpenRow(id)
                    }}
                  />
                )
              })}
            </List>
          ) : (
            <Text tone="muted">{t.noRows}</Text>
          )
        ) : null}
      </Dialog>
      <Dialog
        open={draft !== null}
        title={draft?.id ? t.dashboardEditTile : t.dashboardAddTile}
        onClose={() => setDraft(null)}
        actions={
          <>
            {draft?.id ? (
              <Button variant="danger" onPress={remove}>
                {t.dashboardRemoveTile}
              </Button>
            ) : null}
            <Button onPress={() => setDraft(null)}>{t.cancel}</Button>
            <Button variant="primary" onPress={commit}>
              {t.save}
            </Button>
          </>
        }
      >
        {draft && spec ? (
          <Stack gap="sm">
            <TextField label={t.dashboardTileName} value={draft.name} placeholder={choices.find((c) => c.value === sourceKey(draft.database, draft.view))?.label ?? ''} onChange={(name) => setDraft({ ...draft, name })} />
            <Select
              label={t.dashboardSource}
              searchable
              value={sourceKey(draft.database, draft.view)}
              options={choices}
              onChange={(key) => {
                const [database, view] = key.split('|')
                const moved = (database || null) !== draft.database
                setDraft({ ...draft, view: view ?? draft.view, database: database || null, ...(moved ? { chart: { kind: draft.chart.kind ?? 'column', measure: 'count' } } : {}) })
              }}
            />
            <Select label={t.chartKind} value={spec.kind ?? 'column'} options={CHART_KINDS.map((k) => ({ value: k, label: t[`chartKind_${k}`] }))} onChange={(kind) => set({ kind: kind as ChartSpec['kind'] })} />
            {others.data?.sources.length ? (
              <Text tone="muted" size="sm">
                {t.dashboardSourceHint}
              </Text>
            ) : null}
            {number ? null : <Select label={t.groupBy} value={spec.groupBy ?? ''} options={[{ value: '', label: t.chartNone }, ...groupable.map((p) => ({ value: p.id, label: p.name }))]} onChange={(groupBy) => set({ groupBy: groupBy || null, ...(groupBy && groupBy === spec.stackBy ? { stackBy: null } : {}) })} />}
            {by && CHART_DATED.includes(by.type) && !number ? <Select label={t.chartStep} value={spec.step ?? 'month'} options={CHART_STEPS.map((s) => ({ value: s, label: t[`chartStep_${s}`] }))} onChange={(step) => set({ step: step as ChartSpec['step'] })} /> : null}
            {!number && spec.kind !== 'donut' && spec.groupBy ? <Select label={t.chartStackBy} value={spec.stackBy ?? ''} options={[{ value: '', label: t.chartNone }, ...groupable.filter((p) => p.id !== spec.groupBy).map((p) => ({ value: p.id, label: p.name }))]} onChange={(stackBy) => set({ stackBy: stackBy || null })} /> : null}
            <Select
              label={t.chartMeasure}
              value={spec.measure ?? 'count'}
              options={CHART_MEASURES.filter((m) => m === 'count' || measurable.length).map((m) => ({ value: m, label: t[`chartMeasure_${m}`] }))}
              onChange={(m) => set(m === 'count' ? { measure: 'count', of: null } : { measure: m as ChartSpec['measure'], of: spec.of ?? measurable[0]?.id ?? null })}
            />
            {spec.measure && spec.measure !== 'count' ? <Select label={t.chartOf} value={spec.of ?? undefined} options={measurable.map((p) => ({ value: p.id, label: p.name }))} onChange={(of) => set({ of })} /> : null}
            {number ? null : (
              <>
                <Select label={t.chartPalette} value={spec.palette ?? 'auto'} options={CHART_PALETTES.map((c) => ({ value: c, label: c === 'auto' || c === 'colorful' ? t[`chartPalette_${c}`] : t[`color_${c}`] }))} onChange={(palette) => set({ palette: palette as ChartSpec['palette'] })} />
                <Checkbox label={t.chartByValue} checked={spec.byValue === true} onChange={(byValue) => set({ byValue })} />
                <Checkbox label={t.chartLegend} checked={spec.legend !== false} onChange={(legend) => set({ legend })} />
                <Checkbox label={t.chartLabels} checked={spec.labels === true} onChange={(labels) => set({ labels })} />
              </>
            )}
            <Stack direction="horizontal">
              <Select label={t.dashboardWidth} value={String(draft.width)} options={SIZES.map((n) => ({ value: String(n), label: new Intl.NumberFormat(locale).format(n) }))} onChange={(w) => setDraft({ ...draft, width: Number(w) })} />
              <Select label={t.dashboardHeight} value={String(draft.height)} options={SIZES.map((n) => ({ value: String(n), label: new Intl.NumberFormat(locale).format(n) }))} onChange={(h) => setDraft({ ...draft, height: Number(h) })} />
            </Stack>
          </Stack>
        ) : null}
      </Dialog>
    </Stack>
  )
}
