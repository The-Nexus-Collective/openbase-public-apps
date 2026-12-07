import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, Select, Stack, Switch, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import app, { CURRENCIES, DATE_FORMATS, DATE_REMINDS, NUMBER_SHOWS, OPTION_SORTS, ROW_COLORS, type DatabaseProperty, type PropertySettings } from '../../openbase.app'
import { useCall } from '../call'
import { fill, useStrings, type Strings } from '../i18n'
import { currencyOf, dateText, numberText } from '../../shared/property-look'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>

const SETTABLE = ['number', 'formula', 'rollup', 'select', 'multi', 'status', 'date', 'person', 'url', 'relation']
const SHOWS_MAX = 5
export const hasSettings = (p: DatabaseProperty) => SETTABLE.includes(p.type)

const DEFAULT = ''
const SAMPLE = 1234.5
const ZONES = ['UTC', 'Europe/London', 'Europe/Berlin', 'Europe/Oslo', 'Europe/Warsaw', 'Europe/Helsinki', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Sao_Paulo', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland']

const say = (t: Strings, key: string) => (t as unknown as Record<string, string>)[key] ?? key

function formatOf(p: DatabaseProperty): string {
  const currency = currencyOf(p)
  if (currency) return currency
  if (p.format === 'percent') return 'percent'
  return p.settings?.commas ? 'commas' : 'number'
}

export function PropertySettingsDialog({ database, property, onClose, run }: { database: string; property: DatabaseProperty | null; onClose: () => void; run: Run }) {
  return property ? <SettingsDialog key={property.id} database={database} p={property} onClose={onClose} run={run} /> : null
}

