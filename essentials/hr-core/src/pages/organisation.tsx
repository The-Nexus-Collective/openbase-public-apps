import { useEffect, useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, EmptyState, Page, Stack, Table, Text, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { EntityDialog } from '../components/legal-entity-dialog'
import { attempt, formatDate, formatHours, useHr, type Rec } from '../hr'
import { useT, type Key } from '../i18n'
import { Intro, needOf } from '../help'
import { countryName } from '../../shared/country-names'
import { LocationsTab } from './locations'
import { TeamsTab } from './teams'

/** The tabs in the order HR builds the company: legal entities first, then where people work, then how they are grouped. */
export const ORGANISATION_TABS = ['legal-entities', 'locations', 'teams'] as const
export type OrganisationTab = (typeof ORGANISATION_TABS)[number]

const TAB: Record<OrganisationTab, { label: Key; icon: string; add: Key }> = {
  'legal-entities': { label: 'legalEntities', icon: 'building', add: 'newLegalEntity' },
  locations: { label: 'locations', icon: 'map-pin', add: 'newLocation' },
  teams: { label: 'teams', icon: 'layers', add: 'newTeam' },
}

export function tabOf(value: string | undefined): OrganisationTab {
  return ORGANISATION_TABS.find((x) => x === value) ?? 'legal-entities'
}

/** The company's structure, kept by HR and read by everyone: legal entities, locations and teams. */
export function OrganisationPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const { hr } = useHr()
  const navigate = useNavigate()
  const tab = tabOf(params.tab)
  const [adding, setAdding] = useState(false)
  const done = () => setAdding(false)
  return (
    <Page
      title={t('organisation')}
      subtitle={t('organisationHint')}
      icon="building"
      width="wide"
      views={ORGANISATION_TABS.map((value) => ({ value, label: t(TAB[value].label), icon: TAB[value].icon }))}
      view={tab}
      onViewChange={(v) => navigate(`/organisation/${tabOf(v)}`, { replace: true })}
      actions={
        hr ? (
          <Button variant="primary" icon="add" onPress={() => setAdding(true)}>
            {t(TAB[tab].add)}
          </Button>
        ) : undefined
      }
    >
      {tab === 'legal-entities' ? <LegalEntitiesTab adding={adding} onAdded={done} /> : null}
      {tab === 'locations' ? <LocationsTab adding={adding} onAdded={done} /> : null}
      {tab === 'teams' ? <TeamsTab adding={adding} onAdded={done} /> : null}
    </Page>
  )
}

function LegalEntitiesTab({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const { t, locale } = useT()
  const { hr } = useHr()
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'createdAt' }, limit: 500 })
  const remove = useAction(app, 'deleteLegalEntity')
  const [editing, setEditing] = useState<Rec<'legalEntities'> | 'new' | null>(null)
  const open = adding ? 'new' : editing
  const rows = entities.items.map((e) => ({
    id: e.id,
    name: e.name,
    country: countryName(e.country, locale),
    currency: e.currency ?? '',
    fullTime: t('perWeek', { h: formatHours(e.fullTimeHours ?? 40, locale) }),
    next: e.nextPersonnelNumber ? String(e.nextPersonnelNumber) : '',
    state: e.dissolvedOn ? t('dissolvedSince', { date: formatDate(e.dissolvedOn, locale) }) : '',
  }))
  return (
    <Stack gap="md">
      <Intro text={t('legalEntitiesHint')} area="legalEntities" />
      {rows.length ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'country', label: t('country') },
            { key: 'currency', label: t('currency'), width: 'sm' },
            { key: 'fullTime', label: t('fullTimeHours') },
            { key: 'next', label: t('nextPersonnelNumber'), type: 'number' },
            ...(rows.some((r) => r.state) ? [{ key: 'state', label: t('state') }] : []),
          ]}
          rows={rows}
          rowMenu={hr ? [{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }] : undefined}
          onRowAction={({ rowId }) => void attempt(() => remove.run({ legalEntity: rowId }))}
          onRowPress={hr ? (id) => setEditing(entities.items.find((e) => e.id === id) ?? null) : undefined}
        />
      ) : (
        <EmptyState icon="building" title={t('legalEntities')} description={`${t('noLegalEntities')} ${t(needOf('legalEntities'))}`} />
      )}
      <EntityDialog
        entity={open}
        onClose={() => {
          setEditing(null)
          onAdded()
        }}
      />
    </Stack>
  )
}

/** An old address of a page that moved under Organisation: opens the tab in its place, so links and bookmarks keep working. */
export function MovedToOrganisation({ tab }: { tab: OrganisationTab }) {
  const { t } = useT()
  const navigate = useNavigate()
  useEffect(() => navigate(`/organisation/${tab}`, { replace: true }), [tab])
  return <Page title={t('organisation')} icon="building" />
}
