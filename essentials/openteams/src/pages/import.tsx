import { useEffect, useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import type { FileRef } from '@openbase/app-sdk'
import { Banner, Button, EmptyState, List, ListItem, notify, Page, PersonSelect, Progress, Section, Select, Stack, Stat, Text, UploadButton, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { type ImportPerson, type ImportView, undecidedPeople } from '../../shared/teams'
import { useT } from '../i18n'
import { errorText } from '../teams'

export function ImportsPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const me = useMe(app)
  const imports = useCollection(app, 'imports', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 20 })
  const start = useAction(app, 'startSlackImport')
  if (me.access && !me.access.isAdmin) return <EmptyState icon="lock" title={t('importAdminsOnly')} description={t('importAdminsOnlyText')} />
  const upload = async (files: FileRef[]) => {
    const file = files[0]
    if (!file) return
    try {
      const view = (await start.run({ file })) as ImportView
      navigate(`/import/${view.id}`)
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  return (
    <Page
      title={t('importTitle')}
      icon="upload"
      actions={<UploadButton label={t('importUpload')} icon="upload" variant="primary" collection="imports" field="file" accept={['application/zip', '.zip']} disabled={start.loading} onUpload={(files) => void upload(files)} />}
    >
      <Stack gap="md">
        <Text tone="muted">{t('importIntro')}</Text>
        {start.loading ? <Progress label={t('importReading')} /> : null}
        {imports.items.length ? (
          <List>
            {imports.items.map((i) => (
              <ListItem
                key={i.id}
                title={i.name || 'Slack'}
                subtitle={i.status === 'done' ? t('importDone') : i.status === 'running' ? t('importRunning') : t('importReady')}
                meta={new Date(i.createdAt).toLocaleDateString(locale)}
                icon="upload"
                onPress={() => navigate(`/import/${i.id}`)}
              />
            ))}
          </List>
        ) : null}
      </Stack>
    </Page>
  )
}

export function ImportPage({ params }: { params: Record<string, string> }) {
  const { t } = useT()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const found = useReadAction<ImportView>(app, 'slackImport', { id }, { collections: ['imports'] })
  const setPerson = useAction(app, 'setImportPerson')
  const decide = useAction(app, 'decideImportPerson')
  const rematch = useAction(app, 'rematchImportPeople')
  const assign = useAction(app, 'assignImportPerson')
  const runStep = useAction(app, 'runSlackImport')
  const discard = useAction(app, 'discardImport')
  const askForFiles = useAction(app, 'requestSlackFiles')
  const startFiles = useAction(app, 'fetchSlackFiles')
  const [live, setLive] = useState<ImportView | null>(null)
  const [running, setRunning] = useState(false)
  const [fetching, setFetching] = useState(false)
  const view = live ?? found.data ?? null
  const waitingFiles = view?.files.waiting ?? 0
  const refresh = found.refresh
  useEffect(() => {
    if (!fetching) return
    if (!waitingFiles) {
      setFetching(false)
      return
    }
    const timer = setInterval(() => void refresh(), 3000)
    return () => clearInterval(timer)
  }, [fetching, waitingFiles, refresh])
  if (!view) return found.error ? <EmptyState icon="upload" title={t('notFound')} description={errorText(found.error, t)} /> : <Progress label={t('loading')} />

  const run = async () => {
    setRunning(true)
    try {
      let next = view
      do {
        next = (await runStep.run({ id: view.id })) as ImportView
        setLive(next)
      } while (next.status !== 'done')
      notify({ message: t('importFinished'), tone: 'success' })
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    } finally {
      setRunning(false)
    }
  }
  const remove = async () => {
    try {
      await discard.run({ id: view.id })
      navigate('/import')
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const change = (next: ImportPerson[]) => setLive({ ...view, people: next, undecided: undecidedPeople(next).length })
  const choose = async (key: string, person: string) => {
    try {
      await setPerson.run({ id: view.id, key, person })
      change(view.people.map((p) => (p.key === key ? { ...p, person: person || null, decision: person ? null : p.decision } : p)))
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const decideFor = async (key: string, decision: string) => {
    try {
      await decide.run({ id: view.id, key, decision: decision || undefined })
      change(view.people.map((p) => (p.key === key ? { ...p, decision: decision === 'keep' || decision === 'drop' ? decision : null } : p)))
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const matchAgain = async () => {
    try {
      const next = (await rematch.run({ id: view.id })) as ImportView
      setLive(next)
      const found = view.undecided - next.undecided
      notify({ message: found > 0 ? t('importRematched', { count: found }) : t('importRematchedNone'), tone: found > 0 ? 'success' : 'neutral' })
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const assignTo = async (key: string, person: string) => {
    if (!person) return
    try {
      await assign.run({ id: view.id, key, person })
      setLive({ ...view, people: view.people.map((p) => (p.key === key ? { ...p, person, decision: null } : p)) })
      notify({ message: t('importAssigned'), tone: 'success' })
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const askFiles = async () => {
    try {
      setLive((await askForFiles.run({ id: view.id })) as ImportView)
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const checkFiles = async () => {
    setLive(null)
    await found.refresh()
  }
  const fetchFiles = async () => {
    try {
      await startFiles.run({ id: view.id })
      setLive(null)
      setFetching(true)
      await found.refresh()
    } catch (err) {
      notify({ message: errorText(err, t), tone: 'danger' })
    }
  }
  const files = view.files
  const humans = view.people.filter((p) => !p.bot)
  const unmatched = humans.filter((p) => !p.person).length
  const undecided = undecidedPeople(view.people)
  const invitable = undecided.map((p) => p.email).filter((e): e is string => Boolean(e))
  const kept = humans.filter((p) => !p.person && p.decision === 'keep')
  const wrote = (p: ImportPerson) =>
    [p.email, p.messages ? t('importWrote', { count: p.messages, where: p.conversations.join(', ') }) : t('importWroteNothing')].filter(Boolean).join(' · ')
  const decisionOptions = [
    { value: 'keep', label: t('importKeep'), description: t('importKeepText') },
    { value: 'drop', label: t('importDrop'), description: t('importDropText') },
  ]
  const r = view.report
  return (
    <Page
      title={view.name || t('importTitle')}
      icon="upload"
      actions={
        <Stack direction="horizontal" gap="sm">
          {view.status !== 'done' ? <Button variant="primary" icon="upload" disabled={running || view.undecided > 0} onPress={() => void run()}>{view.status === 'running' ? t('importContinue') : t('importStart')}</Button> : null}
          <Button icon="trash" disabled={running} onPress={() => void remove()}>{t('importDiscard')}</Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        {view.status === 'done' ? (
          <Banner tone="success" title={t('importFinished')}>{t('importFinishedText')}</Banner>
        ) : running || view.status === 'running' ? (
          <Progress value={view.step} max={Math.max(view.total, 1)} label={t('importProgress', { step: view.step, total: view.total })} />
        ) : (
          <Text tone="muted">{t('importPreview')}</Text>
        )}
        {view.status === 'done' || view.step > 0 ? (
          <Stack direction="horizontal" gap="md">
            <Stat label={t('channels')} value={String(r.channels)} />
            <Stat label={t('direct')} value={String(r.direct)} />
            <Stat label={t('importMessages')} value={String(r.messages)} />
            {r.files ? <Stat label={t('importFiles')} value={String(r.files)} hint={t('importFilesHint')} /> : null}
            {r.skipped ? <Stat label={t('importSkipped')} value={String(r.skipped)} hint={t('importSkippedHint')} /> : null}
            {r.dropped ? <Stat label={t('importDropped')} value={String(r.dropped)} hint={t('importDroppedHint')} /> : null}
          </Stack>
        ) : (
          <Stack direction="horizontal" gap="md">
            <Stat label={t('importPublic')} value={String(view.conversations.public)} />
            <Stat label={t('importPrivate')} value={String(view.conversations.private)} />
            <Stat label={t('direct')} value={String(view.conversations.direct)} />
          </Stack>
        )}
        {view.status === 'ready' && undecided.length ? (
          <Stack gap="sm">
            <Banner tone="warning" title={t('importUndecidedTitle', { count: undecided.length })}>
              {t('importUndecidedText')}
            </Banner>
            <Stack direction="horizontal" gap="sm">
              {invitable.length ? <Button icon="copy" copy={invitable.join(', ')}>{t('importCopyEmails', { count: invitable.length })}</Button> : null}
              <Button icon="refresh" disabled={rematch.loading} onPress={() => void matchAgain()}>{t('importRematch')}</Button>
            </Stack>
          </Stack>
        ) : null}
        {view.status === 'ready' && humans.length ? (
          <Section title={t('importPeople')} description={unmatched ? t('importUnmatched', { count: unmatched }) : t('importAllMatched')}>
            <List>
              {humans.map((p) => (
                <ListItem
                  key={p.key}
                  title={p.name}
                  subtitle={wrote(p)}
                  {...(p.person ? { person: p.person } : { avatar: { name: p.name } })}
                  actions={
                    <Stack direction="horizontal" gap="sm">
                      <PersonSelect app={app} value={p.person} placeholder={t('importNoAccount')} disabled={running} onChange={(person) => void choose(p.key, person)} />
                      {!p.person && p.messages ? (
                        <Select options={decisionOptions} value={p.decision ?? ''} placeholder={t('importDecide')} disabled={running} onChange={(decision) => void decideFor(p.key, decision)} />
                      ) : null}
                    </Stack>
                  }
                />
              ))}
            </List>
          </Section>
        ) : null}
        {files.links > 0 ? (
          <Section title={t('importFilesTitle')} description={t('importFilesText', { count: files.links })}>
            <Stack gap="sm">
              {files.approval === 'none' || files.approval === 'rejected' ? (
                <Stack gap="sm">
                  {files.approval === 'rejected' ? <Banner tone="warning">{t('importFilesRejected', { origin: files.origin })}</Banner> : null}
                  <Stack direction="horizontal" gap="sm">
                    <Button icon="download" disabled={askForFiles.loading} onPress={() => void askFiles()}>{t('importFilesAsk')}</Button>
                  </Stack>
                </Stack>
              ) : files.approval === 'pending' ? (
                <Stack gap="sm">
                  <Text tone="muted">{t('importFilesPending', { origin: files.origin })}</Text>
                  <Stack direction="horizontal" gap="sm">
                    <Button icon="refresh" onPress={() => void checkFiles()}>{t('importFilesCheck')}</Button>
                  </Stack>
                </Stack>
              ) : view.status !== 'done' ? (
                <Text tone="muted">{t('importFilesAfter')}</Text>
              ) : files.waiting > 0 ? (
                <Stack direction="horizontal" gap="sm">
                  <Button variant="primary" icon="download" disabled={fetching || startFiles.loading} onPress={() => void fetchFiles()}>{t('importFilesFetch', { count: files.waiting })}</Button>
                </Stack>
              ) : null}
              {fetching || files.done || files.failed ? (
                <Progress value={files.done + files.failed} max={Math.max(files.done + files.failed + files.waiting, 1)} label={t('importFilesProgress', { done: files.done, failed: files.failed })} />
              ) : null}
            </Stack>
          </Section>
        ) : null}
        {view.status === 'done' && kept.length ? (
          <Section title={t('importKeptTitle')} description={t('importKeptText')}>
            <List>
              {kept.map((p) => (
                <ListItem
                  key={p.key}
                  title={p.name}
                  subtitle={wrote(p)}
                  avatar={{ name: p.name }}
                  actions={<PersonSelect app={app} value={null} placeholder={t('importAssign')} disabled={assign.loading} onChange={(person) => void assignTo(p.key, person)} />}
                />
              ))}
            </List>
          </Section>
        ) : null}
      </Stack>
    </Page>
  )
}
