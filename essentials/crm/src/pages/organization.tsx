import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { AuditLog, Banner, Button, CustomFields, EmptyState, Extensions, Link, List, ListItem, Menu, Page, Properties, Property, Section, Skeleton, Stack, Tabs, Text, isExtensionTab, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ConfirmDialog, MergeDialog, NewDealDialog, NewPersonDialog } from '../components/dialogs'
import { ExternalIdsSection, MailDialog, NotesSection, TasksSection, TimelineSection } from '../components/record-parts'
import { attempt, DEAL_COLLECTIONS, ORG_STATE_TONES, stateKey, todayIso, useCrm, useSetup, type Crm, type DealRow, type Rec, type Sum } from '../lib'
import { useAuditLabels } from './history'

type Tab = 'overview' | 'people' | 'deals' | 'timeline' | 'notes' | 'tasks' | 'history'
type Dialog = null | 'person' | 'deal' | 'merge' | 'former' | 'mail'

export function OrganizationPage({ params }: { params: Record<string, string> }) {
  const crm = useCrm()
  const { word, showsDeals } = useSetup()
  const { t, editor, admin } = crm
  const navigate = useNavigate()
  const id = params.id ?? ''
  const found = useCollection(app, 'organizations', { where: { id }, limit: 1 })
  const org = found.items[0] ?? null
  const [tab, setTab] = useState<string>('overview')
  const [dialog, setDialog] = useState<Dialog>(null)
  const reactivate = useAction(app, 'reactivateOrganization')
  const former = useAction(app, 'markOrganizationFormer')
  const markCustomer = useAction(app, 'markOrganizationCustomer')
  const revertToProspect = useAction(app, 'revertOrganizationToProspect')
  const crumbs = [{ label: t('organizations'), path: '/organizations' }]

  if (found.loading) {
    return (
      <Page title={t('organization')} breadcrumbs={crumbs}>
        <Skeleton lines={8} />
      </Page>
    )
  }
  if (!org) {
    return (
      <Page title={t('organization')} breadcrumbs={crumbs}>
        <EmptyState icon="lock" title={t('recordNotFound')} description={t('recordNotFoundHint')} />
      </Page>
    )
  }

  const merged = org.state === 'merged'
  const canEdit = editor && !merged
  const tabs = [
    { value: 'overview', label: t('overview') },
    { value: 'people', label: t('people') },
    ...(showsDeals ? [{ value: 'deals', label: word('deals') }] : []),
    { value: 'timeline', label: t('timeline') },
    { value: 'notes', label: t('notes') },
    { value: 'tasks', label: t('tasks') },
    { value: 'history', label: t('history') },
  ]
  const actions = canEdit ? (
    <Stack direction="horizontal" gap="sm">
      {showsDeals ? (
        <Button icon="add" onPress={() => setDialog('deal')}>
          {word('newDeal')}
        </Button>
      ) : null}
      <Menu
        label={t('actions')}
        icon="more"
        items={[
          { id: 'person', label: t('addPersonHere'), icon: 'user' },
          { id: 'mail', label: t('sendMail'), icon: 'mail' },
          ...(org.state === 'prospect' ? [{ id: 'customer', label: t('markCustomer'), icon: 'star' }] : []),
          ...(org.state === 'customer' ? [{ id: 'prospect', label: t('revertToProspect'), icon: 'undo' }] : []),
          { type: 'separator' },
          { id: 'merge', label: t('mergeAction'), icon: 'layers' },
          ...(admin && org.state !== 'former' ? [{ id: 'former', label: t('markFormer'), icon: 'archive' }] : []),
          ...(admin && org.state === 'former' ? [{ id: 'reactivate', label: t('reactivate'), icon: 'restore' }] : []),
          { type: 'separator' },
          { id: 'copy', label: t('copyLink'), icon: 'link', share: { path: `/organizations/${org.id}`, title: org.name } },
        ]}
        onSelect={(choice) => {
          if (choice === 'reactivate') void attempt(t, () => reactivate.run({ organization: org.id }), t('reactivated'))
          else if (choice === 'customer') void attempt(t, () => markCustomer.run({ organization: org.id }), t('markedCustomer'))
          else if (choice === 'prospect') void attempt(t, () => revertToProspect.run({ organization: org.id }), t('revertedToProspect'))
          else if (choice !== 'copy') setDialog(choice as Dialog)
        }}
      />
    </Stack>
  ) : undefined

  return (
    <Page
      title={org.name}
      subtitle={[org.customerNumber ? t('customerNumberShort', { number: org.customerNumber }) : '', org.primaryDomain ?? '', org.industry ?? ''].filter(Boolean).join(' · ') || undefined}
      icon="building"
      breadcrumbs={crumbs}
      documentTitle={org.name}
      actions={actions}
    >
      <Stack gap="lg">
        {merged ? <MergedBanner crm={crm} into={org.mergedInto ?? null} /> : null}
        <Tabs value={tab} tabs={tabs} label={t('organization')} extensions={{ collection: 'organizations', id: org.id }} onChange={setTab} />
        {isExtensionTab(tab) ? <Extensions collection="organizations" id={org.id} tab={tab} /> : null}
        {tab === 'overview' ? <Overview crm={crm} org={org} canEdit={canEdit} onTab={setTab} /> : null}
        {tab === 'people' ? <OrgPeople crm={crm} org={org} canEdit={canEdit} onAdd={() => setDialog('person')} /> : null}
        {tab === 'deals' ? <RecordDeals target={{ organization: org.id }} onAdd={canEdit ? () => setDialog('deal') : undefined} /> : null}
        {tab === 'timeline' ? <TimelineSection target={{ organization: org.id }} editable={canEdit} /> : null}
        {tab === 'notes' ? <NotesSection target={{ organization: org.id }} editable={canEdit} /> : null}
        {tab === 'tasks' ? <TasksSection target={{ organization: org.id }} editable={canEdit} /> : null}
        {tab === 'history' ? <OrgHistory org={org} /> : null}
      </Stack>
      <NewPersonDialog open={dialog === 'person'} organization={{ id: org.id, name: org.name }} onClose={() => setDialog(null)} onCreated={() => setDialog(null)} />
      <NewDealDialog open={dialog === 'deal'} organization={{ id: org.id, name: org.name }} onClose={() => setDialog(null)} onCreated={(dealId) => navigate(`/deals/${dealId}`)} />
      <MergeDialog open={dialog === 'merge'} kind="organization" record={{ id: org.id, name: org.name }} onClose={() => setDialog(null)} onMerged={(survivor) => navigate(`/organizations/${survivor}`)} />
      <MailDialog open={dialog === 'mail'} to={[]} target={{ organization: org.id }} onClose={() => setDialog(null)} />
      <ConfirmDialog
        open={dialog === 'former'}
        title={t('markFormerTitle')}
        body={t('markFormerOrgBody', { name: org.name })}
        confirmLabel={t('markFormer')}
        onClose={() => setDialog(null)}
        onConfirm={() => attempt(t, () => former.run({ organization: org.id }), t('markedFormer'))}
      />
    </Page>
  )
}

