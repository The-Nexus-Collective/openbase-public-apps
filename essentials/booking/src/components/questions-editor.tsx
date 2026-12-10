import { Button, Card, Checkbox, Select, Stack, TextField } from '@openbase/app-sdk/ui'
import { newRequestId } from '../format'
import { useT } from '../i18n'
import type { Question, QuestionType } from '../types'

export const MAX_QUESTIONS = 10

/** Extra questions the guest answers when booking: text, longer text, one of a list, or a checkbox. */
export function QuestionsEditor({ value, onChange }: { value: Question[]; onChange: (next: Question[]) => void }) {
  const { t } = useT()
  const set = (i: number, q: Question) => onChange(value.map((x, j) => (j === i ? q : x)))
  const types: { value: QuestionType; label: string }[] = [
    { value: 'text', label: t('qText') },
    { value: 'longtext', label: t('qLongtext') },
    { value: 'select', label: t('qSelect') },
    { value: 'checkbox', label: t('qCheckbox') },
  ]
  return (
    <Stack gap="sm">
      {value.map((q, i) => (
        <Card key={q.id} padding="md">
          <Stack gap="sm">
            <TextField label={t('qLabel')} value={q.label} required error={q.label.trim() ? undefined : t('required')} onChange={(label) => set(i, { ...q, label })} />
            <Select label={t('qType')} value={q.type} options={types} onChange={(type) => set(i, { ...q, type: type as QuestionType, ...(type === 'select' ? { options: q.options ?? [] } : {}) })} />
            {q.type === 'select' ? (
              <TextField
                label={t('qOptions')}
                description={t('qOptionsHint')}
                multiline
                value={(q.options ?? []).join('\n')}
                onChange={(text) => set(i, { ...q, options: text.split('\n').map((o) => o.trim()).filter(Boolean).slice(0, 20) })}
              />
            ) : null}
            <Stack direction="horizontal" justify="between" align="center" wrap>
              <Checkbox label={t('qRequired')} checked={q.required} onChange={(required) => set(i, { ...q, required })} />
              <Button variant="ghost" size="sm" icon="trash" onPress={() => onChange(value.filter((_, j) => j !== i))}>{t('qRemove')}</Button>
            </Stack>
          </Stack>
        </Card>
      ))}
      {value.length < MAX_QUESTIONS ? (
        <Stack direction="horizontal">
          <Button variant="secondary" size="sm" icon="add" onPress={() => onChange([...value, { id: newRequestId().slice(0, 8), label: '', type: 'text', required: false }])}>{t('qAdd')}</Button>
        </Stack>
      ) : null}
    </Stack>
  )
}

export const questionsValid = (qs: Question[]) => qs.every((q) => q.label.trim() && (q.type !== 'select' || (q.options ?? []).length > 0))
