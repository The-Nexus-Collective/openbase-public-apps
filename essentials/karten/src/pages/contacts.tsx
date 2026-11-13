import { useMemo, useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { useAction, useCollection, useMe } from '@openbase/app-sdk/react'
import {
  Button,
  Dialog,
  EmptyState,
  FileField,
  List,
  ListItem,
  Page,
  Pane,
  Select,
  SelectionBar,
  Split,
  Stack,
  Switch,
  Table,
  Text,
  TextField,
  notify,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { FIELD_KEY, type Locale } from '../../shared/catalog'
import { CONTACTS_QUERY, errorText, type ContactRow } from '../data'
import { fill, useStrings } from '../i18n'
import { LANGUAGE_OPTIONS } from '../options'

const ALL = '*'
const OPT_OUTS = '!'
const SAMPLE = 'email;first_name;last_name;company;language;personal_line;groups\nanna@example.com;Anna;Weber;Weber GmbH;de;Danke für das tolle Jahr!;Kunden|VIP'

/** Own fields as lines of "KEY: value", the way people type them. */
function fieldsText(values: Record<string, string> | null | undefined): string {
  return Object.entries(values ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
}

function parseFields(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const at = line.indexOf(':')
    if (at < 1) continue
    const key = line.slice(0, at).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_')
    const value = line.slice(at + 1).trim()
    if (FIELD_KEY.test(key) && value && Object.keys(out).length < 20) out[key] = value.slice(0, 500)
  }
  return out
}

function ContactDialog({ contact, onClose }: { contact: ContactRow | null; onClose: () => void }) {
  const t = useStrings()
  const { insert, update } = useCollection(app, 'contacts', CONTACTS_QUERY)
  const [firstName, setFirstName] = useState(contact?.firstName ?? '')
  const [lastName, setLastName] = useState(contact?.lastName ?? '')
  const [email, setEmail] = useState(contact?.emailAddress ?? '')
  const [company, setCompany] = useState(contact?.company ?? '')
  const [language, setLanguage] = useState<Locale>(contact?.language ?? 'de')
  const [personalLine, setPersonalLine] = useState(contact?.personalLine ?? '')
  const [doNotEmail, setDoNotEmail] = useState(!!contact?.doNotEmail)
  const [notes, setNotes] = useState(contact?.notes ?? '')
  const [fields, setFields] = useState(fieldsText(contact?.values))
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const save = () => {
    const data = { firstName, lastName, emailAddress: email.trim().toLowerCase(), company, language, personalLine, doNotEmail, notes, values: parseFields(fields) }
    const done = contact ? update(contact.id, data) : insert(data)
    done.then(onClose).catch((err: unknown) => void notify(errorText(t, err)))
  }
  return (
    <Dialog
      open
      side="right"
      title={contact ? [contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.emailAddress : t.contacts.add}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" disabled={!valid} onPress={save}>{t.common.save}</Button>
        </>
      }
    >
      <Stack gap="md">
        <TextField label={t.contacts.email} type="email" value={email} autoFocus={!contact} error={email && !valid ? t.design.errors.bad_email : undefined} onChange={setEmail} />
        <Stack direction="horizontal" gap="sm">
          <Stack grow>
            <TextField label={t.contacts.firstName} value={firstName} onChange={setFirstName} />
          </Stack>
          <Stack grow>
            <TextField label={t.contacts.lastName} value={lastName} onChange={setLastName} />
          </Stack>
        </Stack>
        <TextField label={t.contacts.company} value={company} onChange={setCompany} />
        <Select label={t.contacts.language} value={language} options={LANGUAGE_OPTIONS} onChange={(v) => setLanguage(v as Locale)} />
        <TextField label={t.contacts.personalLine} description={t.contacts.personalLineHint} multiline value={personalLine} onChange={setPersonalLine} />
        <TextField label={t.contacts.fields} description="KEY: value" multiline value={fields} onChange={setFields} />
        <Switch label={t.contacts.doNotEmail} description={t.contacts.doNotEmailHint} checked={doNotEmail} onChange={setDoNotEmail} />
        <TextField label={t.contacts.notes} multiline value={notes} onChange={setNotes} />
      </Stack>
    </Dialog>
  )
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const t = useStrings()
  const run = useAction<{ created: number; skipped: number; invalidRows: number[] }>(app, 'importContacts')
  const [file, setFile] = useState<FileRef | null>(null)
  const [csv, setCsv] = useState('')
  const [group, setGroup] = useState('')
  const [result, setResult] = useState<string | null>(null)
  const go = () =>
    void run
      .run({ ...(file ? { file } : { csv }), ...(group.trim() ? { group: group.trim() } : {}) })
      .then((r) => setResult(fill(t.contacts.imported, { created: r.created, skipped: r.skipped, invalid: r.invalidRows.length })))
      .catch((err: unknown) => void notify(errorText(t, err)))
  return (
    <Dialog
      open
      size="lg"
      title={t.contacts.importTitle}
      description={t.contacts.importHint}
      onClose={onClose}
      actions={
        result ? (
          <Button variant="primary" onPress={onClose}>{t.common.close}</Button>
        ) : (
          <>
            <Button variant="secondary" onPress={onClose}>{t.common.cancel}</Button>
            <Button variant="primary" icon="upload" loading={run.loading} disabled={!file && !csv.trim()} onPress={go}>{t.contacts.import}</Button>
          </>
        )
      }
    >
      {result ? (
        <Text>{result}</Text>
      ) : (
        <Stack gap="md">
          <FileField label={t.contacts.file} collection="imports" field="file" accept={['text/csv', 'text/plain', '.csv']} value={file} onChange={setFile} />
          {file ? null : (
            <>
              <TextField label={t.contacts.paste} multiline value={csv} placeholder={SAMPLE} onChange={setCsv} />
              <Button size="sm" variant="ghost" onPress={() => setCsv(SAMPLE)}>{t.contacts.sample}</Button>
            </>
          )}
          <TextField label={t.contacts.group} value={group} onChange={setGroup} />
        </Stack>
      )}
    </Dialog>
  )
}

function GroupDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const t = useStrings()
  const { insert } = useCollection(app, 'groups', { orderBy: { field: 'name', direction: 'asc' }, limit: 200 })
  const [name, setName] = useState('')
  return (
    <Dialog
      open
      size="sm"
      title={t.contacts.newGroup}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>{t.common.cancel}</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            onPress={() =>
              void insert({ name: name.trim() })
                .then((g) => onCreated(g.id))
                .catch((err: unknown) => void notify(errorText(t, err)))
            }
          >
            {t.common.create}
          </Button>
        </>
      }
    >
      <TextField label={t.contacts.groupName} value={name} autoFocus onChange={setName} />
    </Dialog>
  )
}

