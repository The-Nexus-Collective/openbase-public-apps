import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Disclosure, EmptyState, Form, List, ListItem, Select, Stack, Table, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { companyDaysIn } from '../../shared/company-days'
import { calendarOf, placeOf, type PublicHoliday } from '../../shared/holiday-calendar'
import { attempt, formatDate, formatHours, useCompanyDay, useHr, type Rec } from '../hr'
import { useT } from '../i18n'
import { Intro, needOf } from '../help'
import { picked, shown } from '../select'
import { zoneName, zoneOptions } from '../time-zones'
import { countryName, countryOptions } from '../../shared/country-names'

type Places = { countries: { code: string; label: string; regions?: { code: string; name: string }[] }[] }

/** The countries' names and regions from the OS calendar, for the calendars of these countries. */
function usePlaces(countries: readonly string[]) {
  const codes = [...new Set(countries.map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))].sort()
  const { data } = useReadAction<Places>(app, 'holidayRegions', codes.length ? { countries: codes } : null, { collections: [] })
  return new Map((data?.countries ?? []).map((c) => [c.code, c]))
}


function calendarLabel(code: string | null | undefined, places: ReturnType<typeof usePlaces>, t: ReturnType<typeof useT>['t'], locale: string): string {
  if (!code) return ''
  const { country, region } = placeOf(code)
  const place = places.get(country)
  if (!place) return code
  if (!region) return t('calendarNationwide', { country: countryName(country, locale) || place.label })
  // The region by its name; its code (DE-BY) only when the catalog names none.
  return place.regions?.find((r) => r.code === region)?.name ?? code
}

/** The locations tab of the Organisation page; `adding` opens a new location from the page's button. */
export function LocationsTab({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const { t, locale } = useT()
  const { hr } = useHr()
  const { items } = useCollection(app, 'locations', { orderBy: { field: 'name' }, limit: 500 })
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'createdAt' }, limit: 500 })
  const [editing, setEditing] = useState<Rec<'locations'> | 'new' | null>(null)
  const open = adding ? 'new' : editing
  const entityName = new Map(entities.items.map((e) => [e.id, e.name]))
  const showEntity = entities.items.length > 1 || items.some((l) => l.legalEntity)
  const places = usePlaces(items.flatMap((l) => (l.holidayCalendar ? [placeOf(l.holidayCalendar).country] : [])))
  const rows = items.map((l) => ({
    id: l.id,
    name: l.name,
    city: [l.postalCode, l.city].filter(Boolean).join(' '),
    country: countryName(l.country, locale),
    legalEntity: l.legalEntity ? (entityName.get(l.legalEntity) ?? '') : '',
    calendar: calendarLabel(l.holidayCalendar, places, t, locale),
    timeZone: zoneName(l.timeZone, locale),
  }))
  return (
    <Stack gap="md">
      <Intro text={t('locationsHint')} area="locations" />
      {rows.length ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'city', label: t('city') },
            { key: 'country', label: t('country') },
            ...(showEntity ? [{ key: 'legalEntity', label: t('legalEntity') }] : []),
            { key: 'calendar', label: t('holidayCalendar') },
            { key: 'timeZone', label: t('timeZone') },
          ]}
          rows={rows}
          onRowPress={hr ? (id) => setEditing(items.find((l) => l.id === id) ?? null) : undefined}
        />
      ) : (
        <EmptyState icon="map-pin" title={t('noLocations')} description={hr ? `${t('noLocationsHint')} ${t(needOf('locations'))}` : t('noLocationsAsk')} />
      )}
      <LocationDialog
        location={open}
        entities={entities.items}
        onClose={() => {
          setEditing(null)
          onAdded()
        }}
      />
    </Stack>
  )
}

const EMPTY = { name: '', street: '', postalCode: '', city: '', country: '', legalEntity: '', holidayCalendar: '', timeZone: '', fullTimeHours: '', currency: '', latitude: '', longitude: '' }

