import { useEffect, useState, type ReactNode } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { AuditLog, Banner, Button, Checkbox, CustomFields, Dialog, Disclosure, EmptyState, Extensions, Form, List, ListItem, Menu, Page, Properties, Property, Section, Skeleton, Stack, Tabs, Text, TextField, isExtensionTab, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { FORMS_OF_ADDRESS, LEGAL_BASES, PERSON_KINDS } from '../../shared/constants'
import { ConfirmDialog, MergeDialog, NewDealDialog, RecordPicker, type Picked } from '../components/dialogs'
import { ExternalIdsSection, MailDialog, NotesSection, TasksSection, TimelineSection } from '../components/record-parts'
import { attempt, languageOptions, legalBasisKey, PERSON_STATE_TONES, stateKey, todayIso, useCrm, useSetup, type Crm, type Rec } from '../lib'
import { ConsentView } from './consent'
import { useAuditLabels } from './history'
import { MergedBanner, RecordDeals } from './organization'

type Dialog = null | 'deal' | 'merge' | 'former' | 'erase' | 'mail' | 'job' | 'link'

export function PersonPage({ params }: { params: Record<string, string> }) {
  const crm = useCrm()
  const { t, editor, admin } = crm
  const setup = useSetup()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const found = useCollection(app, 'people', { where: { id }, limit: 1 })
  const person = found.items[0] ?? null
  const [tab, setTab] = useState<string>('overview')
  const [dialog, setDialog] = useState<Dialog>(null)
  const reactivate = useAction(app, 'reactivatePerson')
  const former = useAction(app, 'markPersonFormer')
  const erase = useAction(app, 'erasePerson')
  const markCustomer = useAction(app, 'markPersonCustomer')
  const revertToProspect = useAction(app, 'revertPersonToProspect')
  const crumbs = [{ label: t('people'), path: '/people' }]

  if (found.loading) {
    return (
      <Page title={t('person')} breadcrumbs={crumbs}>
        <Skeleton lines={8} />
      </Page>
    )
  }
  if (!person) {
    return (
      <Page title={t('person')} breadcrumbs={crumbs}>
        <EmptyState icon="lock" title={t('recordNotFound')} description={t('recordNotFoundHint')} />
      </Page>
    )
  }
  if (person.state === 'erased') {
    return (
      <Page title={t('erasedPersonTitle')} breadcrumbs={crumbs} icon="user">
        <EmptyState icon="lock" title={t('erasedPersonTitle')} description={t('erasedPersonBody', { date: crm.dateTime(person.erasedAt) })} />
      </Page>
    )
  }

  const merged = person.state === 'merged'
  const canEdit = editor && !merged
  const works = setup.customers !== 'private' || person.kind === 'business' || Boolean(person.organization)
  const tabs = [
    { value: 'overview', label: t('overview') },
    { value: 'timeline', label: t('timeline') },
    { value: 'notes', label: t('notes') },
    { value: 'tasks', label: t('tasks') },
    { value: 'consent', label: t('consent') },
    { value: 'history', label: t('history') },
  ]
  const actions = canEdit ? (
    <Stack direction="horizontal" gap="sm">
      <Button icon="mail" onPress={() => setDialog('mail')}>
        {t('sendMail')}
      </Button>
      <Menu
        label={t('actions')}
        icon="more"
        items={[
          ...(setup.showsDeals ? [{ id: 'deal', label: setup.word('newDeal'), icon: 'briefcase' }] : []),
          ...(person.state === 'prospect' ? [{ id: 'customer', label: t('markCustomer'), icon: 'star' }] : []),
          ...(person.state === 'customer' ? [{ id: 'prospect', label: t('revertToProspect'), icon: 'undo' }] : []),
          ...(works ? [{ id: 'job', label: t('jobChange'), icon: 'arrow-right' }, { id: 'link', label: t('linkOrganization'), icon: 'building' }] : []),
          { type: 'separator' },
          { id: 'merge', label: t('mergeAction'), icon: 'layers' },
          ...(admin && person.state !== 'former' ? [{ id: 'former', label: t('markFormer'), icon: 'archive' }] : []),
          ...(admin && person.state === 'former' ? [{ id: 'reactivate', label: t('reactivate'), icon: 'restore' }] : []),
          ...(person.primaryEmail ? [{ id: 'copyEmail', label: t('copyEmail'), icon: 'copy', copy: person.primaryEmail }] : []),
          { id: 'copy', label: t('copyLink'), icon: 'link', share: { path: `/people/${person.id}`, title: person.name } },
          ...(admin ? [{ type: 'separator' as const }, { id: 'erase', label: t('erasePerson'), icon: 'trash', tone: 'danger' as const }] : []),
        ]}
        onSelect={(choice) => {
          if (choice === 'reactivate') void attempt(t, () => reactivate.run({ person: person.id }), t('reactivated'))
          else if (choice === 'customer') void attempt(t, () => markCustomer.run({ person: person.id }), t('markedCustomer'))
          else if (choice === 'prospect') void attempt(t, () => revertToProspect.run({ person: person.id }), t('revertedToProspect'))
          else if (choice !== 'copy' && choice !== 'copyEmail') setDialog(choice as Dialog)
        }}
      />
    </Stack>
  ) : undefined

  return (
    <Page
      title={person.name}
      subtitle={[person.customerNumber ? t('customerNumberShort', { number: person.customerNumber }) : '', person.primaryEmail ?? ''].filter(Boolean).join(' · ') || undefined}
      icon="user"
      breadcrumbs={crumbs}
      documentTitle={person.name}
      actions={actions}
    >
      <Stack gap="lg">
        {merged ? <MergedBanner crm={crm} into={person.mergedInto ?? null} person /> : null}
        <Tabs value={tab} tabs={tabs} label={t('person')} extensions={{ collection: 'people', id: person.id }} onChange={setTab} />
        {isExtensionTab(tab) ? <Extensions collection="people" id={person.id} tab={tab} /> : null}
        {tab === 'overview' ? <Overview crm={crm} person={person} canEdit={canEdit} works={works} onJobChange={() => setDialog('job')} onLink={() => setDialog('link')} onDeal={() => setDialog('deal')} /> : null}
        {tab === 'timeline' ? <TimelineSection target={{ person: person.id }} editable={canEdit} /> : null}
        {tab === 'notes' ? <NotesSection target={{ person: person.id }} editable={canEdit} /> : null}
        {tab === 'tasks' ? <TasksSection target={{ person: person.id }} editable={canEdit} /> : null}
        {tab === 'consent' ? <ConsentView person={person} canEdit={canEdit} /> : null}
        {tab === 'history' ? <PersonHistory person={person} /> : null}
      </Stack>
      <NewDealDialog open={dialog === 'deal'} person={{ id: person.id, name: person.name }} onClose={() => setDialog(null)} onCreated={(dealId) => navigate(`/deals/${dealId}`)} />
      <MergeDialog open={dialog === 'merge'} kind="person" record={{ id: person.id, name: person.name }} onClose={() => setDialog(null)} onMerged={(survivor) => navigate(`/people/${survivor}`)} />
      <MailDialog open={dialog === 'mail'} to={person.primaryEmail ? [person.primaryEmail] : []} target={{ person: person.id }} onClose={() => setDialog(null)} />
      <JobChangeDialog open={dialog === 'job' || dialog === 'link'} person={person} change={dialog === 'job'} onClose={() => setDialog(null)} />
      <ConfirmDialog
        open={dialog === 'former'}
        title={t('markFormerTitle')}
        body={t('markFormerPersonBody', { name: person.name })}
        confirmLabel={t('markFormer')}
        onClose={() => setDialog(null)}
        onConfirm={() => attempt(t, () => former.run({ person: person.id }), t('markedFormer'))}
      />
      <ConfirmDialog
        open={dialog === 'erase'}
        danger
        title={t('eraseTitle')}
        body={t('eraseBody', { name: person.name })}
        confirmLabel={t('eraseNow')}
        confirmWord={person.name}
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          const ok = await attempt(t, () => erase.run({ person: person.id }), t('erased'))
          if (ok) navigate('/people')
          return ok
        }}
      />
    </Page>
  )
}

