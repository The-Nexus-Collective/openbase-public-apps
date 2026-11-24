import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmojiPicker, List, ListItem, RichText, Stack } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { DescriptionVersion, TaskDetail } from '../../shared/project'
import { useT } from '../i18n'
import { attempt } from '../project'

export function TaskReactions({ detail, locked }: { detail: TaskDetail; locked: boolean }) {
  const { t } = useT()
  const react = useAction(app, 'react')
  const toggle = (emoji: string) => void attempt(react.run({ task: detail.task.id, emoji }), t)
  const mine = detail.reactions.filter((r) => r.comment === null)
  return (
    <Stack direction="horizontal" gap="sm">
      {mine.map((r) => (
        <Button key={r.emoji} size="sm" variant={r.mine ? 'secondary' : 'ghost'} disabled={locked} onPress={() => toggle(r.emoji)}>
          {`${r.emoji} ${r.count}`}
        </Button>
      ))}
      {locked ? null : <EmojiPicker icon="smile" label={mine.length ? undefined : t('react')} size="sm" variant="ghost" onSelect={toggle} />}
    </Stack>
  )
}

export function DescriptionHistory({ detail, open, onClose }: { detail: TaskDetail; open: boolean; onClose: () => void }) {
  const { t, locale } = useT()
  const data = useReadAction<{ versions: DescriptionVersion[] }>(app, 'descriptionHistory', open ? { id: detail.task.id } : null, { collections: ['tasks'] })
  const update = useAction(app, 'updateTask')
  const [shown, setShown] = useState<number | null>(null)
  const versions = data.data?.versions ?? []
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
  const pick = shown === null ? null : versions[shown]
  return (
    <Dialog
      open={open}
      title={t('descriptionHistory')}
      size="lg"
      onClose={onClose}
      actions={
        pick && shown !== null ? (
          <>
            <Button icon="chevron-left" label={t('olderVersion')} disabled={shown >= versions.length - 1} onPress={() => setShown(shown + 1)} />
            <Button icon="chevron-right" label={t('newerVersion')} disabled={shown === 0} onPress={() => setShown(shown - 1)} />
            <Button icon="copy" label={t('copyMarkdown')} disabled={!pick.text} copy={pick.text ?? ''} />
            {detail.space.archived ? null : <Button variant="primary" onPress={() => void attempt(update.run({ id: detail.task.id, ...(pick.text ? { description: pick.text } : { clear: ['description'] }) }), t).then((ok) => ok && onClose())}>{t('restoreVersion')}</Button>}
          </>
        ) : null
      }
    >
      <List>
        {versions.map((v, i) => (
          <ListItem key={`${v.at}${i}`} title={when(v.at)} person={v.actor ?? undefined} subtitle={i === 0 ? t('currentVersion') : undefined} selected={i === shown} onPress={() => setShown(i)} />
        ))}
      </List>
      {pick ? pick.text ? <RichText value={pick.text} /> : <RichText value={`*${t('noDescription')}*`} /> : null}
    </Dialog>
  )
}
