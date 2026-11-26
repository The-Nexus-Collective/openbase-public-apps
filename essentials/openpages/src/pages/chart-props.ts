import { useClient } from '@openbase/app-sdk/react'
import { notify, saveFileDialog } from '@openbase/app-sdk/ui'
import app, { type ChartSpec, type DatabaseProperty } from '../../openbase.app'
import type { ChartData } from '../../server/chart'
import type { ChartCanvasProps, ChartSave } from '../canvas/chart'
import { fill, type Strings } from '../i18n'
import { numberText } from '../../shared/property-look'

export const CHART_NONE = '__none'
export const CHART_PEOPLE = ['person', 'createdBy', 'editedBy']
export const CHART_DATED = ['date', 'created', 'edited']

export function bucketLabel(key: string, step: ChartSpec['step'], locale: string): string {
  if (step === 'year') return key
  if (step === 'month') return new Date(`${key}-01T00:00:00Z`).toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' })
  return new Date(`${key}T00:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export function chartPeople(chart: ChartData | null | undefined): string[] {
  if (!chart) return []
  const ids = [...(chart.by && CHART_PEOPLE.includes(chart.by) ? chart.groups.map((g) => g.id) : []), ...(chart.stackedBy && CHART_PEOPLE.includes(chart.stackedBy) ? (chart.stacks ?? []).map((s) => s.id) : [])]
  return [...new Set(ids.filter((id) => id !== CHART_NONE))]
}

type Labels = { t: Strings; locale: string; personName: (id: string) => string }

function labelFor(prop: DatabaseProperty | undefined, type: string | null | undefined, spec: ChartSpec, key: { id: string; label: string }, l: Labels): string {
  if (!type) return l.t.chartAll
  if (key.id === CHART_NONE) return fill(l.t.noValue, { name: prop?.name ?? '' })
  if (type === 'checkbox') return key.id === 'true' ? l.t.yes : l.t.no
  if (CHART_PEOPLE.includes(type)) return l.personName(key.id)
  if (CHART_DATED.includes(type)) return bucketLabel(key.id, spec.step, l.locale)
  return key.label
}

export type ChartView = { props: ChartCanvasProps; label: (g: { id: string; label: string }) => string; textOf: (v: number) => string; measure: string }

export function chartView(chart: ChartData | null | undefined, spec: ChartSpec | null | undefined, properties: DatabaseProperty[], hex: Record<string, string>, l: Labels): ChartView {
  const prop = spec?.groupBy ? properties.find((p) => p.id === spec.groupBy) : undefined
  const stackProp = spec?.stackBy ? properties.find((p) => p.id === spec.stackBy) : undefined
  const of = spec?.of ? properties.find((p) => p.id === spec.of) : undefined
  const numbers = new Intl.NumberFormat(l.locale, { maximumFractionDigits: 2 })
  const textOf = (v: number) => (of && spec?.measure !== 'count' && (of.format || of.settings) ? numberText(v, { format: of.format, settings: { ...of.settings, show: undefined } }, l.locale) : numbers.format(v))
  const label = (g: { id: string; label: string }) => (spec ? labelFor(prop, chart?.by ?? null, spec, g, l) : g.label)
  const stackLabel = (g: { id: string; label: string }) => (spec ? labelFor(stackProp, chart?.stackedBy ?? null, spec, g, l) : g.label)
  const measure = spec ? (spec.measure === 'count' ? l.t.chartMeasure_count : `${l.t[`chartMeasure_${spec.measure}`]} · ${of?.name ?? ''}`) : ''
  const palette = spec?.palette ?? 'auto'
  const tone = palette !== 'auto' && palette !== 'colorful' ? (hex[palette] ?? null) : null
  const colorOf = (color: string | null) => tone ?? (palette === 'auto' && color ? (hex[color] ?? null) : null)
  const props: ChartCanvasProps = {
    kind: spec?.kind === 'number' || !spec ? 'column' : spec.kind,
    groups: (chart?.groups ?? []).map((g) => ({ label: label(g), value: g.value, text: textOf(g.value), color: colorOf(g.color), ...(g.parts ? { parts: g.parts, partTexts: g.parts.map(textOf) } : {}) })),
    labels: spec?.labels ?? false,
    legend: spec?.legend ?? true,
    series: measure,
    total: textOf(chart?.total ?? 0),
    totalLabel: l.t.chartTotal,
    empty: l.t.chartEmpty,
    grid: spec?.grid !== false,
    smooth: spec?.smooth === true,
    gradient: spec?.gradient === true,
    ...(spec?.xName ? { xName: spec.xName } : {}),
    ...(spec?.yName ? { yName: spec.yName } : {}),
    ...(palette === 'colorful' ? { colorful: true } : {}),
    ...(spec?.byValue ? { byValue: true } : {}),
    ...(chart?.stacks?.length ? { stacks: chart.stacks.map((s) => ({ label: stackLabel(s), color: palette === 'auto' && s.color ? (hex[s.color] ?? null) : null })) } : {}),
    exporting: { copy: l.t.chartCopy, png: l.t.chartSavePng, svg: l.t.chartSaveSvg, copied: l.t.chartCopied },
  }
  return { props, label, textOf, measure }
}

const bytesOf = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))

export function useSaveChart(t: Strings): (save: ChartSave, name: string) => Promise<void> {
  const client = useClient(app)
  return async (save, name) => {
    const safe = (name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || t.viewChart).slice(0, 100)
    const target = await saveFileDialog({ name: `${safe}.${save.format}`, title: t.chartSaveTitle })
    if (!target) return
    const bytes = bytesOf(save.data)
    await client.files.save(new Blob([bytes.buffer as ArrayBuffer], { type: save.format === 'svg' ? 'image/svg+xml' : 'image/png' }), target)
    void notify(t.chartSaved)
  }
}
