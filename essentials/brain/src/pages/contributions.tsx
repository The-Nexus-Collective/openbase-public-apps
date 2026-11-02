import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Dialog, EmptyState, List, ListItem, notify, Page, RichText, Section, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import app, { CONTRIBUTION_STATUSES } from '../../openbase.app'
import { useDate, useStrings } from '../i18n'
import { errorText, StatusBadge, useConfirm, type ContributionStatus } from '../shared'

type Update = { page: { id: string; title: string }; revision: { id: string; number: number; changeSummary: string | null; at: string } }

export function ContributionsPage() {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const [view, setView] = useState<'all' | ContributionStatus>('all')
  const list = useCollection(app, 'contributions', { ...(view === 'all' ? {} : { where: { status: view } }), orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const retract = useAction(app, 'retract')
  const reprocess = useAction(app, 'reprocess')
  const { dialog, confirm } = useConfirm(t)
  const [openId, setOpenId] = useState<string | null>(null)
  const open = list.items.find((c) => c.id === openId) ?? null
  const changes = useReadAction<{ updates: Update[] }>(app, 'updates', openId ? { contributions: [openId] } : null, { collections: ['revisions', 'contributions'] })

  const act = async (call: () => Promise<unknown>, done?: string) => {
    try {
      await call()
      if (done) void notify(done)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  return (
    <Page
      title={t.contributions}
      subtitle={t.contributionsSubtitle}
      icon="list"
      onRefresh={list.refresh}
      views={[{ value: 'all', label: t.contributions }, ...CONTRIBUTION_STATUSES.map((s) => ({ value: s, label: t[`status_${s}`] }))]}
      view={view}
      onViewChange={(v) => setView(CONTRIBUTION_STATUSES.find((s) => s === v) ?? 'all')}
    >
      {!list.loading && list.items.length === 0 ? (
        <EmptyState icon="list" title={t.noContributions} />
      ) : (
        <List>
          {list.items.map((c) => (
            <ListItem
              key={c.id}
              icon="paperclip"
              title={c.title}
              subtitle={`${t[`source_${c.sourceKind}`]} · ${t[`status_${c.status}`]}`}
              meta={date(c.createdAt)}
              person={c.capturedBy ?? undefined}
              quiet={c.status === 'retracted'}
              onPress={() => setOpenId(c.id)}
              menu={[
                ...(c.status === 'failed' || c.status === 'pending' ? [{ id: 'reprocess', label: t.reprocess, icon: 'refresh' }] : []),
                ...(c.status !== 'retracted' ? [{ id: 'retract', label: t.retract, icon: 'undo', tone: 'danger' as const }] : []),
              ]}
              onMenuSelect={(choice) => {
                if (choice === 'reprocess') void act(() => reprocess.run({ id: c.id }))
                if (choice === 'retract') confirm({ text: t.retractConfirm, confirm: t.retract, danger: true, run: () => act(() => retract.run({ contribution: c.id }), t.retracted) })
              }}
            />
          ))}
        </List>
      )}

      <Dialog open={open !== null} title={open?.title ?? ''} side="right" size="lg" onClose={() => setOpenId(null)}>
        {open ? (
          <Stack>
            <StatusBadge status={open.status} t={t} />
            <Text tone="muted">{`${t[`source_${open.sourceKind}`]} · ${date(open.createdAt)}`}</Text>
            <RichText value={open.content} />
            <Section title={t.pages}>
              <List>
                {(changes.data?.updates ?? []).map((u) => (
                  <ListItem
                    key={u.revision.id}
                    icon="document"
                    title={u.page.title}
                    subtitle={u.revision.changeSummary ?? undefined}
                    meta={date(u.revision.at)}
                    onPress={() => navigate(`/pages/${u.page.id}`)}
                  />
                ))}
              </List>
            </Section>
          </Stack>
        ) : null}
      </Dialog>
      {dialog}
    </Page>
  )
}