/** The company's contacts for campaigns: import, groups, own fields and who asked for no more mail. */
export function ContactsPage() {
  const t = useStrings()
  const me = useMe(app)
  const { items: contacts, loading } = useCollection(app, 'contacts', CONTACTS_QUERY)
  const { items: groups } = useCollection(app, 'groups', { orderBy: { field: 'name', direction: 'asc' }, limit: 200 })
  const { items: memberships } = useCollection(app, 'memberships', { limit: 20000 })
  const { items: optOuts } = useCollection(app, 'optOuts', { orderBy: { field: 'at', direction: 'desc' }, limit: 5000 })
  const members = useAction(app, 'setGroupMembers')
  const removeContacts = useAction(app, 'deleteContacts')
  const removeGroup = useAction(app, 'deleteGroup')
  const [group, setGroup] = useState(ALL)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<ContactRow | null | undefined>(undefined)
  const [importing, setImporting] = useState(false)
  const [newGroup, setNewGroup] = useState(false)
  const [target, setTarget] = useState('')
  const [confirm, setConfirm] = useState(false)
  const failed = (err: unknown) => void notify(errorText(t, err))

  const byGroup = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const x of memberships) {
      const set = m.get(x.group) ?? new Set<string>()
      set.add(x.contact)
      m.set(x.group, set)
    }
    return m
  }, [memberships])
  const groupNames = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups])
  const groupsOf = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const x of memberships) m.set(x.contact, [...(m.get(x.contact) ?? []), groupNames.get(x.group) ?? ''])
    return m
  }, [memberships, groupNames])
  const opted = useMemo(() => new Set(optOuts.map((o) => o.emailAddress)), [optOuts])
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    const inGroup = group !== ALL && group !== OPT_OUTS ? byGroup.get(group) : null
    return contacts
      .filter((c) => (inGroup ? inGroup.has(c.id) : true))
      .filter((c) => !q || `${c.firstName ?? ''} ${c.lastName ?? ''} ${c.emailAddress} ${c.company ?? ''}`.toLowerCase().includes(q))
  }, [contacts, group, query, byGroup])

  if (me.access && !me.access.roles.includes('campaigns')) {
    return (
      <Page title={t.titles.contacts} icon="contact">
        <EmptyState icon="lock" title={t.contacts.noRole} />
      </Page>
    )
  }

  const inGroup = group !== ALL && group !== OPT_OUTS
  return (
    <Page
      title={t.titles.contacts}
      icon="contact"
      width="full"
      actions={
        <>
          <Button variant="secondary" icon="upload" onPress={() => setImporting(true)}>{t.contacts.import}</Button>
          <Button variant="primary" icon="plus" onPress={() => setEditing(null)}>{t.contacts.add}</Button>
        </>
      }
    >
      <Split sizes={[24, 76]} resizable fill>
        <Pane minSize={18} label={t.contacts.groups}>
          <Stack gap="sm">
            <List>
              <ListItem title={t.contacts.allGroups} icon="users" meta={String(contacts.length)} selected={group === ALL} onPress={() => setGroup(ALL)} />
              {groups.map((g) => (
                <ListItem
                  key={g.id}
                  title={g.name}
                  icon="folder"
                  meta={String(byGroup.get(g.id)?.size ?? 0)}
                  selected={group === g.id}
                  onPress={() => setGroup(g.id)}
                  menu={[{ id: 'delete', label: t.contacts.deleteGroup, icon: 'trash', tone: 'danger' }]}
                  onMenuSelect={() =>
                    void removeGroup
                      .run({ group: g.id })
                      .then(() => setGroup(ALL))
                      .catch(failed)
                  }
                />
              ))}
              <ListItem title={t.contacts.optOuts} icon="mail-x" meta={String(optOuts.length)} selected={group === OPT_OUTS} onPress={() => setGroup(OPT_OUTS)} />
            </List>
            <Button size="sm" variant="ghost" icon="plus" onPress={() => setNewGroup(true)}>{t.contacts.newGroup}</Button>
          </Stack>
        </Pane>
        <Pane minSize={40} label={t.titles.contacts}>
          {group === OPT_OUTS ? (
            <Stack gap="md">
              <Text tone="muted">{t.contacts.optOutsHint}</Text>
              {optOuts.length ? (
                <Table
                  columns={[
                    { key: 'email', label: t.contacts.email },
                    { key: 'at', label: t.contacts.since, type: 'date' },
                  ]}
                  rows={optOuts.map((o) => ({ id: o.id, email: o.emailAddress, at: o.at }))}
                />
              ) : (
                <EmptyState icon="mail-check" title={t.contacts.noOptOuts} />
              )}
            </Stack>
          ) : !loading && !contacts.length ? (
            <Stack gap="md" align="center">
              <EmptyState icon="contact" title={t.contacts.empty} description={t.contacts.emptyText} />
              <Button variant="primary" icon="upload" onPress={() => setImporting(true)}>{t.contacts.import}</Button>
            </Stack>
          ) : (
            <Stack gap="md">
              <TextField placeholder={t.common.search} value={query} onChange={setQuery} />
              {selected.length ? (
                <SelectionBar count={selected.length} label={fill(t.contacts.selected, { n: selected.length })} onClear={() => setSelected([])}>
                  <Select value={target} placeholder={t.contacts.addToGroup} options={groups.map((g) => ({ value: g.id, label: g.name }))} onChange={setTarget} />
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!target}
                    loading={members.loading}
                    onPress={() =>
                      void members
                        .run({ group: target, add: selected, remove: [] })
                        .then(() => setSelected([]))
                        .catch(failed)
                    }
                  >
                    {t.contacts.addToGroup}
                  </Button>
                  {inGroup ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={members.loading}
                      onPress={() =>
                        void members
                          .run({ group, add: [], remove: selected })
                          .then(() => setSelected([]))
                          .catch(failed)
                      }
                    >
                      {t.contacts.removeFromGroup}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="danger" icon="trash" onPress={() => setConfirm(true)}>{t.contacts.deleteSelected}</Button>
                </SelectionBar>
              ) : null}
              <Table
                selectable
                selected={selected}
                onSelectionChange={setSelected}
                onRowPress={(id) => setEditing(contacts.find((c) => c.id === id) ?? undefined)}
                columns={[
                  { key: 'name', label: t.contacts.firstName },
                  { key: 'email', label: t.contacts.email, type: 'subtitle' },
                  { key: 'company', label: t.contacts.company },
                  { key: 'groups', label: t.contacts.groups, type: 'tag' },
                  { key: 'mail', label: t.contacts.doNotEmail, type: 'badge', tones: { [t.contacts.doNotEmail]: 'warning', [t.contacts.optOuts]: 'danger' } },
                ]}
                rows={rows.map((c) => ({
                  id: c.id,
                  name: [c.firstName, c.lastName].filter(Boolean).join(' ') || c.emailAddress,
                  email: c.emailAddress,
                  company: c.company ?? '',
                  groups: (groupsOf.get(c.id) ?? []).filter(Boolean).join(', '),
                  mail: opted.has(c.emailAddress) ? t.contacts.optOuts : c.doNotEmail ? t.contacts.doNotEmail : '',
                }))}
                caption={fill(t.home.recipients, { n: rows.length })}
              />
            </Stack>
          )}
        </Pane>
      </Split>
      {editing !== undefined ? <ContactDialog key={editing?.id ?? 'new'} contact={editing} onClose={() => setEditing(undefined)} /> : null}
      {importing ? <ImportDialog onClose={() => setImporting(false)} /> : null}
      {newGroup ? (
        <GroupDialog
          onClose={() => setNewGroup(false)}
          onCreated={(id) => {
            setNewGroup(false)
            setGroup(id)
          }}
        />
      ) : null}
      <Dialog
        open={confirm}
        size="sm"
        title={t.contacts.deleteSelected}
        description={fill(t.contacts.deleteConfirm, { n: selected.length })}
        onClose={() => setConfirm(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setConfirm(false)}>{t.common.cancel}</Button>
            <Button
              variant="danger"
              loading={removeContacts.loading}
              onPress={() =>
                void removeContacts
                  .run({ contacts: selected })
                  .then(() => {
                    setSelected([])
                    setConfirm(false)
                  })
                  .catch(failed)
              }
            >
              {t.common.delete}
            </Button>
          </>
        }
      />
    </Page>
  )
}
