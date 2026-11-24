import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Form, Link, List, ListItem, Section, Select, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CLOSED, type RelationView, type TaskDetail } from '../../shared/project'
import { useT, type Key } from '../i18n'
import { attempt } from '../project'

const RELATION_KEYS: Record<RelationView, Key> = { blocks: 'relBlocks', blockedBy: 'relBlockedBy', relates: 'relRelates', duplicates: 'relDuplicates', duplicatedBy: 'relDuplicatedBy' }
const CHOICES = ['blocks', 'blockedBy', 'relates', 'duplicates'] as const

export function RelationsSection({ detail, locked, request = 0 }: { detail: TaskDetail; locked: boolean; request?: number }) {
  const { t } = useT()
  const navigate = useNavigate()
  const relate = useAction(app, 'relate')
  const unrelate = useAction(app, 'unrelate')
  const [draft, setDraft] = useState<{ other: string; kind: (typeof CHOICES)[number] } | null>(null)
  const save = () => draft?.other.trim() && void attempt(relate.run({ task: detail.task.id, other: draft.other.trim(), kind: draft.kind }), t).then((ok) => ok && setDraft(null))
  const [asked, setAsked] = useState(request)
  if (asked !== request) {
    setAsked(request)
    if (request) setDraft({ other: '', kind: 'relates' })
  }
  return (
    <>
      {detail.relations.length ? (
        <Section title={t('relations')} actions={locked ? null : <Button size="sm" variant="ghost" icon="add" onPress={() => setDraft({ other: '', kind: 'relates' })}>{t('addRelation')}</Button>}>
          <List>
            {detail.relations.map((r) => (
              <ListItem
                key={r.id}
                title={r.task.title}
                subtitle={`${t(RELATION_KEYS[r.kind])} · ${r.key}`}
                done={CLOSED.includes(r.task.state)}
                marker={r.kind === 'blockedBy' && !CLOSED.includes(r.task.state) ? 'lock' : undefined}
                markerLabel={r.kind === 'blockedBy' && !CLOSED.includes(r.task.state) ? t('relBlockedBy') : undefined}
                menu={locked ? undefined : [{ id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' }]}
                onMenuSelect={() => void attempt(unrelate.run({ id: r.id }), t)}
                onPress={() => navigate(`/tasks/${r.task.id}`)}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <Dialog
        open={draft !== null}
        title={t('addRelation')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!draft?.other.trim()} onPress={save}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={save}>
          <Select label={t('relation')} value={draft?.kind ?? 'relates'} options={CHOICES.map((k) => ({ value: k, label: t(RELATION_KEYS[k]) }))} onChange={(kind) => draft && setDraft({ ...draft, kind: kind as (typeof CHOICES)[number] })} />
          <TextField label={t('otherTask')} placeholder="DESK-12" value={draft?.other ?? ''} onChange={(other) => draft && setDraft({ ...draft, other })} autoFocus required />
        </Form>
      </Dialog>
    </>
  )
}

export function LinksSection({ detail, locked, request = 0 }: { detail: TaskDetail; locked: boolean; request?: number }) {
  const { t } = useT()
  const add = useAction(app, 'addLink')
  const edit = useAction(app, 'editLink')
  const remove = useAction(app, 'removeLink')
  const [draft, setDraft] = useState<{ id: string | null; url: string; title: string } | null>(null)
  const save = () => {
    if (!draft?.url.trim()) return
    const run = draft.id ? edit.run({ id: draft.id, url: draft.url, title: draft.title }) : add.run({ task: detail.task.id, url: draft.url, title: draft.title })
    void attempt(run, t).then((ok) => ok && setDraft(null))
  }
  const [asked, setAsked] = useState(request)
  if (asked !== request) {
    setAsked(request)
    if (request) setDraft({ id: null, url: '', title: '' })
  }
  return (
    <>
      {detail.links.length ? (
        <Section title={t('links')} actions={locked ? null : <Button size="sm" variant="ghost" icon="link" onPress={() => setDraft({ id: null, url: '', title: '' })}>{t('addLink')}</Button>}>
          <List>
            {detail.links.map((l) => (
              <ListItem
                key={l.id}
                title={l.title || l.url}
                subtitle={l.title ? l.url : undefined}
                icon="link"
                actions={<Link href={l.url}>{t('open')}</Link>}
                menu={
                  locked
                    ? undefined
                    : [
                        { id: 'edit', label: t('edit'), icon: 'edit' },
                        { id: 'remove', label: t('remove'), icon: 'trash', tone: 'danger' },
                      ]
                }
                onMenuSelect={(id) => (id === 'edit' ? setDraft({ id: l.id, url: l.url, title: l.title ?? '' }) : void attempt(remove.run({ id: l.id }), t))}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <Dialog
        open={draft !== null}
        title={draft?.id ? t('edit') : t('addLink')}
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button onPress={() => setDraft(null)}>{t('cancel')}</Button>
            <Button variant="primary" disabled={!draft?.url.trim()} onPress={save}>
              {t('save')}
            </Button>
          </>
        }
      >
        <Form onSubmit={save}>
          <TextField label={t('linkUrl')} placeholder="https://" value={draft?.url ?? ''} onChange={(url) => draft && setDraft({ ...draft, url })} autoFocus required />
          <TextField label={t('title')} value={draft?.title ?? ''} onChange={(title) => draft && setDraft({ ...draft, title })} />
        </Form>
      </Dialog>
    </>
  )
}