function LocationDialog({ location, entities, onClose }: { location: Rec<'locations'> | 'new' | null; entities: readonly Rec<'legalEntities'>[]; onClose: () => void }) {
  const today = useCompanyDay()
  const { t, locale } = useT()
  const save = useAction(app, 'saveLocation')
  const remove = useAction(app, 'deleteLocation')
  const days = useCollection(app, 'companyDays', { limit: 500 })
  const existing = location && location !== 'new' ? location : null
  const [form, setForm] = useState(EMPTY)
  const [exceptions, setExceptions] = useState<string[]>([])
  // A new location starts in the country of the company when it has one country, never in a fixed one.
  const countries = [...new Set(entities.map((e) => e.country).filter((c): c is string => Boolean(c)))]
  useEffect(() => {
    setForm({
      name: existing?.name ?? '',
      street: existing?.street ?? '',
      postalCode: existing?.postalCode ?? '',
      city: existing?.city ?? '',
      country: existing ? (existing.country ?? '') : countries.length === 1 ? countries[0]! : '',
      legalEntity: existing?.legalEntity ?? '',
      holidayCalendar: existing?.holidayCalendar ?? '',
      timeZone: existing?.timeZone ?? '',
      fullTimeHours: existing?.fullTimeHours ? String(existing.fullTimeHours) : '',
      currency: existing?.currency ?? '',
      latitude: existing?.latitude != null ? String(existing.latitude) : '',
      longitude: existing?.longitude != null ? String(existing.longitude) : '',
    })
    setExceptions(existing?.holidayExceptions ?? [])
    // Filled when another location is opened, not on every live update of the open one.
  }, [location === null ? null : (existing?.id ?? 'new')])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const year = Number(today.slice(0, 4))
  const holidays = useReadAction<{ holidays: PublicHoliday[] }>(app, 'publicHolidays', location && form.holidayCalendar ? { calendar: form.holidayCalendar, year } : null, { collections: [] })
  const country = form.country.trim().toUpperCase()
  const places = usePlaces([country])
  const place = places.get(country)
  const calendars = place ? [country, ...[...(place.regions ?? [])].sort((a, b) => a.name.localeCompare(b.name, locale)).map((r) => calendarOf(country, r.code))] : []
  const yearKeys = new Set((holidays.data?.holidays ?? []).map((h) => h.key))
  // A company day wins over a public holiday on its date, yearly ones included.
  const own = companyDaysIn(days.items, year, existing?.id ?? null)
  const ownDates = new Set(own.map((d) => d.date))
  const inYear = [
    ...(form.holidayCalendar ? (holidays.data?.holidays ?? []) : [])
      .filter((h) => !ownDates.has(h.date))
      .map((h) => ({ date: h.date, title: h.name, icon: exceptions.includes(h.key) ? 'x' : 'calendar', subtitle: exceptions.includes(h.key) ? t('holidayOff') : (undefined as string | undefined), key: h.key as string | undefined })),
    ...own.map(({ date, day }) => ({ date, key: undefined, title: day.name, icon: 'building', subtitle: t(`share_${day.workShare === 0 ? 'closed' : day.workShare === 0.5 ? 'half' : day.workShare === 1 ? 'full' : 'part'}`, { p: formatHours(day.workShare * 100, locale) }) })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  const showEntity = entities.length > 1 || Boolean(form.legalEntity)
  async function submit() {
    const ok = await attempt(() =>
      save.run({
        ...(existing ? { location: existing.id } : {}),
        name: form.name.trim(),
        street: form.street.trim() || null,
        postalCode: form.postalCode.trim() || null,
        city: form.city.trim() || null,
        ...(showEntity ? { legalEntity: form.legalEntity || null } : {}),
        country: form.country.trim().toUpperCase() || null,
        holidayCalendar: form.holidayCalendar || null,
        timeZone: form.timeZone.trim() || null,
        fullTimeHours: form.fullTimeHours.trim() ? Number(form.fullTimeHours.replace(',', '.')) : null,
        currency: form.currency.trim().toUpperCase() || null,
        latitude: form.latitude.trim() ? Number(form.latitude.replace(',', '.')) : null,
        longitude: form.longitude.trim() ? Number(form.longitude.replace(',', '.')) : null,
        // Switches stay with the calendar they were made for; after a change of calendar only those of a holiday it also has.
        holidayExceptions: !form.holidayCalendar ? [] : form.holidayCalendar === existing?.holidayCalendar ? exceptions : exceptions.filter((k) => yearKeys.has(k)),
      }),
    )
    if (ok) onClose()
  }
  async function del() {
    if (existing && (await attempt(() => remove.run({ location: existing.id })))) onClose()
  }
  return (
    <Dialog
      open={location !== null}
      title={existing ? existing.name : t('newLocation')}
      onClose={onClose}
      actions={
        <>
          {existing ? (
            <Button variant="danger" onPress={() => void del()} loading={remove.loading}>
              {t('delete')}
            </Button>
          ) : null}
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.name.trim()} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={form.name} onChange={set('name')} required autoFocus />
          <TextField label={t('street')} value={form.street} onChange={set('street')} />
          <Stack direction="horizontal" gap="md">
            <TextField label={t('postalCode')} value={form.postalCode} onChange={set('postalCode')} />
            <TextField label={t('city')} value={form.city} onChange={set('city')} />
          </Stack>
          <Select label={t('country')} value={form.country} searchable placeholder={t('choose')} options={countryOptions(locale, form.country || null)} onChange={(v) => setForm((f) => ({ ...f, country: v, holidayCalendar: v === f.country ? f.holidayCalendar : '' }))} />
          {showEntity ? (
            <Stack gap="xs">
              <Select
                label={t('legalEntity')}
                value={shown(form.legalEntity)}
                options={[{ value: shown(''), label: t('sharedOffice') }, ...entities.map((e) => ({ value: e.id, label: e.name }))]}
                onChange={(v) => set('legalEntity')(picked(v))}
              />
              <Text tone="muted" size="sm">
                {t('locationEntityHint')}
              </Text>
            </Stack>
          ) : null}
          {calendars.length ? (
            <Select
              label={t('holidayCalendar')}
              value={shown(form.holidayCalendar)}
              options={[{ value: shown(''), label: t('noHolidays') }, ...calendars.map((c) => ({ value: c, label: calendarLabel(c, places, t, locale) }))]}
              onChange={(v) => set('holidayCalendar')(picked(v))}
            />
          ) : (
            <Text tone="muted" size="sm">
              {t('noHolidayCalendar')}
            </Text>
          )}
          <Stack gap="xs">
            <Select label={t('timeZone')} value={form.timeZone} searchable placeholder={t('choose')} options={zoneOptions(locale, form.timeZone || null)} onChange={set('timeZone')} />
            <Text tone="muted" size="sm">
              {t('timeZoneHint')}
            </Text>
          </Stack>
          <TextField label={t('fullTimeHours')} type="number" min="1" max="80" step="0.5" suffix="h" value={form.fullTimeHours} description={t('fullTimeLocationHint')} onChange={set('fullTimeHours')} />
          <TextField label={t('currency')} value={form.currency} placeholder={t('currencyFromEntity')} description={t('currencyHint')} onChange={set('currency')} />
          <Stack direction="horizontal" gap="sm">
            <TextField label={t('latitude')} type="number" step="0.0001" value={form.latitude} placeholder="48.1374" onChange={set('latitude')} />
            <TextField label={t('longitude')} type="number" step="0.0001" value={form.longitude} placeholder="11.5755" description={t('coordinatesHint')} onChange={set('longitude')} />
          </Stack>
          {inYear.length ? (
            <Disclosure title={t('holidaysIn', { year })}>
              <List>
                {inYear.map((h) => (
                  <ListItem
                    key={h.date}
                    icon={h.icon}
                    title={h.title}
                    {...(h.subtitle ? { subtitle: h.subtitle } : {})}
                    meta={formatDate(h.date, locale)}
                    menu={h.key ? [{ id: 'toggle', label: exceptions.includes(h.key) ? t('holidayOnAgain') : t('holidayOff') }] : undefined}
                    onMenuSelect={() => {
                      const key = h.key
                      if (key) setExceptions((x) => (x.includes(key) ? x.filter((k) => k !== key) : [...x, key]))
                    }}
                  />
                ))}
              </List>
            </Disclosure>
          ) : null}
        </Stack>
      </Form>
    </Dialog>
  )
}
