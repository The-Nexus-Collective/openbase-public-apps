import { useEffect, useRef, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, List, ListItem, Page, Section, Select, Stack, Switch, Text, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { deleteLabelWithUndo, errorText, useBooks, useMarks, usePrefs } from '../contacts'
import { useT } from '../i18n'

export function SettingsPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const { prefs, save } = usePrefs()
  const booksR = useBooks()
  const marks = useMarks()
  const [newBook, setNewBook] = useState(false)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)

  async function removeLabel(l: { id: string; name: string }) {
    try {
      await deleteLabelWithUndo(marks, l, t)
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    }
  }

  return (
    <Page title={t('settings')} icon="settings">
      <Stack gap="lg">
        <Section title={t('general')}>
          <Stack gap="md">
            <Select
              label={t('sortBy')}
              value={prefs.sortBy}
              options={[
                { value: 'first', label: t('sortFirst') },
                { value: 'last', label: t('sortLast') },
              ]}
              onChange={(v) => void save({ sortBy: v as 'first' | 'last' })}
            />
            <Select
              label={t('nameFormat')}
              value={prefs.nameFormat}
              options={[
                { value: 'first', label: t('formatFirst') },
                { value: 'last', label: t('formatLast') },
              ]}
              onChange={(v) => void save({ nameFormat: v as 'first' | 'last' })}
            />
            <Switch label={t('showDirectory')} description={t('showDirectoryHint')} checked={prefs.directory} onChange={(on) => void save({ directory: on })} />
          </Stack>
        </Section>

        <Section
          title={t('addressBooks')}
          description={t('booksHint')}
          actions={
            booksR.writable.length ? (
              <Button variant="secondary" icon="add" onPress={() => setNewBook(true)}>
                {t('newBook')}
              </Button>
            ) : undefined
          }
        >
          {booksR.data && !booksR.books.length ? <Text tone="muted">{t('noBookHint')}</Text> : null}
          <List>
            {booksR.books.map((b) => (
              <ListItem
                key={b.id}
                icon={b.directory ? 'users' : b.own ? 'user' : 'users'}
                title={b.name}
                subtitle={b.directory ? t('directoryHint') : b.accountName}
                meta={b.isDefault && !b.directory ? t('defaultBook') : b.directory ? t('readOnly') : undefined}
                onPress={() => navigate(b.directory ? '/directory' : `/books/${encodeURIComponent(b.id)}`)}
              />
            ))}
          </List>
        </Section>

        <Section
          title={t('labels')}
          actions={
            <Button variant="secondary" icon="add" onPress={() => navigate('/new-label')}>
              {t('newLabel')}
            </Button>
          }
        >
          {marks.labels.length ? (
            <List>
              {marks.labels.map((l) => (
                <ListItem
                  key={l.id}
                  icon="tag"
                  title={l.name}
                  meta={String(marks.members.get(l.id)?.length ?? 0)}
                  onPress={() => navigate(`/labels/${encodeURIComponent(l.id)}`)}
                  menu={[
                    { id: 'rename', label: t('renameLabel'), icon: 'edit' },
                    { id: 'delete', label: t('deleteLabel'), icon: 'trash', tone: 'danger' },
                  ]}
                  onMenuSelect={(id) => (id === 'rename' ? setRenaming(l) : void removeLabel(l))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noLabels')}</Text>
          )}
        </Section>
      </Stack>
      <NewBookDialog open={newBook} onClose={() => setNewBook(false)} accounts={accountsOf(booksR.writable)} onCreated={() => void booksR.refresh()} />
      <LabelDialog
        open={renaming !== null}
        title={t('renameLabel')}
        initial={renaming?.name ?? ''}
        onClose={() => setRenaming(null)}
        onSave={async (name) => {
          if (renaming) await marks.renameLabel(renaming.id, name)
        }}
      />
    </Page>
  )
}

function accountsOf(books: { account: string; accountName: string; own: boolean }[]) {
  const out = new Map<string, { id: string; name: string; own: boolean }>()
  for (const b of books) if (!out.has(b.account)) out.set(b.account, { id: b.account, name: b.accountName, own: b.own })
  return [...out.values()].sort((a, b) => Number(b.own) - Number(a.own) || a.name.localeCompare(b.name))
}

function NewBookDialog({ open, onClose, accounts, onCreated }: { open: boolean; onClose: () => void; accounts: { id: string; name: string; own: boolean }[]; onCreated: () => void }) {
  const { t } = useT()
  const create = useAction<{ id: string }>(app, 'createBook')
  const [name, setName] = useState('')
  const [account, setAccount] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (open) {
      setName('')
      setAccount(accounts[0]?.id ?? '')
      setError(null)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  async function submit() {
    if (!name.trim()) return
    try {
      await create.run({ name: name.trim(), ...(account ? { account } : {}) })
      onCreated()
      onClose()
    } catch (err) {
      setError(errorText(err))
    }
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('newBook')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={create.loading} disabled={!name.trim()} onPress={() => void submit()}>
            {t('createBook')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          {error && <Banner tone="danger">{error}</Banner>}
          <TextField label={t('bookName')} value={name} onChange={setName} />
          {accounts.length > 1 && <Select label={t('account')} value={account} options={accounts.map((a) => ({ value: a.id, label: a.name }))} onChange={setAccount} />}
        </Stack>
      </Form>
    </Dialog>
  )
}

export function LabelDialog({ open, title, initial, onClose, onSave }: { open: boolean; title: string; initial: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const { t } = useT()
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) {
      setValue(initial)
      setError(null)
      setBusy(false)
    }
  }, [open, initial])
  async function submit() {
    const v = value.trim()
    if (!v) return
    setBusy(true)
    try {
      await onSave(v)
      onClose()
    } catch (err) {
      setError(/unique|exists|conflict|duplicate/i.test(errorText(err)) ? t('labelExists') : errorText(err))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!value.trim()} onPress={() => void submit()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('labelName')} value={value} error={error ?? undefined} onChange={setValue} />
      </Form>
    </Dialog>
  )
}

export function NewLabelPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const marks = useMarks()
  const created = useRef<string | null>(null)
  return (
    <Page title={t('newLabel')} icon="tag">
      <LabelDialog
        open
        title={t('newLabel')}
        initial=""
        onClose={() => navigate(created.current ? `/labels/${encodeURIComponent(created.current)}` : '/', { replace: true })}
        onSave={async (name) => {
          created.current = (await marks.createLabel(name)).id
        }}
      />
    </Page>
  )
}
