import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Disclosure, List, ListItem, Media, notify, Progress, Section, Select, Stack, Switch, Tabs, Text, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { InCall, RoomDetail, SessionRow } from '../../shared/meet'
import { useT } from '../i18n'
import { dedupe, durationText, errorText, nameOf, whenText } from '../meet'

export type DetailsTab = 'people' | 'access' | 'history' | 'recording'

export function DetailsDialog({ room, inCall, tab, onTab, onClose }: { room: RoomDetail; inCall: InCall[]; tab: DetailsTab; onTab: (t: DetailsTab) => void; onClose: () => void }) {
  const { t } = useT()
  const tabs = [
    { value: 'people', label: t('people'), icon: 'users', ...(room.requests.filter((r) => r.status === 'pending').length ? { count: room.requests.filter((r) => r.status === 'pending').length } : {}) },
    { value: 'access', label: t('access'), icon: 'lock' },
    { value: 'history', label: t('history'), icon: 'history' },
    ...(room.recording ? [{ value: 'recording', label: t('recording'), icon: 'play' }] : []),
  ]
  return (
    <Dialog open size="md" side="right" title={t('details')} description={room.title} onClose={onClose}>
      <Stack gap="md">
        <Tabs value={tab} tabs={tabs} label={t('details')} onChange={(v) => onTab(v as DetailsTab)} />
        {tab === 'people' ? <PeopleTab room={room} inCall={inCall} /> : null}
        {tab === 'access' ? <AccessTab room={room} /> : null}
        {tab === 'history' ? <HistoryTab room={room} /> : null}
        {tab === 'recording' && room.recording ? <RecordingTab room={room} /> : null}
      </Stack>
    </Dialog>
  )
}

