import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { AuditLog, Banner, Checkbox, Disclosure, EmptyState, notify, Section, Stack, Table, TableCell, Text, TextField, type TableColumn } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { attempt } from '../hr'
import { useT, type Key } from '../i18n'
import { Help, needOf } from '../help'

type ReaderApp = { id: string; name: string; asks: string[] }
type Readers = { granted: string[]; payGranted: string[]; healthGranted?: string[]; apps: ReaderApp[] }
type Kind = 'people' | 'pay' | 'health'

/** The server takes at most this many apps per list (`workspaceApps` in server/org.ts). */
export const MAX_APPS = 20

const KINDS: readonly { kind: Kind; label: Key; hint: Key; field: 'apps' | 'payApps' | 'healthApps'; granted: (r: Readers) => string[] }[] = [
  { kind: 'people', label: 'people', hint: 'accessPeopleHint', field: 'apps', granted: (r) => r.granted },
  { kind: 'pay', label: 'accessPay', hint: 'accessPayHint', field: 'payApps', granted: (r) => r.payGranted ?? [] },
  // No contract says an app wants these facts; HR turns an app on when its guide asks for it (Leave for extra leave).
  { kind: 'health', label: 'accessHealth', hint: 'accessHealthHint', field: 'healthApps', granted: (r) => r.healthGranted ?? [] },
]

/** The contracts HR Core holds; an app asking for one of them wants HR data. */
const OWN_CONTRACTS = new Set(Object.keys(app.contracts?.holds ?? {}))
const PEOPLE_CONTRACTS = new Set(['employee@1', 'employment@1', 'team@1'])
const PAY_CONTRACTS = new Set(['compensation@1', 'pay-component@1'])

/** What an app asks of HR Core, in words, or nothing when it asks for none of HR Core's contracts. */
export function wantsOf(asks: readonly string[]): Key[] {
  const own = asks.filter((c) => OWN_CONTRACTS.has(c))
  const wants: Key[] = []
  if (own.some((c) => PEOPLE_CONTRACTS.has(c))) wants.push('wantsPeople')
  if (own.some((c) => PAY_CONTRACTS.has(c))) wants.push('wantsPay')
  if (own.length && !wants.length) wants.push('wantsHrData')
  return wants
}

/**
 * The apps that read HR data as themselves, one row per app and a column per
 * list of `readerGrants`: those that ask for HR Core's contracts or already
 * read something first, every other app of the workspace collapsed below.
 */