export function MergedBanner({ crm, into, person }: { crm: Crm; into: string | null; person?: boolean }) {
  const { t } = crm
  return (
    <Banner tone="info" title={t('mergedTitle')}>
      <Stack gap="xs">
        <Text>{t('mergedBody')}</Text>
        {into ? <Link to={person ? `/people/${into}` : `/organizations/${into}`}>{t('openSurvivor')}</Link> : null}
      </Stack>
    </Banner>
  )
}

function Overview({ crm, org, canEdit, onTab }: { crm: Crm; org: Rec<'organizations'>; canEdit: boolean; onTab: (tab: Tab) => void }) {
  const { t, admin } = crm
  const update = useAction(app, 'updateOrganization')
  const save = (field: string) => (value: string | string[]) => void attempt(t, () => update.run({ organization: org.id, [field]: typeof value === 'string' ? value.trim() || null : value }))
  const locked = new Set(org.locked ?? [])
  const lockNote = (field: string) => (locked.has(field) ? t('lockedNote') : undefined)
  return (
    <Stack gap="lg">
      <Section title={t('details')}>
        <Properties>
          <Property label={t('name')} value={org.name} readOnly={!canEdit} onChange={canEdit ? save('name') : undefined} />
          <Property label={t('lifecycle')} type="badge" value={t(stateKey(org.state))} tones={{ [t(stateKey(org.state))]: ORG_STATE_TONES[org.state] }} readOnly />
          <Property label={t('customerNumber')} value={org.customerNumber ?? ''} placeholder={t('customerNumberNone')} readOnly={!(canEdit && admin)} onChange={canEdit && admin ? save('customerNumber') : undefined} />
          <Property label={t('owner')} type="person" value={org.owner ?? ''} readOnly={!canEdit} note={lockNote('owner')} onChange={canEdit ? save('owner') : undefined} />
          <Property label={t('website')} type="url" value={org.website ?? ''} readOnly={!canEdit} note={lockNote('website')} onChange={canEdit ? save('website') : undefined} />
          <Property label={t('industry')} value={org.industry ?? ''} readOnly={!canEdit} note={lockNote('industry')} onChange={canEdit ? save('industry') : undefined} />
          <Property label={t('sizeRange')} value={org.sizeRange ?? ''} placeholder={t('sizeRangeExample')} readOnly={!canEdit} note={lockNote('sizeRange')} onChange={canEdit ? save('sizeRange') : undefined} />
          <Property label={t('country')} value={org.country ?? ''} placeholder={t('countryExample')} readOnly={!canEdit} note={lockNote('country')} onChange={canEdit ? save('country') : undefined} />
          <Property label={t('phone')} value={org.phone ?? ''} readOnly={!canEdit} note={lockNote('phone')} onChange={canEdit ? save('phone') : undefined} />
          <Property label={t('address')} multiline value={org.address ?? ''} readOnly={!canEdit} note={lockNote('address')} onChange={canEdit ? save('address') : undefined} />
          <ParentProperty crm={crm} org={org} canEdit={canEdit} note={lockNote('parent')} />
        </Properties>
        <CustomFields app={app} collection="organizations" record={org} readOnly={!canEdit} />
      </Section>
      <Domains crm={crm} org={org} canEdit={canEdit} />
      <ExternalIdsSection target={{ organization: org.id }} ids={org.externalIds ?? []} editable={canEdit} />
      <Subsidiaries crm={crm} org={org} />
      <OrgPeople crm={crm} org={org} canEdit={false} compact onMore={() => onTab('people')} />
      <RecordDeals target={{ organization: org.id }} compact onMore={() => onTab('deals')} />
    </Stack>
  )
}