function useRun() {
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what)
    try {
      await fn()
    } catch (err) {
      void notify({ message: errorText(err), tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }
  return { busy, run }
}

export function RequestItem({ request }: { room?: RoomDetail; request: RoomDetail['requests'][number] }) {
  const { t } = useT()
  const answer = useAction(app, 'answer')
  const { busy, run } = useRun()
  return (
    <ListItem
      person={request.person.id}
      title={request.person.name || t('someone')}
      subtitle={request.status === 'declined' ? t('declined') : t('requestBanner', { name: request.person.name || t('someone') })}
      quiet={request.status === 'declined'}
      actions={
        <Stack direction="horizontal" gap="xs">
          {request.status === 'pending' ? (
            <Button size="sm" variant="ghost" loading={busy === 'no'} onPress={() => void run('no', () => answer.run({ request: request.id, admit: false }))}>
              {t('decline')}
            </Button>
          ) : null}
          <Button size="sm" variant="primary" loading={busy === 'yes'} onPress={() => void run('yes', () => answer.run({ request: request.id, admit: true }))}>
            {t('admit')}
          </Button>
        </Stack>
      }
    />
  )
}

function PeopleTab({ room, inCall }: { room: RoomDetail; inCall: InCall[] }) {
  const { t } = useT()
  const update = useAction(app, 'update')
  const uninvite = useAction(app, 'uninvite')
  const { run } = useRun()
  const hosts = room.role !== 'member'
  const here = dedupe(inCall)
  const cohostIds = room.cohosts.map((c) => c.id)

  const memberMenu = (): MenuEntry[] => [
    ...(hosts ? [{ id: 'cohost', label: t('makeCohost'), icon: 'star' } as MenuEntry] : []),
    { id: 'uninvite', label: t('uninvite'), icon: 'x', tone: 'danger', swipe: 'trailing' },
  ]

  return (
    <Stack gap="lg">
      {room.canEdit && room.requests.length ? (
        <Section title={t('requests')}>
          <List>
            {room.requests.map((r) => (
              <RequestItem key={r.id} room={room} request={r} />
            ))}
          </List>
        </Section>
      ) : null}

      <Section title={`${t('inCall')} (${here.length})`}>
        {here.length ? (
          <List>
            {here.map((p) => (
              <ListItem
                key={p.identity}
                {...(p.kind === 'member' && p.id ? { person: p.id } : { icon: p.kind === 'phone' ? 'mic' : 'user' })}
                title={nameOf(p, t)}
                subtitle={p.kind === 'guest' ? t('guest') : p.kind === 'phone' ? t('caller') : undefined}
                meta={p.role === 'moderator' ? t('host') : undefined}
                marker={p.hand ? 'hand' : !p.microphone ? 'mic-off' : undefined}
              />
            ))}
          </List>
        ) : (
          <Text tone="muted" size="sm">
            {t('nobodyHere')}
          </Text>
        )}
      </Section>

      <Section title={t('cohosts')} description={t('cohostsHint')}>
        <List>
          <ListItem person={room.host.id} title={room.host.name || t('host')} meta={t('host')} />
          {room.cohosts.map((c) => (
            <ListItem
              key={c.id}
              person={c.id}
              title={c.name || t('cohost')}
              meta={t('cohost')}
              {...(hosts ? { menu: [{ id: 'remove', label: t('removeCohost'), icon: 'x', tone: 'danger' }] as MenuEntry[], onMenuSelect: () => void run('cohost', () => update.run({ id: room.id, cohosts: cohostIds.filter((x) => x !== c.id) })) } : {})}
            />
          ))}
        </List>
      </Section>

      <Section title={t('invited')} description={t('invitedHint')}>
        {room.members.length ? (
          <List>
            {room.members.map((m) => (
              <ListItem
                key={m.id}
                person={m.id}
                title={m.name || t('someone')}
                {...(room.canEdit
                  ? {
                      menu: memberMenu(),
                      onMenuSelect: (id: string) =>
                        void run(id, async () => {
                          if (id === 'cohost') await update.run({ id: room.id, cohosts: [...cohostIds, m.id] })
                          if (id === 'uninvite') await uninvite.run({ id: room.id, person: m.id })
                        }),
                    }
                  : {})}
              />
            ))}
          </List>
        ) : (
          <Text tone="muted" size="sm">
            {t('noInvited')}
          </Text>
        )}
      </Section>
    </Stack>
  )
}

function AccessTab({ room }: { room: RoomDetail }) {
  const { t } = useT()
  const update = useAction(app, 'update')
  const { busy, run } = useRun()
  const set = (patch: Record<string, unknown>) =>
    void run('access', async () => {
      await update.run({ id: room.id, ...patch })
      void notify({ message: t('saved') })
    })
  const disabled = !room.canEdit || busy === 'access'
  return (
    <Stack gap="md">
      {!room.canEdit ? (
        <Text tone="muted" size="sm">
          {t('hostOnly')}
        </Text>
      ) : null}
      <Select
        label={t('accessTitle')}
        value={room.access}
        disabled={disabled}
        options={[
          { value: 'workspace', label: t('accessWorkspace') },
          { value: 'invited', label: t('accessInvited') },
        ]}
        onChange={(v) => set({ access: v })}
      />
      <Switch label={t('lobby')} description={t('lobbyHint')} checked={room.lobby} disabled={disabled} onChange={(on) => set({ lobby: on })} />
      <Switch label={t('guests')} description={t('guestsHint')} checked={room.guests} disabled={disabled} onChange={(on) => set({ guests: on })} />
      <Switch label={t('recordable')} description={t('recordableHint')} checked={room.recordable} disabled={disabled} onChange={(on) => set({ recordable: on })} />
    </Stack>
  )
}

function HistoryTab({ room }: { room: RoomDetail }) {
  const { t, locale } = useT()
  const h = useReadAction<{ items: SessionRow[] }>(app, 'history', { id: room.id }, { collections: ['rooms'] })
  if (h.loading && !h.data) return <Progress label={t('loading')} />
  const items = h.data?.items ?? []
  if (!items.length)
    return (
      <Text tone="muted" size="sm">
        {t('noHistory')}
      </Text>
    )
  return (
    <Stack gap="sm">
      {items.map((s) => {
        const people = dedupeAttendance(s.people)
        return (
          <Disclosure key={s.id} title={`${whenText(s.startedAt, locale, t)} · ${s.endedAt ? durationText(s.startedAt, s.endedAt, t) : t('running')}`}>
            <Stack gap="xs">
              <Text tone="muted" size="sm">
                {t('peak', { n: s.peak })}
              </Text>
              <List>
                {people.map((p, i) => (
                  <ListItem key={i} icon={p.kind === 'phone' ? 'mic' : 'user'} title={nameOf(p, t)} subtitle={p.kind === 'guest' ? t('guest') : p.kind === 'phone' ? t('caller') : undefined} meta={durationText(p.joinedAt, p.leftAt ?? s.endedAt, t)} />
                ))}
              </List>
            </Stack>
          </Disclosure>
        )
      })}
    </Stack>
  )
}

function dedupeAttendance(list: SessionRow['people']): SessionRow['people'] {
  const out = new Map<string, SessionRow['people'][number]>()
  list.forEach((p, i) => {
    const key = p.kind === 'member' && p.personId ? `m:${p.personId}` : `${p.kind}:${i}`
    const known = out.get(key)
    if (!known) out.set(key, { ...p })
    else {
      if (p.joinedAt < known.joinedAt) known.joinedAt = p.joinedAt
      if (!p.leftAt || (known.leftAt && p.leftAt > known.leftAt)) known.leftAt = p.leftAt
    }
  })
  return [...out.values()]
}

function RecordingTab({ room }: { room: RoomDetail }) {
  const { t, locale } = useT()
  const rec = room.recording!
  return (
    <Stack gap="sm">
      <Media file={rec.file} label={rec.at ? t('recordingFrom', { when: whenText(rec.at, locale, t) }) : t('recording')} />
      {rec.at ? (
        <Text tone="muted" size="sm">
          {t('recordingFrom', { when: whenText(rec.at, locale, t) })}
        </Text>
      ) : null}
    </Stack>
  )
}