function SettingsDialog({ database, p, onClose, run }: { database: string; p: DatabaseProperty; onClose: () => void; run: Run }) {
  const t = useStrings()
  const { locale } = useShellContext()
  const save = useCall('setPropertySettings')
  const change = useCall('changeProperty')
  const pair = useCall('setTwoWay')
  const [twoWay, setTwoWay] = useState(!!p.pair)
  const [pairName, setPairName] = useState('')
  const [draft, setDraft] = useState<PropertySettings>({ ...(p.settings ?? {}) })
  const [format, setFormat] = useState(formatOf(p))
  const [divide, setDivide] = useState(String(p.settings?.divideBy ?? ''))
  const put = (patch: PropertySettings) => setDraft((d) => ({ ...d, ...patch }))
  const target = useReadAction<{ title: string; properties: { id: string; name: string; type: string }[] }>(app, 'databaseProperties', p.type === 'relation' && p.relation ? { database: p.relation } : null, { collections: ['pages'], touches: (c) => c.id === p.relation })
  const numeric = p.type === 'number' || p.type === 'formula' || p.type === 'rollup'
  const sample: DatabaseProperty = { ...p, ...(p.type === 'number' ? { format: format === 'percent' ? 'percent' : undefined } : {}), settings: { ...draft, ...(CURRENCIES.includes(format as (typeof CURRENCIES)[number]) ? { currency: format as (typeof CURRENCIES)[number] } : { currency: undefined }), commas: format === 'commas' || undefined } }

  const submit = () =>
    void run(async () => {
      const settings: Record<string, unknown> = {}
      if (numeric) {
        const currency = CURRENCIES.includes(format as (typeof CURRENCIES)[number]) ? format : null
        settings.currency = currency
        settings.commas = format === 'commas' ? true : null
        settings.decimals = draft.decimals ?? null
        settings.show = draft.show && draft.show !== 'number' ? draft.show : null
        settings.color = draft.show && draft.show !== 'number' ? (draft.color ?? null) : null
        const n = Number(divide)
        settings.divideBy = draft.show && draft.show !== 'number' && divide.trim() && Number.isFinite(n) && n > 0 ? n : null
        if (p.type === 'number') {
          const wanted = format === 'percent' ? 'percent' : null
          if ((p.format ?? null) !== wanted) await change.run({ database, property: p.id, format: wanted })
        }
      }
      if (p.type === 'select' || p.type === 'multi') settings.optionSort = draft.optionSort && draft.optionSort !== 'manual' ? draft.optionSort : null
      if (p.type === 'status') {
        settings.checkbox = draft.checkbox ? true : null
        settings.defaultOption = draft.defaultOption ?? null
      }
      if (p.type === 'date') {
        settings.includeTime = draft.includeTime ? true : null
        settings.dateFormat = draft.dateFormat ?? null
        settings.hour12 = draft.hour12 ?? null
        settings.timeZone = draft.timeZone ?? null
        settings.remind = draft.remind ?? null
        settings.remindAt = draft.remind && draft.remindAt ? draft.remindAt : null
      }
      if (p.type === 'person') {
        settings.limitOne = draft.limitOne ? true : null
        settings.notify = draft.notify ? true : null
      }
      if (p.type === 'relation') {
        settings.limitOne = draft.limitOne ? true : null
        settings.shows = draft.shows?.length ? draft.shows.slice(0, SHOWS_MAX) : null
        if (twoWay !== !!p.pair) await pair.run({ database, property: p.id, on: twoWay, ...(twoWay && pairName.trim() ? { name: pairName.trim() } : {}) })
      }
      if (p.type === 'url') settings.fullUrl = draft.fullUrl ? true : null
      await save.run({ database, property: p.id, settings })
      onClose()
    }, t.propertySettingsSaved)

  const formats = [{ value: 'number', label: t.numberPlain }, { value: 'commas', label: t.numberCommas }, ...(p.type === 'number' ? [{ value: 'percent', label: t.numberPercent }] : []), ...CURRENCIES.map((c) => ({ value: c, label: `${c} · ${numberText(SAMPLE, { settings: { currency: c } }, locale)}` }))]
  const decimals = [{ value: DEFAULT, label: t.numberDecimalsAuto }, ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: numberText(1, { settings: { decimals: n } }, locale) }))]
  const today = new Date().toISOString().slice(0, 10)

  return (
    <Dialog
      open
      title={`${t.propertySettings} · ${p.name}`}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button variant="primary" loading={save.loading || pair.loading} onPress={submit}>
            {t.save}
          </Button>
        </>
      }
    >
      <Stack gap="sm">
        {numeric ? (
          <>
            <Select label={t.numberFormat} searchable value={format} options={formats} onChange={setFormat} />
            <Select label={t.numberDecimals} value={draft.decimals === undefined ? DEFAULT : String(draft.decimals)} options={decimals} onChange={(v) => put({ decimals: v === DEFAULT ? undefined : Number(v) })} />
            <Select label={t.numberShowAs} value={draft.show ?? 'number'} options={NUMBER_SHOWS.map((s) => ({ value: s, label: say(t, `numberShow_${s}`) }))} onChange={(v) => put({ show: v as PropertySettings['show'] })} />
            {draft.show && draft.show !== 'number' ? (
              <>
                <TextField label={t.numberDivideBy} description={t.numberDivideByHint} type="number" value={divide} onChange={setDivide} />
                <Select label={t.numberColor} value={draft.color ?? DEFAULT} options={[{ value: DEFAULT, label: t.numberColorDefault }, ...ROW_COLORS.map((c) => ({ value: c, label: say(t, `color_${c}`) }))]} onChange={(v) => put({ color: v ? (v as PropertySettings['color']) : undefined })} />
              </>
            ) : null}
            <TextField label={t.settingsPreview} value={numberText(SAMPLE, sample, locale)} disabled />
          </>
        ) : null}
        {p.type === 'select' || p.type === 'multi' ? <Select label={t.optionSort} value={draft.optionSort ?? 'manual'} options={OPTION_SORTS.map((s) => ({ value: s, label: say(t, `optionSort_${s}`) }))} onChange={(v) => put({ optionSort: v as PropertySettings['optionSort'] })} /> : null}
        {p.type === 'status' ? (
          <>
            <Switch label={t.statusAsCheckbox} description={t.statusAsCheckboxHint} checked={draft.checkbox === true} onChange={(checkbox) => put({ checkbox })} />
            <Select label={t.statusDefault} value={draft.defaultOption ?? DEFAULT} options={[{ value: DEFAULT, label: t.statusDefaultNone }, ...(p.options ?? []).map((o) => ({ value: o.id, label: o.label }))]} onChange={(v) => put({ defaultOption: v || undefined })} />
          </>
        ) : null}
        {p.type === 'date' ? (
          <>
            <Switch label={t.dateIncludeTime} checked={draft.includeTime === true} onChange={(includeTime) => put({ includeTime })} />
            <Select label={t.dateFormat} value={draft.dateFormat ?? DEFAULT} options={[{ value: DEFAULT, label: t.dateFormatDefault }, ...DATE_FORMATS.map((f) => ({ value: f, label: dateText({ start: today, end: null }, { settings: { dateFormat: f } }, locale, today) + ` · ${say(t, `dateFormat_${f}`)}` }))]} onChange={(v) => put({ dateFormat: v ? (v as PropertySettings['dateFormat']) : undefined })} />
            {draft.includeTime ? (
              <>
                <Select label={t.timeFormat} value={draft.hour12 === undefined ? DEFAULT : draft.hour12 ? '12' : '24'} options={[{ value: DEFAULT, label: t.timeFormatDefault }, { value: '12', label: t.timeFormat12 }, { value: '24', label: t.timeFormat24 }]} onChange={(v) => put({ hour12: v === DEFAULT ? undefined : v === '12' })} />
                <Select label={t.timeZone} searchable value={draft.timeZone ?? DEFAULT} options={[{ value: DEFAULT, label: t.timeZoneNone }, ...ZONES.map((z) => ({ value: z, label: z }))]} onChange={(v) => put({ timeZone: v || undefined })} />
              </>
            ) : null}
            <Select label={t.dateRemind} value={draft.remind ?? DEFAULT} options={[{ value: DEFAULT, label: t.dateRemindNone }, ...DATE_REMINDS.map((r) => ({ value: r, label: say(t, `dateRemind_${r}`) }))]} onChange={(v) => put({ remind: v ? (v as PropertySettings['remind']) : undefined })} />
            {draft.remind ? <TextField label={t.dateRemindAt} description={t.dateRemindAtHint} type="time" value={draft.remindAt ?? ''} onChange={(remindAt) => put({ remindAt: remindAt || undefined })} /> : null}
          </>
        ) : null}
        {p.type === 'person' ? (
          <>
            <Switch label={t.personLimitOne} checked={draft.limitOne === true} onChange={(limitOne) => put({ limitOne })} />
            <Switch label={t.personNotify} description={t.personNotifyHint} checked={draft.notify === true} onChange={(notify) => put({ notify })} />
          </>
        ) : null}
        {p.type === 'relation' ? (
          <>
            <Switch label={t.relationLimitOne} checked={draft.limitOne === true} onChange={(limitOne) => put({ limitOne })} />
            <Switch label={fill(t.relationTwoWay, { database: target.data?.title ?? '' })} description={t.relationTwoWayHint} checked={twoWay} onChange={setTwoWay} />
            {twoWay && !p.pair ? <TextField label={t.relationTwoWayName} value={pairName} onChange={setPairName} /> : null}
            <Text weight="medium" size="sm">
              {t.relationShows}
            </Text>
            <Text tone="muted" size="sm">
              {t.relationShowsHint}
            </Text>
            {(target.data?.properties ?? [])
              .filter((x) => x.type !== 'button')
              .map((x) => {
                const on = (draft.shows ?? []).includes(x.id)
                return <Checkbox key={x.id} label={x.name} checked={on} disabled={!on && (draft.shows ?? []).length >= SHOWS_MAX} onChange={(checked) => put({ shows: checked ? [...(draft.shows ?? []), x.id] : (draft.shows ?? []).filter((id) => id !== x.id) })} />
              })}
          </>
        ) : null}
        {p.type === 'url' ? <Switch label={t.urlFull} description={t.urlFullHint} checked={draft.fullUrl === true} onChange={(fullUrl) => put({ fullUrl })} /> : null}
      </Stack>
    </Dialog>
  )
}