/**
 * What a small team needs first: how to reach the person, where they live, what is due and what
 * happened. Roles, deals and the rarer fields follow only where the workspace uses them (ADR 0095 §14).
 */
function Overview({ crm, person, canEdit, works, onJobChange, onLink, onDeal }: { crm: Crm; person: Rec<'people'>; canEdit: boolean; works: boolean; onJobChange: () => void; onLink: () => void; onDeal: () => void }) {
  const { t, admin, locale } = crm
  const update = useAction(app, 'updatePerson')
  const save = (field: string) => (value: string | string[]) => void attempt(t, () => update.run({ person: person.id, [field]: typeof value === 'string' ? value.trim() || null : value }))
  const locked = new Set(person.locked ?? [])
  const lockNote = (field: string) => (locked.has(field) ? t('lockedNote') : undefined)
  const kindLabel = (kind: string) => (kind === 'private' ? t('consumer') : t('business'))
  return (
    <Stack gap="lg">
      <Identities crm={crm} person={person} canEdit={canEdit}>
        <Properties>
          <Property label={t('address')} value={person.address ?? ''} multiline readOnly={!canEdit} note={lockNote('address')} onChange={canEdit ? save('address') : undefined} />
          <Property
            label={t('customerType')}
            type="select"
            value={person.kind ?? (person.organization ? 'business' : 'private')}
            options={PERSON_KINDS.map((k) => ({ value: k, label: kindLabel(k) }))}
            readOnly={!canEdit}
            onChange={canEdit ? save('kind') : undefined}
          />
          <Property label={t('lifecycle')} type="badge" value={t(stateKey(person.state))} tones={{ [t(stateKey(person.state))]: PERSON_STATE_TONES[person.state] }} readOnly />
          {person.customerNumber || admin ? (
            <Property label={t('customerNumber')} value={person.customerNumber ?? ''} placeholder={t('customerNumberNone')} readOnly={!(canEdit && admin)} onChange={canEdit && admin ? save('customerNumber') : undefined} />
          ) : null}
          <Property label={t('owner')} type="person" value={person.owner ?? ''} readOnly={!canEdit} note={lockNote('owner')} onChange={canEdit ? save('owner') : undefined} />
        </Properties>
      </Identities>
      <TasksSection target={{ person: person.id }} editable={canEdit} />
      <TimelineSection target={{ person: person.id }} editable={canEdit} limit={5} />
      {works ? <Roles crm={crm} person={person} canEdit={canEdit} onJobChange={onJobChange} onLink={onLink} /> : null}
      <RecordDeals target={{ person: person.id }} compact onAdd={canEdit ? onDeal : undefined} />
      <Disclosure title={t('moreDetails')}>
        <Stack gap="lg">
          <Properties>
            <Property label={t('name')} value={person.name} readOnly={!canEdit} onChange={canEdit ? save('name') : undefined} />
            <Property label={t('salutation')} value={person.salutation ?? ''} placeholder={t('salutationExample')} readOnly={!canEdit} note={lockNote('salutation')} onChange={canEdit ? save('salutation') : undefined} />
            <Property label={t('givenName')} value={person.givenName ?? ''} readOnly={!canEdit} note={lockNote('givenName')} onChange={canEdit ? save('givenName') : undefined} />
            <Property label={t('familyName')} value={person.familyName ?? ''} readOnly={!canEdit} note={lockNote('familyName')} onChange={canEdit ? save('familyName') : undefined} />
            <Property
              label={t('formOfAddress')}
              type="select"
              value={person.formOfAddress ?? ''}
              options={FORMS_OF_ADDRESS.map((v) => ({ value: v, label: t(`formOfAddress.${v}`) }))}
              readOnly={!canEdit}
              note={lockNote('formOfAddress')}
              onChange={canEdit ? save('formOfAddress') : undefined}
            />
            <Property
              label={t('language')}
              type="select"
              value={person.language ?? ''}
              placeholder={t('languageNone')}
              options={languageOptions(locale, person.language)}
              readOnly={!canEdit}
              note={lockNote('language')}
              onChange={canEdit ? save('language') : undefined}
              onOptionCreate={canEdit ? (tag) => save('language')(tag) : undefined}
            />
            <Property label={t('linkedin')} type="url" value={person.linkedinUrl ?? ''} readOnly={!canEdit} note={lockNote('linkedinUrl')} onChange={canEdit ? save('linkedinUrl') : undefined} />
            {admin ? <Property label={t('privatePhone')} value={person.privatePhone ?? ''} readOnly={!canEdit} onChange={canEdit ? save('privatePhone') : undefined} /> : null}
            {admin ? <Property label={t('birthday')} type="date" value={person.birthday ?? ''} readOnly={!canEdit} onChange={canEdit ? save('birthday') : undefined} /> : null}
          </Properties>
          <CustomFields app={app} collection="people" record={person} readOnly={!canEdit} />
          <ExternalIdsSection target={{ person: person.id }} ids={person.externalIds ?? []} editable={canEdit} />
        </Stack>
      </Disclosure>
    </Stack>
  )
}

