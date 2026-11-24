import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, RichText, Section, Select, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Strings } from '../i18n'

export type AiRange = { from: number; to: number; text: string }
export type AiAsk = { block: string; selection: string; anchor: AiRange | null }
type Mode = 'continue' | 'summarize' | 'improve' | 'translate' | 'ask'

export function AiDialog({ t, page, ask, onClose, onInsert }: { t: Strings; page: string; ask: AiAsk | null; onClose: () => void; onInsert: (block: string, text: string, replace: AiRange | null) => void }) {
  const write = useAction<{ text: string }>(app, 'writeWithAi')
  const [mode, setMode] = useState<Mode>('continue')
  const [language, setLanguage] = useState('')
  const [question, setQuestion] = useState('')
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setSuggestion(null)
    setError(null)
    setMode(ask?.selection ? 'improve' : 'continue')
  }, [ask?.block, ask?.selection])

  const go = async () => {
    if (!ask) return
    setError(null)
    try {
      const res = await write.run({ page, mode, selection: ask.selection || null, language: mode === 'translate' ? language : null, question: mode === 'ask' ? question : null })
      setSuggestion(res.text)
    } catch (err) {
      setError(err instanceof Error ? err.message : t.actionFailed)
    }
  }

  return (
    <Dialog
      open={ask !== null}
      title={t.aiTitle}
      description={t.aiHint}
      onClose={onClose}
      actions={
        suggestion ? (
          <>
            <Button variant="ghost" onPress={onClose}>
              {t.aiDiscard}
            </Button>
            <Button variant={ask?.anchor ? 'secondary' : 'primary'} icon="check" onPress={() => ask && onInsert(ask.block, suggestion, null)}>
              {t.aiInsert}
            </Button>
            {ask?.anchor ? (
              <Button variant="primary" icon="check" onPress={() => ask.anchor && onInsert(ask.block, suggestion, ask.anchor)}>
                {t.aiReplace}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button variant="ghost" onPress={onClose}>
              {t.cancel}
            </Button>
            <Button variant="primary" icon="sparkles" loading={write.loading} onPress={() => void go()}>
              {t.aiWrite}
            </Button>
          </>
        )
      }
    >
      <Form onSubmit={() => void go()}>
        <Select
          label={t.aiMode}
          value={mode}
          options={[
            { value: 'continue', label: t.aiContinue },
            { value: 'summarize', label: t.aiSummarize },
            { value: 'improve', label: t.aiImprove },
            { value: 'translate', label: t.aiTranslate },
            { value: 'ask', label: t.aiAsk },
          ]}
          onChange={(value) => {
            setMode(value as Mode)
            setSuggestion(null)
          }}
        />
        {mode === 'translate' ? <TextField label={t.aiLanguage} value={language} onChange={setLanguage} required /> : null}
        {mode === 'ask' ? <TextField label={t.aiQuestion} value={question} onChange={setQuestion} required /> : null}
        {ask?.selection ? <Text tone="muted">{`${t.aiSelected}: ${ask.selection.slice(0, 200)}${ask.selection.length > 200 ? '…' : ''}`}</Text> : null}
      </Form>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {suggestion ? (
        <Section title={t.aiSuggestion}>
          <RichText value={suggestion} />
        </Section>
      ) : null}
    </Dialog>
  )
}
