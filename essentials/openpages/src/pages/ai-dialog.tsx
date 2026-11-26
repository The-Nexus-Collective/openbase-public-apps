import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, RichText, Section, Select, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { editorWordsFor } from '../canvas/words-editor'
import type { Strings } from '../i18n'

export type AiRange = { from: number; to: number; text: string }
type Mode = 'continue' | 'summarize' | 'improve' | 'translate' | 'ask' | 'proofread' | 'explain' | 'reformat' | 'edit' | 'shorter' | 'longer' | 'simplify' | 'tone' | 'actionItems' | 'takeaways' | 'table' | 'themes'
type Tone = 'professional' | 'casual' | 'straightforward' | 'confident' | 'friendly'
export type AiAsk = { block: string; selection: string; anchor: AiRange | null; mode?: Mode; instruction?: string; question?: string }
const AT_ONCE: readonly Mode[] = ['improve', 'proofread', 'explain', 'reformat', 'shorter', 'longer', 'simplify', 'actionItems', 'takeaways', 'table', 'themes']
const TONES: readonly Tone[] = ['professional', 'casual', 'straightforward', 'confident', 'friendly']

export function AiDialog({ t, page, ask, onClose, onInsert }: { t: Strings; page: string; ask: AiAsk | null; onClose: () => void; onInsert: (block: string, text: string, replace: AiRange | null) => void }) {
  const write = useAction<{ text: string }>(app, 'writeWithAi')
  const ed = editorWordsFor(useShellContext().locale)
  const [tone, setTone] = useState<Tone>('professional')
  const [mode, setMode] = useState<Mode>('continue')
  const [language, setLanguage] = useState('')
  const [question, setQuestion] = useState('')
  const [instruction, setInstruction] = useState('')
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const go = async (asked: AiAsk | null = ask, chosen: Mode = mode, said: string = instruction) => {
    if (!asked) return
    setError(null)
    try {
      const res = await write.run({ page, mode: chosen, selection: asked.selection || null, language: chosen === 'translate' ? language : null, question: chosen === 'ask' ? (asked.question ?? question) : null, instruction: chosen === 'edit' ? said : null, tone: chosen === 'tone' ? tone : null })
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
    if (ask?.question) {
      setMode('ask')
      setQuestion(ask.question)
      void go(ask, 'ask')
    } else if (ask?.instruction) {
      setInstruction(ask.instruction)
      void go(ask, 'edit', ask.instruction)
    } else if (ask?.mode && AT_ONCE.includes(ask.mode)) void go(ask, ask.mode)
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
            <Button variant="ghost" icon="refresh" loading={write.loading} onPress={() => void go()}>
              {ed.aiTryAgain}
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
            { value: 'shorter', label: ed.aiShorter },
            { value: 'longer', label: ed.aiLonger },
            { value: 'simplify', label: ed.aiSimplify },
            { value: 'tone', label: ed.aiTone },
            { value: 'actionItems', label: ed.aiActionItems },
            { value: 'takeaways', label: ed.aiTakeaways },
            { value: 'table', label: ed.aiTable },
            { value: 'themes', label: ed.aiThemes },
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
        {mode === 'tone' ? <Select label={ed.aiToneChoice} value={tone} options={TONES.map((value) => ({ value, label: ed[`tone_${value}`] }))} onChange={(value) => setTone(value as Tone)} /> : null}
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