/** The organization above this one, picked by searching; the server refuses a parent that would form a cycle. */
function ParentProperty({ crm, org, canEdit, note }: { crm: Crm; org: Rec<'organizations'>; canEdit: boolean; note?: string }) {
  const { t } = crm
  const navigate = useNavigate()
  const update = useAction(app, 'updateOrganization')
  const [query, setQuery] = useState('')
  const found = useReadAction<{ rows: Rec<'organizations'>[] }>(app, 'listOrganizationsView', { query, limit: 20 }, { collections: ['organizations'] })
  const parent = useCollection(app, 'organizations', org.parent ? { where: { id: org.parent }, limit: 1 } : { where: { id: { in: [] } }, limit: 1 })
  const current = parent.items[0]
  const options = [
    ...(current ? [{ value: current.id, label: current.name }] : []),
    ...(found.data?.rows ?? []).filter((o) => o.id !== org.id && o.id !== current?.id).map((o) => ({ value: o.id, label: o.name })),
  ]
  return (
    <Property
      label={t('parentOrganization')}
      type="relation"
      value={org.parent ? [org.parent] : []}
      options={options}
      readOnly={!canEdit}
      note={note ?? (canEdit ? t('parentSearchNote') : undefined)}
      onSearch={setQuery}
      onChange={canEdit ? (value) => void attempt(t, () => update.run({ organization: org.id, parent: (Array.isArray(value) ? value[value.length - 1] : value) || null })) : undefined}
      {...(!canEdit && current ? { onPress: () => navigate(`/organizations/${current.id}`) } : {})}
    />
  )
}

