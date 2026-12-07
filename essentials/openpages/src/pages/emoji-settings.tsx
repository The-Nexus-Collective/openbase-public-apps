import { useState } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, FileField, List, ListItem, notify, Page, Section, Stack, Switch, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { CustomEmoji } from '../../server/emoji'
import { fill, useStrings } from '../i18n'
import { errorText } from '../shared'

type Listed = { emoji: CustomEmoji[]; adminsOnly: boolean; mayAdd: boolean; admin: boolean }

export function EmojiSettings() {
  const t = useStrings()
  const listed = useReadAction<Listed>(app, 'customEmoji', {}, { collections: ['emoji', 'settings'] })
  const add = useCall('addEmoji')
  const remove = useCall('removeEmoji')
  const settings = useCall('setEmojiSettings')
  const [draft, setDraft] = useState<{ name: string; file: FileRef | null }>({ name: '', file: null })
  const data = listed.data
  const people = usePeople(app, { ids: [...new Set((data?.emoji ?? []).map((e) => e.by).filter((b): b is string => Boolean(b)))] })
  const run = async (call: () => Promise<unknown>, done?: string) => {
    try {
      await call()
      if (done) void notify(done)
      await listed.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }
  const save = () => {
    const file = draft.file
    if (!file || !draft.name.trim()) return
    void run(async () => {
      await add.run({ name: draft.name, file })
      setDraft({ name: '', file: null })
    }, t.emojiAdded)
  }
  return (
    <Page title={t.customEmoji} subtitle={t.customEmojiHint}>
      {data?.admin ? (
        <Section>
          <Switch label={t.emojiAdminsOnly} description={t.emojiAdminsOnlyHint} checked={data.adminsOnly} onChange={(on) => void run(() => settings.run({ adminsOnly: on }))} />
        </Section>
      ) : null}
      {data && !data.mayAdd ? <Banner tone="info">{t.emojiAdminsOnlyBanner}</Banner> : null}
      {data?.mayAdd ? (
        <Section title={t.addEmojiTitle}>
          <Stack gap="sm">
            <FileField label={t.emojiPicture} collection="emoji" field="file" accept={['image/png', 'image/jpeg', 'image/gif', 'image/webp']} value={draft.file} onChange={(file) => setDraft((d) => ({ ...d, file }))} />
            <TextField label={t.emojiName} description={t.emojiNameHint} value={draft.name} onChange={(name) => setDraft((d) => ({ ...d, name }))} />
            <Button variant="primary" icon="add" disabled={!draft.file || !draft.name.trim()} loading={add.loading} onPress={save}>
              {t.addEmojiTitle}
            </Button>
          </Stack>
        </Section>
      ) : null}
      <Section title={t.customEmoji}>
        {data?.emoji.length ? (
          <List>
            {data.emoji.map((e) => (
              <ListItem
                key={e.id}
                icon="emoji"
                title={`:${e.name}:`}
                subtitle={e.by ? fill(t.emojiAddedBy, { name: people.name(e.by) }) : undefined}
                menu={data.mayAdd && (e.mine || data.admin) ? [{ id: 'remove', label: t.removeEmoji, icon: 'trash', tone: 'danger' }] : undefined}
                onMenuSelect={() => void run(() => remove.run({ id: e.id }))}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="emoji" title={data ? t.noCustomEmoji : t.loading} />
        )}
      </Section>
    </Page>
  )
}
