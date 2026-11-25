import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, RichText, Section, Select, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Strings } from '../i18n'

export type AiRange = { from: number; to: number; text: string }
type Mode = 'continue' | 'summarize' | 'improve' | 'translate' | 'ask' | 'proofread' | 'explain' | 'reformat' | 'edit'
export type AiAsk = { block: string; selection: string; anchor: AiRange | null; mode?: Mode }
const AT_ONCE: readonly Mode[] = ['improve', 'proofread', 'explain', 'reformat']

export function AiDialog({ t, page, ask, onClose, onInsert }: { t: Strings; page: string; ask: AiAsk | null; onClose: () => void; onInsert: (block: string, text: string, replace: AiRange | null) => void }) {
  const write = useAction<{ text: string }>(app, 'writeWithAi')
  const [mode, setMode] = useState<Mode>('continue')
  const [language, setLanguage] = useState('')
  const [question, setQuestion] = useState('')
  const [instruction, setInstruction] = useState('')
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const go = async (asked: AiAsk | null = ask, chosen: Mode = mode) => {
    if (!asked) return
    setError(null)
    try {
      const res = await write.run({ page, mode: chosen, selection: asked.selection || null, language: chosen === 'translate' ? language : null, question: chosen === 'ask' ? question : null, instruction: chosen === 'edit' ? instruction : null })
      setSuggestion(res.text)
    } catch (err) {
      setError(err instanceof Error ? err.message : t.actionFailed)
    }
  }

  useEffect(() => {
    setSuggestion(null)
    setError(null)
    const chosen = ask?.mode ?? (ask?.selection ? 'improve' : 'continue')
    setMode(chosen)
    if (ask?.mode && AT_ONCE.includes(ask.mode)) void go(ask, ask.mode)
  }, [ask])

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
            { value: 'proofread', label: t.aiProofread },
            { value: 'explain', label: t.aiExplain },
            { value: 'reformat', label: t.aiReformat },
            { value: 'edit', label: t.aiEdit },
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
        {mode === 'edit' ? <TextField label={t.aiChange} value={instruction} onChange={setInstruction} required /> : null}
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
