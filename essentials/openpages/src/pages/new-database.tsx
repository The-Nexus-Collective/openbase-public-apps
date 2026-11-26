import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, List, ListItem, notify, openFileDialog, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Setup } from '../../server/setup'
import { fill, useStrings, type Strings } from '../i18n'
import { errorText } from '../shared'

type Made = { id: string; title: string }
type Proposal = { title: string; setup: Setup }
const SUGGESTED = ['tasks', 'projects', 'docs', 'meetings'] as const
type Suggested = (typeof SUGGESTED)[number]

const statusOptions = (t: Strings) => [{ label: t.statusNotStarted, group: 'todo' as const }, { label: t.statusInProgress, group: 'progress' as const }, { label: t.statusDone, group: 'done' as const }]

export function suggestedSetup(t: Strings, kind: Suggested): { title: string; setup: Setup } {
  const priority = { name: t.setupPriority, type: 'select' as const, options: [{ label: t.setupLow }, { label: t.setupMedium }, { label: t.setupHigh }] }
  if (kind === 'tasks')
    return {
      title: t.tplTasks,
      setup: {
        properties: [{ name: t.setupStatus, type: 'status', options: statusOptions(t) }, { name: t.setupAssignee, type: 'person' }, { name: t.setupDue, type: 'date' }, priority],
        views: [{ name: t.setupAllTasks, type: 'table' }, { name: t.viewBoard, type: 'board', by: t.setupStatus }, { name: t.viewCalendar, type: 'calendar', by: t.setupDue }],
        template: { title: t.setupNewTask, body: t.setupTaskBody },
      },
    }
  if (kind === 'projects')
    return {
      title: t.tplProjects,
      setup: {
        properties: [{ name: t.setupStatus, type: 'status', options: statusOptions(t) }, { name: t.setupOwner, type: 'person' }, { name: t.setupDates, type: 'date' }, priority],
        views: [{ name: t.setupAllProjects, type: 'table' }, { name: t.viewBoard, type: 'board', by: t.setupStatus }, { name: t.viewTimeline, type: 'timeline', by: t.setupDates }],
        template: { title: t.setupNewProject, body: t.setupProjectBody },
      },
    }
  if (kind === 'docs')
    return {
      title: t.tplDocs,
      setup: {
        properties: [{ name: t.setupCategory, type: 'multi', options: [{ label: t.setupGuide }, { label: t.setupPolicy }, { label: t.setupReference }] }, { name: t.setupOwner, type: 'person' }, { name: t.setupReviewed, type: 'checkbox' }],
        views: [{ name: t.setupAllDocs, type: 'table' }, { name: t.viewGallery, type: 'gallery' }],
        template: { title: t.setupNewDoc, body: t.setupDocBody },
      },
    }
  return {
    title: t.tplMeetings,
    setup: {
      properties: [{ name: t.setupDate, type: 'date' }, { name: t.setupAttendees, type: 'person' }, { name: t.setupType, type: 'select', options: [{ label: t.setupStandup }, { label: t.setupPlanning }, { label: t.setupReview }] }],
      views: [{ name: t.setupAllMeetings, type: 'table' }, { name: t.viewCalendar, type: 'calendar', by: t.setupDate }],
      template: { title: t.setupNewMeeting, body: t.setupMeetingBody },
    },
  }
}

const SUGGESTED_LABEL = (t: Strings, kind: Suggested) => ({ tasks: t.tplTasks, projects: t.tplProjects, docs: t.tplDocs, meetings: t.tplMeetings })[kind]
const SUGGESTED_ICON = { tasks: 'check', projects: 'layers', docs: 'document', meetings: 'calendar' } as const

