import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Card, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Strings } from '../i18n'

const THREAD_MAX = 8_000

export function threadText(quote: string, messages: { name: string; text: string }[]): string {
  return [quote ? `> ${quote.replace(/\s+/g, ' ')}` : '', ...messages.map((m) => `${m.name}: ${m.text}`)].filter(Boolean).join('\n').slice(-THREAD_MAX)
}

export function ThreadAi({ t, page, thread, onReply, run }: { t: Strings; page: string; thread: string; onReply: (text: string) => Promise<unknown>; run: (call: () => Promise<unknown>) => Promise<void> }) {
  const ask = useAction<{ text: string }>(app, 'writeWithAi')
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<string | null>(null)
  const go = () =>
    void run(async () => {
      const q = question.trim()
      if (!q) return
      setAnswer((await ask.run({ page, mode: 'ask', question: q, selection: thread })).text)
    })
  return (
    <Stack gap="xs">
      <TextField label={t.threadAskAi} description={t.threadAskAiHint} value={question} onChange={setQuestion} />
      <Stack direction="horizontal" gap="xs">
        <Button icon="sparkles" loading={ask.loading} disabled={!question.trim()} onPress={go}>
          {t.threadAsk}
        </Button>
      </Stack>
      {answer ? (
        <Card>
          <Stack gap="xs">
            <Text weight="semibold">{t.threadAiAnswer}</Text>
            <Text>{answer}</Text>
            <Stack direction="horizontal" gap="xs">
              <Button
                variant="primary"
                onPress={() =>
                  void run(async () => {
                    await onReply(answer)
                    setAnswer(null)
                    setQuestion('')
                  })
                }
              >
                {t.threadReplyWithAnswer}
              </Button>
              <Button variant="ghost" onPress={() => setAnswer(null)}>
                {t.cancel}
              </Button>
            </Stack>
          </Stack>
        </Card>
      ) : null}
    </Stack>
  )
}
