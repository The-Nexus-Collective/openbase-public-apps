import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Form, notify, openFileDialog, Page, Section, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { DigestActionResult } from '../../server/index'
import { fill, useStrings } from '../i18n'
import { errorText } from '../shared'

export function UploadPage() {
  const t = useStrings()
  const digest = useAction<DigestActionResult>(app, 'digest')
  const note = useAction(app, 'note')
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [outcome, setOutcome] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(null)

  const pick = async () => {
    const [file] = (await openFileDialog({ title: t.pickFile })) ?? []
    if (!file) return
    setOutcome(null)
    try {
      const res = await digest.run({ file: file.id })
      setOutcome(
        res.status === 'queued'
          ? { tone: 'success', text: fill(t.digestQueued, { n: res.contributions.length, name: res.fileName }) }
          : { tone: 'warning', text: fill(t.digestSkipped, { name: res.fileName, reason: res.reason }) },
      )
    } catch (err) {
      setOutcome({ tone: 'danger', text: errorText(err, t) })
    }
  }

  const handIn = async () => {
    if (!content.trim()) return
    try {
      await note.run({ title, content })
      setTitle('')
      setContent('')
      void notify(t.handedIn)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  return (
    <Page title={t.upload} subtitle={t.uploadSubtitle} icon="upload">
      <Section title={t.document}>
        <Stack>
          <Text tone="muted">{t.documentHint}</Text>
          <Button variant="primary" icon="file" loading={digest.loading} onPress={() => void pick()}>
            {digest.loading ? t.digesting : t.pickFile}
          </Button>
          {outcome ? <Banner tone={outcome.tone}>{outcome.text}</Banner> : null}
        </Stack>
      </Section>
      <Section title={t.note}>
        <Form onSubmit={() => void handIn()}>
          <Text tone="muted">{t.noteHint}</Text>
          <TextField label={t.noteTitle} value={title} onChange={setTitle} />
          <TextField label={t.noteContent} value={content} multiline required onChange={setContent} />
          <Button type="submit" variant="primary" icon="send" loading={note.loading} disabled={!content.trim()}>
            {t.handIn}
          </Button>
        </Form>
      </Section>
    </Page>
  )
}