export function AppAccess() {
  const { t, locale } = useT()
  const { data, error } = useReadAction<Readers>(app, 'readerApps', {}, { collections: ['readerGrants'] })
  const grants = useCollection(app, 'readerGrants', { limit: 1 })
  const saves = { people: useAction(app, 'saveReaderApps'), pay: useAction(app, 'savePayApps'), health: useAction(app, 'saveHealthApps') }
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const granted = Object.fromEntries(KINDS.map((k) => [k.kind, new Set(data ? k.granted(data) : [])])) as Record<Kind, Set<string>>
  const full = KINDS.filter((k) => granted[k.kind].size >= MAX_APPS)
  const apps = [...(data?.apps ?? [])].sort((a, b) => a.name.localeCompare(b.name, locale))
  const first = apps.filter((a) => wantsOf(a.asks).length || KINDS.some((k) => granted[k.kind].has(a.id)))
  const others = apps.filter((a) => !first.includes(a))
  const needle = query.trim().toLocaleLowerCase(locale)
  const found = needle ? others.filter((a) => a.name.toLocaleLowerCase(locale).includes(needle)) : others
  const names = new Map(apps.map((a) => [a.id, a.name]))
  const record = grants.items[0]

  function change(id: string, kind: Kind, on: boolean) {
    const now = granted[kind]
    if (on === now.has(id)) return
    if (on && now.size >= MAX_APPS) {
      void notify({ message: t('accessFull', { column: t(KINDS.find((k) => k.kind === kind)!.label), n: MAX_APPS }), tone: 'warning' })
      return
    }
    void attempt(() => saves[kind].run({ apps: on ? [...now, id] : [...now].filter((x) => x !== id) }))
  }

  return (
    <Section title={t('appAccess')} description={t('appAccessHint')} actions={<Help area="appAccess" />}>
      <Stack gap="md">
        <Stack gap="xs">
          {KINDS.map((k) => (
            <Text key={k.kind} size="sm" tone="muted">
              {t('accessColumnHint', { column: t(k.label), hint: t(k.hint) })}
            </Text>
          ))}
        </Stack>
        {full.map((k) => (
          <Banner key={k.kind} tone="warning">
            {t('accessFull', { column: t(k.label), n: MAX_APPS })}
          </Banner>
        ))}
        {error ? <Banner tone="danger">{t('loadFailed')}</Banner> : null}
        {data && !apps.length ? <EmptyState icon="grid" title={t('noOtherApps')} description={t(needOf('appAccess'))} /> : null}
        {data && apps.length ? (
          first.length ? (
            <AccessTable caption={t('appsAskingHr')} apps={first} granted={granted} full={full.map((k) => k.kind)} onChange={change} />
          ) : (
            <EmptyState icon="grid" title={t('noAppAsks')} description={t(needOf('appAccess'))} />
          )
        ) : null}
        {others.length ? (
          <Disclosure title={t('otherApps')} count={others.length} open={open} onToggle={setOpen}>
            {open ? (
              <Stack gap="sm">
                <TextField label={t('searchApps')} value={query} onChange={setQuery} />
                {found.length ? <AccessTable apps={found} granted={granted} full={full.map((k) => k.kind)} onChange={change} /> : <EmptyState icon="search" title={t('noAppsFound')} />}
              </Stack>
            ) : null}
          </Disclosure>
        ) : null}
        {record ? (
          <Disclosure title={t('accessHistory')}>
            <AuditLog
              app={app}
              collection="readerGrants"
              id={record.id}
              version={record.version}
              appName={t('appName')}
              labels={{ fields: Object.fromEntries(KINDS.map((k) => [k.field, t(k.label)])) }}
              formatValue={(_field, value) => (Array.isArray(value) ? value.map((id) => names.get(String(id)) ?? String(id)).join(', ') || '–' : undefined)}
            />
          </Disclosure>
        ) : null}
      </Stack>
    </Section>
  )
}

function AccessTable({ caption, apps, granted, full, onChange }: { caption?: string; apps: readonly ReaderApp[]; granted: Record<Kind, Set<string>>; full: readonly Kind[]; onChange: (id: string, kind: Kind, on: boolean) => void }) {
  const { t } = useT()
  const columns: TableColumn[] = [
    { key: 'name', label: t('appColumn') },
    { key: 'wants', label: '', type: 'subtitle' },
    // `text`: the phone turns the booleans into ✓ before drawing, which a checkbox column would draw as –; the sheet still edits them as checkboxes.
    ...KINDS.map((k): TableColumn => ({ key: k.kind, label: t(k.label), width: 'sm', type: 'text', editor: { type: 'checkbox' } })),
  ]
  const rows = apps.map((a) => ({
    id: a.id,
    name: a.name,
    wants: wantsOf(a.asks)
      .map((w) => t(w))
      .join(' · '),
    ...Object.fromEntries(KINDS.map((k) => [k.kind, granted[k.kind].has(a.id)])),
  }))
  return (
    // On a phone a row opens its checkboxes as a sheet (the columns' editor); on a computer each cell holds its own checkbox.
    <Table caption={caption} columns={columns} rows={rows} density="compact" onCellChange={({ rowId, key, value }) => onChange(rowId, key as Kind, value === true)}>
      {apps.flatMap((a) =>
        KINDS.map((k) => {
          const on = granted[k.kind].has(a.id)
          return (
            <TableCell key={`${a.id}:${k.kind}`} row={a.id} column={k.kind}>
              <Checkbox label={on ? t('accessOn') : t('accessOff')} checked={on} disabled={!on && full.includes(k.kind)} onChange={(v) => onChange(a.id, k.kind, v)} />
            </TableCell>
          )
        }),
      )}
    </Table>
  )
}
