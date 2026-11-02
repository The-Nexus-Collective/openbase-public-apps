import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Dialog,
  Disclosure,
  EmptyState,
  FileLink,
  Form,
  List,
  ListItem,
  notify,
  Page,
  RichText,
  Section,
  Stack,
  Text,
  TextField,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ConsolidateActionResult, PageViewResult, RevisionResult } from '../../server/index'
import { useDate, useStrings } from '../i18n'
import { errorText, readableMarkdown, useConfirm } from '../shared'

const WATCHED = ['pages', 'revisions', 'links', 'attachments'] as const

export function PageView({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const view = useReadAction<PageViewResult>(app, 'pageView', id ? { id } : null, { collections: WATCHED })
  const edit = useAction(app, 'editPage')
  const archive = useAction(app, 'archivePage')
  const revert = useAction(app, 'revertPage')
  const consolidate = useAction<ConsolidateActionResult>(app, 'consolidatePage')
  const regenerate = useAction(app, 'regenerateSummary')
  const loadRevision = useAction<RevisionResult>(app, 'revision')
  const { dialog, confirm } = useConfirm(t)
  const [draft, setDraft] = useState<{ title: string; summary: string; body: string } | null>(null)
  const [shown, setShown] = useState<RevisionResult | null>(null)

  const data = view.data
  if (!data) {
    return <Page title={t.page}>{view.error ? <Banner tone="danger">{errorText(view.error, t)}</Banner> : null}</Page>
  }
  const { page } = data
  const active = page.status === 'active'
  const sources = Object.values(data.provenance)

  const run = async (call: () => Promise<unknown>, done?: string) => {
    try {
      await call()
      if (done) void notify(done)
      await view.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const tidy = () =>
    run(async () => {
      const res = await consolidate.run({ id: page.id })
      void notify(res.ok ? (res.changed ? t.consolidated : t.consolidateUnchanged) : t.consolidateRefused)
    })

  const save = async () => {
    if (!draft) return
    await run(() => edit.run({ id: page.id, title: draft.title, summary: draft.summary, body: draft.body }), t.saved)
    setDraft(null)
  }

  return (
    <Page
      title={page.title}
      subtitle={page.aliases.filter((a) => a !== page.title).join(' · ') || undefined}
      icon="document"
      onRefresh={view.refresh}
      actions={
        active ? (
          <>
            <Button variant="primary" icon="edit" onPress={() => setDraft({ title: page.title, summary: page.summary, body: page.body })}>
              {t.edit}
            </Button>
            <Button variant="secondary" icon="layers" loading={consolidate.loading} onPress={() => void tidy()}>
              {t.consolidate}
            </Button>
            <Button variant="ghost" icon="refresh" loading={regenerate.loading} onPress={() => void run(() => regenerate.run({ id: page.id }), t.summaryRewritten)}>
              {t.regenerateSummary}
            </Button>
            <Button
              variant="ghost"
              icon="archive"
              label={t.archive}
              onPress={() =>
                confirm({
                  text: t.archiveConfirm,
                  confirm: t.archive,
                  danger: true,
                  run: () => run(() => archive.run({ id: page.id })),
                })
              }
            />
          </>
        ) : undefined
      }
    >
      {active ? null : <Banner tone="warning">{t.pageArchived}</Banner>}
      {page.summary ? (
        <Section title={t.summary}>
          <Text tone="muted">{page.summary}</Text>
        </Section>
      ) : null}
      <Section>
        <RichText value={readableMarkdown(page.body, data.links)} />
      </Section>

      {Object.keys(data.links).length ? (
        <Section title={t.linksTo}>
          <List>
            {Object.entries(data.links).map(([slug, p]) => (
              <ListItem key={slug} icon="link" title={p.title} quiet={p.status !== 'active'} onPress={() => navigate(`/pages/${p.id}`)} />
            ))}
          </List>
        </Section>
      ) : null}

      <Section title={t.backlinks}>
        {data.backlinks.length ? (
          <List>
            {data.backlinks.map((b) => (
              <ListItem key={b.id} icon="link" title={b.title} onPress={() => navigate(`/pages/${b.id}`)} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t.noBacklinks}</Text>
        )}
      </Section>

      <Section title={t.attachments}>
        {data.attachments.length ? (
          <Stack>
            {data.attachments.map((a) => (
              <FileLink key={a.id} file={{ id: a.file, name: a.name, size: 0, contentType: 'application/octet-stream' }} label={a.name} />
            ))}
          </Stack>
        ) : (
          <Text tone="muted">{t.noAttachments}</Text>
        )}
      </Section>

      {sources.length ? (
        <Disclosure title={`${t.sources} (${sources.length})`}>
          <List>
            {sources.map((s) => (
              <ListItem
                key={s.contribution}
                icon="paperclip"
                title={s.title ?? (s.source ? t[`source_${s.source}`] : s.contribution)}
                subtitle={s.source ? t[`source_${s.source}`] : undefined}
                meta={s.at ? date(s.at) : undefined}
                quiet={s.retracted}
                marker={s.retracted ? 'undo' : undefined}
                markerLabel={s.retracted ? t.retracted : undefined}
              />
            ))}
          </List>
        </Disclosure>
      ) : null}

      <Section title={t.history}>
        {data.revisions.length ? (
          <List>
            {data.revisions.map((r) => (
              <ListItem
                key={r.id}
                icon="history"
                title={`${t[`kind_${r.kind}`]} · ${t.revision} ${r.number}`}
                subtitle={[r.changeSummary, t[`by_${r.actorKind}`], r.source ? t[`source_${r.source}`] : null].filter(Boolean).join(' · ')}
                meta={date(r.at)}
                menu={[
                  { id: 'view', label: t.view, icon: 'eye' },
                  ...(active ? [{ id: 'revert', label: t.revert, icon: 'restore' }] : []),
                ]}
                onMenuSelect={(choice) => {
                  if (choice === 'view') void loadRevision.run({ page: page.id, number: r.number }).then(setShown, (err: unknown) => void notify(errorText(err, t)))
                  if (choice === 'revert')
                    confirm({ text: t.revertConfirm, confirm: t.revert, run: () => run(() => revert.run({ page: page.id, number: r.number }), t.reverted) })
                }}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="history" title={t.history} />
        )}
      </Section>

      <Dialog
        open={draft !== null}
        title={t.edit}
        size="lg"
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setDraft(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={edit.loading} onPress={() => void save()}>
              {t.save}
            </Button>
          </>
        }
      >
        {draft ? (
          <Form onSubmit={() => void save()}>
            <TextField label={t.title} value={draft.title} onChange={(title) => setDraft({ ...draft, title })} required />
            <TextField label={t.summary} value={draft.summary} multiline onChange={(summary) => setDraft({ ...draft, summary })} />
            <TextField label={t.body} value={draft.body} multiline onChange={(body) => setDraft({ ...draft, body })} required />
          </Form>
        ) : null}
      </Dialog>

      <Dialog open={shown !== null} title={shown ? `${t.revision} ${shown.number}: ${shown.title}` : ''} size="lg" side="right" onClose={() => setShown(null)}>
        {shown ? (
          <Stack>
            <Badge tone="neutral">{t[`kind_${shown.kind}`]}</Badge>
            {shown.summary ? <Text tone="muted">{shown.summary}</Text> : null}
            <RichText value={readableMarkdown(shown.body)} />
          </Stack>
        ) : null}
      </Dialog>
      {dialog}
    </Page>
  )
}