export function NewDatabaseDialog({ open, parent, onClose, onMade }: { open: boolean; parent: string; onClose: () => void; onMade: (made: Made) => void }) {
  const t = useStrings()
  const createDatabase = useAction<{ id: string }>(app, 'createDatabase')
  const propose = useAction<Proposal>(app, 'proposeDatabase')
  const importCsv = useAction<{ id: string; rows: number }>(app, 'importCsv')
  const [description, setDescription] = useState('')
  const [proposal, setProposal] = useState<Proposal | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = createDatabase.loading || propose.loading || importCsv.loading
  const close = () => {
    setProposal(null)
    setError(null)
    onClose()
  }
  const attempt = async (call: () => Promise<Made>) => {
    setError(null)
    try {
      const made = await call()
      setProposal(null)
      setDescription('')
      onMade(made)
    } catch (err) {
      setError(errorText(err, t))
    }
  }
  const empty = () => attempt(async () => ({ id: (await createDatabase.run({ parent, title: t.untitledDatabase, tags: t.tagsProperty })).id, title: t.untitledDatabase }))
  const fromSetup = (title: string, setup: Setup) => attempt(async () => ({ id: (await createDatabase.run({ parent, title, setup })).id, title }))
  const ask = async () => {
    if (!description.trim()) return
    setError(null)
    try {
      setProposal(await propose.run({ description: description.trim() }))
    } catch (err) {
      setError(errorText(err, t))
    }
  }
  const fromCsv = async () => {
    const [file] = (await openFileDialog({ title: t.importCsvPick, accept: ['.csv'] })) ?? []
    if (!file) return
    await attempt(async () => {
      const made = await importCsv.run({ parent, file: file.id })
      void notify(fill(t.csvImported, { n: made.rows }))
      return { id: made.id, title: file.name.replace(/\.csv$/i, '') }
    })
  }
  const typeLabel = (type: string) => (t[`propType_${type}` as keyof Strings] as string | undefined) ?? type
  return (
    <Dialog open={open} title={t.newDatabase} onClose={close}>
      <Stack gap="md">
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {proposal ? (
          <Stack gap="sm">
            <TextField label={t.title} value={proposal.title} onChange={(title) => setProposal({ ...proposal, title })} />
            <Text weight="semibold">{t.properties}</Text>
            <List>
              {proposal.setup.properties.map((p) => (
                <ListItem key={p.name} title={p.name} subtitle={[typeLabel(p.type), ...(p.options ?? []).map((o) => o.label)].join(' · ')} />
              ))}
            </List>
            <Text weight="semibold">{t.views}</Text>
            <Text tone="muted" size="sm">
              {proposal.setup.views.map((v) => v.name).join(' · ')}
            </Text>
            <Stack direction="horizontal" gap="xs">
              <Button variant="ghost" onPress={() => setProposal(null)}>
                {t.back}
              </Button>
              <Button variant="primary" loading={createDatabase.loading} disabled={!proposal.title.trim()} onPress={() => void fromSetup(proposal.title.trim(), proposal.setup)}>
                {t.createProposed}
              </Button>
            </Stack>
          </Stack>
        ) : (
          <>
            <Stack gap="xs">
              <TextField label={t.describeBuild} description={t.describeBuildHint} multiline value={description} onChange={setDescription} />
              <Stack direction="horizontal">
                <Button icon="sparkles" loading={propose.loading} disabled={!description.trim() || busy} onPress={() => void ask()}>
                  {t.propose}
                </Button>
              </Stack>
            </Stack>
            <List>
              <ListItem icon="sheet" title={t.newEmptyDatabase} onPress={() => void empty()} />
              <ListItem icon="upload" title={t.importCsv} subtitle={t.importCsvHint} onPress={() => void fromCsv()} />
            </List>
            <Text weight="semibold">{t.suggested}</Text>
            <List>
              {SUGGESTED.map((kind) => (
                <ListItem
                  key={kind}
                  icon={SUGGESTED_ICON[kind]}
                  title={SUGGESTED_LABEL(t, kind)}
                  onPress={() => {
                    const ready = suggestedSetup(t, kind)
                    void fromSetup(ready.title, ready.setup)
                  }}
                />
              ))}
            </List>
            <Text tone="muted" size="sm">
              {t.linkExistingHint}
            </Text>
          </>
        )}
      </Stack>
    </Dialog>
  )
}