/** Organizations that name this one as their parent. */
function Subsidiaries({ crm, org }: { crm: Crm; org: Rec<'organizations'> }) {
  const { t } = crm
  const navigate = useNavigate()
  const children = useCollection(app, 'organizations', { where: { parent: org.id }, orderBy: { field: 'name' }, limit: 50 })
  if (!children.loading && !children.items.length) return null
  return (
    <Section title={t('subsidiaries')}>
      <List>
        {children.items.map((c) => (
          <ListItem key={c.id} icon="building" title={c.name} subtitle={c.primaryDomain ?? undefined} onPress={() => navigate(`/organizations/${c.id}`)} />
        ))}
      </List>
    </Section>
  )
}

function Domains({ crm, org, canEdit }: { crm: Crm; org: Rec<'organizations'>; canEdit: boolean }) {
  const { t } = crm
  const domains = useCollection(app, 'organizationDomains', { where: { organization: org.id }, orderBy: { field: 'domain' }, limit: 100 })
  const add = useAction(app, 'addOrganizationDomain')
  const remove = useAction(app, 'removeOrganizationDomain')
  return (
    <Section title={t('domains')} description={t('domainsHint')}>
      <List {...(canEdit ? { onAdd: (domain: string) => void attempt(t, () => add.run({ organization: org.id, domain: domain.trim() })), addLabel: t('addDomain') } : {})}>
        {domains.items.map((d) => (
          <ListItem
            key={d.id}
            icon="globe"
            title={d.domain}
            meta={d.primary ? t('primary') : undefined}
            {...(canEdit
              ? {
                  menu: [...(d.primary ? [] : [{ id: 'primary', label: t('makePrimary'), icon: 'star' }]), { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' as const }],
                  onMenuSelect: (choice: string) =>
                    void attempt(t, () => (choice === 'primary' ? add.run({ organization: org.id, domain: d.domain, primary: true }) : remove.run({ organization: org.id, domain: d.domain }))),
                }
              : {})}
          />
        ))}
      </List>
      {!domains.loading && !domains.items.length && !canEdit ? <Text tone="muted">{t('domainsEmpty')}</Text> : null}
    </Section>
  )
}

/** The people at the organization: current roles first, then those who left, with their dates. */
function OrgPeople({ crm, org, canEdit, compact, onAdd, onMore }: { crm: Crm; org: Rec<'organizations'>; canEdit: boolean; compact?: boolean; onAdd?: () => void; onMore?: () => void }) {
  const { t, date } = crm
  const navigate = useNavigate()
  const affs = useCollection(app, 'affiliations', { where: { organization: org.id }, limit: 200 })
  const ids = [...new Set(affs.items.map((a) => a.person))].slice(0, 50)
  const people = useCollection(app, 'people', ids.length ? { where: { id: { in: ids } }, limit: 50 } : { where: { id: { in: [] } }, limit: 1 })
  const byId = new Map(people.items.map((p) => [p.id, p]))
  const today = todayIso()
  const current = affs.items.filter((a) => !a.ended && (!a.validTo || a.validTo >= today))
  const past = affs.items.filter((a) => !current.includes(a))
  const rows = compact ? current.slice(0, 5) : [...current, ...past]
  const period = (a: Rec<'affiliations'>) =>
    a.validFrom && a.validTo ? t('periodFromTo', { from: date(a.validFrom), to: date(a.validTo) }) : a.validFrom ? t('periodSince', { from: date(a.validFrom) }) : a.validTo ? t('periodUntil', { to: date(a.validTo) }) : undefined
  return (
    <Section
      title={compact ? t('peopleHere', { count: current.length }) : t('people')}
      actions={
        compact && current.length > 5 ? (
          <Button variant="ghost" onPress={onMore}>
            {t('showAll')}
          </Button>
        ) : canEdit && onAdd ? (
          <Button icon="add" onPress={onAdd}>
            {t('addPersonHere')}
          </Button>
        ) : undefined
      }
    >
      {affs.loading ? (
        <Skeleton variant="list" lines={3} />
      ) : rows.length ? (
        <List>
          {rows.map((a) => {
            const p = byId.get(a.person)
            const left = past.includes(a)
            return (
              <ListItem
                key={a.id}
                avatar={{ name: p?.name ?? '' }}
                title={p?.name ?? t('hiddenRecord')}
                subtitle={[a.title, period(a)].filter(Boolean).join(' · ') || undefined}
                meta={left ? t('roleEnded') : a.primary ? t('primaryRole') : undefined}
                quiet={left}
                path={`/people/${a.person}`}
                onPress={() => navigate(`/people/${a.person}`)}
              />
            )
          })}
        </List>
      ) : (
        <Text tone="muted">{t('noPeopleHere')}</Text>
      )}
    </Section>
  )
}

/** The deals of an organization or person, with the open sum per currency. */
export function RecordDeals({ target, compact, onAdd, onMore }: { target: { organization?: string; person?: string }; compact?: boolean; onAdd?: () => void; onMore?: () => void }) {
  const { t, money, sums, date } = useCrm()
  const { word, showsDeals } = useSetup()
  const navigate = useNavigate()
  const { data, loading } = useReadAction<{ rows: DealRow[]; total: number; sums: Sum[] }>(app, 'listDealsView', { ...target, sort: 'updatedAt', direction: 'desc', limit: compact ? 5 : 100 }, { collections: DEAL_COLLECTIONS })
  const open = useReadAction<{ total: number; sums: Sum[] }>(app, 'listDealsView', { ...target, state: 'open', limit: 1 }, { collections: DEAL_COLLECTIONS })
  const rows = data?.rows ?? []
  const openText = open.data?.total ? t('openDealsSum', { count: open.data.total, sum: sums(open.data.sums) || '—' }) : undefined
  if (!showsDeals) return null
  return (
    <Section
      title={word('deals')}
      description={openText}
      actions={
        compact && (data?.total ?? 0) > rows.length ? (
          <Button variant="ghost" onPress={onMore}>
            {t('showAll')}
          </Button>
        ) : onAdd ? (
          <Button icon="add" onPress={onAdd}>
            {word('newDeal')}
          </Button>
        ) : undefined
      }
    >
      {loading && !data ? (
        <Skeleton variant="list" lines={3} />
      ) : rows.length ? (
        <List>
          {rows.map((d) => (
            <ListItem
              key={d.id}
              icon="briefcase"
              title={d.title}
              subtitle={[target.organization ? d.personName : d.organizationName, d.closeDate ? t('closesOn', { date: date(d.closeDate) }) : ''].filter(Boolean).join(' · ') || undefined}
              meta={typeof d.amount === 'number' && d.currency ? money(d.amount, d.currency) : undefined}
              properties={[{ type: 'tag', label: t(stateKey(d.state)), color: d.state === 'won' ? '#16a34a' : d.state === 'lost' ? '#dc2626' : '#2563eb', name: t('dealState') }]}
              {...(d.owner ? { person: d.owner } : {})}
              path={`/deals/${d.id}`}
              onPress={() => navigate(`/deals/${d.id}`)}
            />
          ))}
        </List>
      ) : (
        <Text tone="muted">{word('noDealsHere')}</Text>
      )}
    </Section>
  )
}

function OrgHistory({ org }: { org: Rec<'organizations'> }) {
  const { t } = useCrm()
  const { labels, formatValue, hide } = useAuditLabels('organizations')
  return (
    <Section title={t('history')}>
      <AuditLog app={app} collection="organizations" id={org.id} version={org.version} appName={t('appName')} labels={labels} formatValue={formatValue} hide={hide} />
    </Section>
  )
}