function Identities({ crm, person, canEdit, children }: { crm: Crm; person: Rec<'people'>; canEdit: boolean; children?: ReactNode }) {
  const { t } = crm
  const emails = useCollection(app, 'personEmails', { where: { person: person.id }, orderBy: { field: 'address' }, limit: 50 })
  const phones = useCollection(app, 'personPhones', { where: { person: person.id }, orderBy: { field: 'number' }, limit: 50 })
  const addEmail = useAction(app, 'addPersonEmail')
  const removeEmail = useAction(app, 'removePersonEmail')
  const addPhone = useAction(app, 'addPersonPhone')
  const removePhone = useAction(app, 'removePersonPhone')
  return (
    <Section title={t('contact')}>
      <Stack gap="md">
        <List {...(canEdit ? { onAdd: (email: string) => void attempt(t, () => addEmail.run({ person: person.id, email: email.trim() })), addLabel: t('addEmail') } : {})}>
          {emails.items.map((e) => (
            <ListItem
              key={e.id}
              icon="mail"
              title={e.address}
              meta={e.primary ? t('primary') : undefined}
              menu={[
                { id: 'copy', label: t('copyEmail'), icon: 'copy', copy: e.address },
                ...(canEdit && !e.primary ? [{ id: 'primary', label: t('makePrimary'), icon: 'star' }] : []),
                ...(canEdit ? [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' as const }] : []),
              ]}
              onMenuSelect={(choice) => {
                if (choice === 'primary') void attempt(t, () => addEmail.run({ person: person.id, email: e.address, primary: true }))
                if (choice === 'remove') void attempt(t, () => removeEmail.run({ person: person.id, email: e.address }))
              }}
            />
          ))}
        </List>
        <List {...(canEdit ? { onAdd: (number: string) => void attempt(t, () => addPhone.run({ person: person.id, number: number.trim() })), addLabel: t('addPhone') } : {})}>
          {phones.items.map((p) => (
            <ListItem
              key={p.id}
              icon="phone"
              title={p.number}
              subtitle={p.label ?? undefined}
              meta={p.primary ? t('primary') : undefined}
              menu={[
                { id: 'copy', label: t('copyPhone'), icon: 'copy', copy: p.number },
                ...(canEdit && !p.primary ? [{ id: 'primary', label: t('makePrimary'), icon: 'star' }] : []),
                ...(canEdit ? [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' as const }] : []),
              ]}
              onMenuSelect={(choice) => {
                if (choice === 'primary') void attempt(t, () => addPhone.run({ person: person.id, number: p.number, primary: true }))
                if (choice === 'remove') void attempt(t, () => removePhone.run({ person: person.id, phone: p.id }))
              }}
            />
          ))}
        </List>
        {children}
      </Stack>
    </Section>
  )
}

/** The person's roles at organizations with their dates: current ones first, then the job history. */
function Roles({ crm, person, canEdit, onJobChange, onLink }: { crm: Crm; person: Rec<'people'>; canEdit: boolean; onJobChange: () => void; onLink: () => void }) {
  const { t, date } = crm
  const navigate = useNavigate()
  const affs = useCollection(app, 'affiliations', { where: { person: person.id }, limit: 100 })
  const orgIds = [...new Set(affs.items.map((a) => a.organization))].slice(0, 50)
  const orgs = useCollection(app, 'organizations', { where: { id: { in: orgIds } }, limit: 50 })
  const update = useAction(app, 'updateAffiliation')
  const end = useAction(app, 'endAffiliation')
  const [editing, setEditing] = useState<Rec<'affiliations'> | null>(null)
  const today = todayIso()
  const isCurrent = (a: Rec<'affiliations'>) => !a.ended && (!a.validTo || a.validTo >= today)
  const sorted = [...affs.items].sort((a, b) => Number(isCurrent(b)) - Number(isCurrent(a)) || Number(Boolean(b.primary)) - Number(Boolean(a.primary)) || (b.validFrom ?? '').localeCompare(a.validFrom ?? ''))
  const period = (a: Rec<'affiliations'>) =>
    a.validFrom && a.validTo ? t('periodFromTo', { from: date(a.validFrom), to: date(a.validTo) }) : a.validFrom ? t('periodSince', { from: date(a.validFrom) }) : a.validTo ? t('periodUntil', { to: date(a.validTo) }) : undefined
  return (
    <Section
      title={t('roles')}
      description={person.kind === 'private' ? t('privateCustomerHint') : undefined}
      actions={
        canEdit ? (
          <Menu
            label={t('changeRole')}
            icon="add"
            items={[
              { id: 'job', label: t('jobChange'), icon: 'arrow-right', disabled: !sorted.some(isCurrent) },
              { id: 'link', label: t('linkOrganization'), icon: 'building' },
            ]}
            onSelect={(id) => (id === 'job' ? onJobChange() : onLink())}
          />
        ) : undefined
      }
    >
      {affs.loading ? (
        <Skeleton variant="list" lines={2} />
      ) : sorted.length ? (
        <List>
          {sorted.map((a) => {
            const org = orgs.items.find((o) => o.id === a.organization)
            const current = isCurrent(a)
            return (
              <ListItem
                key={a.id}
                icon="building"
                title={org?.name ?? t('hiddenRecord')}
                subtitle={[a.title, period(a)].filter(Boolean).join(' · ') || undefined}
                meta={!current ? t('roleEnded') : a.primary ? t('primaryRole') : undefined}
                quiet={!current}
                path={`/organizations/${a.organization}`}
                onPress={() => navigate(`/organizations/${a.organization}`)}
                {...(canEdit
                  ? {
                      menu: [
                        { id: 'edit', label: t('editRole'), icon: 'edit' },
                        ...(current && !a.primary ? [{ id: 'primary', label: t('makePrimaryRole'), icon: 'star' }] : []),
                        ...(current ? [{ id: 'end', label: t('endRoleToday'), icon: 'x' }] : []),
                      ],
                      onMenuSelect: (choice: string) => {
                        if (choice === 'edit') setEditing(a)
                        if (choice === 'primary') void attempt(t, () => update.run({ affiliation: a.id, primary: true }))
                        if (choice === 'end') void attempt(t, () => end.run({ affiliation: a.id }), t('roleEndedNotice'))
                      },
                    }
                  : {})}
              />
            )
          })}
        </List>
      ) : (
        <Text tone="muted">{t('noRoles')}</Text>
      )}
      <RoleEditDialog role={editing} onClose={() => setEditing(null)} />
    </Section>
  )
}

function RoleEditDialog({ role, onClose }: { role: Rec<'affiliations'> | null; onClose: () => void }) {
  const { t } = useCrm()
  const update = useAction(app, 'updateAffiliation')
  const [title, setTitle] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!role) return
    setTitle(role.title ?? '')
    setFrom(role.validFrom ?? '')
    setTo(role.validTo ?? '')
  }, [role])
  const bad = Boolean(from && to && to < from)
  async function submit() {
    if (!role || bad) return
    setBusy(true)
    const ok = await attempt(t, () => update.run({ affiliation: role.id, title: title.trim() || null, validFrom: from || null, validTo: to || null }))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={role !== null}
      title={t('editRole')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={bad}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('jobTitle')} value={title} onChange={setTitle} autoFocus />
          <TextField label={t('validFrom')} type="date" value={from} onChange={setFrom} />
          <TextField label={t('validTo')} type="date" value={to} error={bad ? t('datesOrder') : undefined} onChange={setTo} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** A job change ends the current main role on a day and starts the new one that day; linking adds a role without ending one. */
function JobChangeDialog({ open, person, change, onClose }: { open: boolean; person: Rec<'people'>; change: boolean; onClose: () => void }) {
  const { t } = useCrm()
  const affs = useCollection(app, 'affiliations', { where: { person: person.id }, limit: 100 })
  const link = useAction(app, 'linkAffiliation')
  const end = useAction(app, 'endAffiliation')
  const [org, setOrg] = useState<Picked | null>(null)
  const [title, setTitle] = useState('')
  const [day, setDay] = useState('')
  const [primary, setPrimary] = useState(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setOrg(null)
    setTitle('')
    setDay(todayIso())
    setPrimary(true)
  }, [open])
  const today = todayIso()
  const current = affs.items.find((a) => a.primary && !a.ended && (!a.validTo || a.validTo >= today)) ?? affs.items.find((a) => !a.ended && (!a.validTo || a.validTo >= today))
  async function submit() {
    if (!org || !day) return
    setBusy(true)
    const ok = await attempt(
      t,
      async () => {
        if (change && current) await end.run({ affiliation: current.id, validTo: day })
        await link.run({ person: person.id, organization: org.id, ...(title.trim() ? { title: title.trim() } : {}), primary: change ? true : primary, validFrom: day })
      },
      t('roleSaved'),
    )
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={change ? t('jobChange') : t('linkOrganization')}
      description={change ? t('jobChangeHint') : undefined}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!org || !day}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {change && current ? <Banner tone="info">{t('jobChangeEnds', { title: current.title ?? t('currentRole') })}</Banner> : null}
          <RecordPicker kind="organization" label={change ? t('newEmployer') : t('organization')} value={org} onChange={setOrg} />
          <TextField label={t('jobTitle')} value={title} onChange={setTitle} />
          <TextField label={change ? t('changeDay') : t('validFrom')} type="date" value={day} onChange={setDay} />
          {!change ? <Checkbox label={t('primaryRole')} checked={primary} onChange={setPrimary} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function PersonHistory({ person }: { person: Rec<'people'> }) {
  const { t } = useCrm()
  const { labels, formatValue, hide } = useAuditLabels('people')
  return (
    <Section title={t('history')}>
      <AuditLog app={app} collection="people" id={person.id} version={person.version} appName={t('appName')} labels={labels} formatValue={formatValue} hide={hide} />
    </Section>
  )
}

export function legalBasisOptions(t: Crm['t']) {
  return LEGAL_BASES.map((b) => ({ value: b, label: t(legalBasisKey(b)) }))
}
