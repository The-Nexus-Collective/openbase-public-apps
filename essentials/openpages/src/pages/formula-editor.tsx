import { useMemo, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, List, ListItem, Section, Stack, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import app, { type DatabaseProperty } from '../../openbase.app'
import { FORMULA_FUNCTIONS } from '../../server/formula'
import { fill, useStrings, type Strings } from '../i18n'
import { errorText } from '../shared'
import { formulaProblemText } from '../../shared/formula-words'
import { previewFormula, type PreviewRow } from './formula-preview'

type Entry = { key: string; title: string; about: string; example?: string; insert: string }

const quoted = (name: string) => `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

function takes(t: Strings, min: number, max: number): string {
  if (min !== max) return fill(t.formulaTakesRange, { min, max })
  if (min === 0) return t.formulaTakesNone
  return min === 1 ? t.formulaTakesOne : fill(t.formulaTakes, { count: min })
}

function aiError(err: unknown, t: Strings): string {
  const issues = err && typeof err === 'object' && Array.isArray((err as { issues?: unknown }).issues) ? ((err as { issues: unknown[] }).issues) : []
  if (issues.includes('ai_unclear')) return t.formulaAiUnclear
  if (issues.includes('ai_limit')) return t.formulaAiLimit
  return errorText(err, t)
}

export function FormulaEditor({ database, property, name, properties, row, value, onChange, autoFocus }: { database: string; property: string | null; name: string; properties: DatabaseProperty[]; row: PreviewRow | null; value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  const t = useStrings()
  const { locale } = useShellContext()
  const ask = useAction<{ formula?: string; explanation?: string }>(app, 'formulaWithAi')
  const [search, setSearch] = useState('')
  const [request, setRequest] = useState('')
  const [before, setBefore] = useState<string | null>(null)
  const [explanation, setExplanation] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const preview = useMemo(() => previewFormula(properties, { id: property, name }, value, row), [properties, property, name, value, row])
  const typeLabel = (type: string) => (t[`propType_${type}` as keyof Strings] as string | undefined) ?? type
  const groups: { title: string; entries: Entry[] }[] = [
    {
      title: t.formulaPropertiesHeading,
      entries: [{ id: 'title', name: t.title, type: 'text' }, ...properties.filter((p) => p.id !== property)].map((p) => ({ key: `p:${p.id}`, title: p.name, about: fill(t.formulaPropertyAbout, { name: p.name, type: typeLabel(p.type) }), insert: `prop(${quoted(p.id === 'title' ? 'Title' : p.name)})` })),
    },
    { title: t.formulaBuiltinsHeading, entries: Object.entries(t.formulaBuiltins).map(([op, b]) => ({ key: `b:${op}`, title: op, about: b.about, example: b.example, insert: op })) },
    {
      title: t.formulaFunctionsHeading,
      entries: FORMULA_FUNCTIONS.map((fn) => {
        const known = t.formulaFunctions[fn.name]
        return { key: `f:${fn.name}`, title: `${fn.name}()`, about: known?.about ?? takes(t, fn.min, fn.max), example: known?.example, insert: `${fn.name}(` }
      }),
    },
  ]
  const needle = search.trim().toLowerCase()
  const shown = groups.map((g) => ({ ...g, entries: needle ? g.entries.filter((e) => e.title.toLowerCase().includes(needle) || e.about.toLowerCase().includes(needle)) : g.entries })).filter((g) => g.entries.length)
  const insert = (text: string) => onChange(!value || /[\s(,]$/.test(value) ? `${value}${text}` : `${value} ${text}`)
  const shownValue = (v: string | number | boolean | null) => (v === null || v === '' ? t.formulaEmptyResult : v === true ? '✓' : v === false ? '✗' : typeof v === 'number' ? v.toLocaleString(locale) : v)
  const askAi = async (mode: 'write' | 'explain') => {
    setFailed(null)
    try {
      const answer = await ask.run({ database, ...(property ? { property } : {}), mode, ...(mode === 'write' ? { request: request.trim() } : {}), ...(value.trim() ? { formula: value.trim() } : {}), language: locale })
      if (answer.formula !== undefined) {
        setBefore(value)
        setExplanation(null)
        onChange(answer.formula)
      }
      if (answer.explanation !== undefined) setExplanation(answer.explanation)
    } catch (err) {
      setFailed(aiError(err, t))
    }
  }
  return (
    <Stack gap="md">
      <TextField label={t.formula} multiline autoFocus={autoFocus} value={value} onChange={onChange} />
      {preview && 'error' in preview ? <Banner tone="danger" title={t.formulaHasError}>{preview.problem ? formulaProblemText(t, preview.problem) : preview.error}</Banner> : null}
      {preview && 'value' in preview ? (
        <Stack gap="xs">
          <Text size="sm" tone="muted">{fill(t.formulaResultFor, { title: preview.row || t.untitled })}</Text>
          <Text weight="medium">{shownValue(preview.value)}</Text>
        </Stack>
      ) : null}
      {preview && 'row' in preview && preview.row === null ? <Text size="sm" tone="muted">{t.formulaNoRow}</Text> : null}
      <Stack gap="sm">
        <TextField label={t.formulaAskAi} placeholder={t.formulaAskAiHint} value={request} onChange={setRequest} />
        <Stack direction="horizontal" gap="sm" wrap>
          <Button icon="sparkles" disabled={!request.trim()} loading={ask.loading} onPress={() => void askAi('write')}>
            {t.formulaAiWrite}
          </Button>
          <Button disabled={!value.trim() || ask.loading} onPress={() => void askAi('explain')}>
            {t.formulaAiExplain}
          </Button>
          {before !== null ? (
            <Button onPress={() => (onChange(before), setBefore(null))}>{t.formulaAiUndo}</Button>
          ) : null}
        </Stack>
        {failed ? <Banner tone="danger">{failed}</Banner> : null}
        {explanation ? <Banner tone="info" title={t.formulaAiExplanation}>{explanation}</Banner> : null}
      </Stack>
      <TextField label={t.formulaSearch} description={t.formulaInsertHint} value={search} onChange={setSearch} />
      {shown.length ? (
        shown.map((g) => (
          <Section key={g.title} title={g.title}>
            <List>
              {g.entries.map((e) => (
                <ListItem key={e.key} title={e.title} subtitle={e.about} {...(e.example ? { preview: e.example } : {})} onPress={() => insert(e.insert)} />
              ))}
            </List>
          </Section>
        ))
      ) : (
        <Text tone="muted">{t.noResults}</Text>
      )}
    </Stack>
  )
}
