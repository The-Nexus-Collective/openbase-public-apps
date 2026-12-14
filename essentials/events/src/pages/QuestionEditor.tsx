import { Button, Card, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import { QUESTION_TYPES, type Question } from '../../shared/doc'
import type { Condition } from '../../shared/conditions'
import type { Variant } from '../../shared/variants'
import { useStrings } from '../i18n'

type RulesProps = { earlier: Question[]; values: Condition[]; onChange: (rules: Condition[]) => void; label: string }

function Rules({ earlier, values, onChange, label }: RulesProps) {
  const t = useStrings()
  const s = t.registration
  const options = (q: Question) => q.type === 'checkbox'
    ? [{ label: s.checked, answer: true }, { label: s.unchecked, answer: false }]
    : (q.options ?? []).filter(Boolean).map(answer => ({ label: answer, answer }))
  const available = earlier.filter(q => options(q).length && !values.some(v => v.question === q.id))
  const next = available[0]
  if (!values.length && !next) return null
  return <Stack gap="sm">
    {values.map((rule, index) => {
      const current = earlier.find(q => q.id === rule.question)
      const choices = current ? options(current) : []
      const replace = (value: Condition) => onChange(values.map((v, i) => i === index ? value : v))
      return <Stack key={rule.question} direction="horizontal" align="end" gap="sm" wrap>
        <Select label={label} value={rule.question}
          options={[...(current ? [current] : []), ...available].map(q => ({ label: q.label, value: q.id }))}
          onChange={question => {
            const parent = earlier.find(q => q.id === question)
            if (parent) replace({ question, equals: options(parent)[0]!.answer })
          }} />
        <Select label={s.equals} value={String(rule.equals)} options={choices.map(o => ({ label: o.label, value: String(o.answer) }))}
          onChange={value => replace({ ...rule, equals: choices.find(o => String(o.answer) === value)!.answer })} />
        <Button size="sm" variant="secondary" onPress={() => onChange(values.filter(v => v !== rule))}>{t.team.remove}</Button>
      </Stack>
    })}
    {next && <Button size="sm" variant="secondary" onPress={() => onChange([...values, { question: next.id, equals: options(next)[0]!.answer }])}>
      {label} · {s.condition}
    </Button>}
  </Stack>
}

type Props = {
  question: Question; questions: Question[]; variants?: Variant[]
  update: (questions: Question[]) => void
}

export function QuestionEditor({ question: q, questions, variants, update }: Props) {
  const t = useStrings()
  const s = t.registration
  const index = questions.indexOf(q)
  const earlier = questions.slice(0, index).filter(p => p.type === 'select' || p.type === 'checkbox')
  const change = (patch: Partial<Question>) => update(questions.map(item => item === q ? { ...q, ...patch } : item))
  const move = (offset: number) => {
    const next = questions.filter(item => item !== q)
    next.splice(index + offset, 0, q)
    update(next)
  }
  return <Card padding="lg">
    <Stack gap="md">
      <TextField label={s.question} value={q.label} onChange={label => change({ label })} required />
      <Stack direction="horizontal" align="center" gap="md" wrap>
        <Select label={s.type} value={q.type} options={QUESTION_TYPES.map(value => ({ value, label: s[value] }))}
          onChange={value => change({ type: value as Question['type'], options: value === 'select' ? [] : undefined, optionRules: undefined })} />
        <Switch label={s.required} checked={!!q.required} onChange={required => change({ required })} />
      </Stack>
      {q.type === 'select' && <TextField multiline label={s.options} value={q.options?.join('\n') ?? ''}
        onChange={value => change({ options: value.split('\n') })} />}
      {variants && <Stack gap="sm">
        <Text tone="muted">{s.show}</Text>
        <Stack direction="horizontal" align="center" gap="md" wrap>
          {variants.map(v => <Switch key={v.id} label={v.label} checked={!q.variants || q.variants.includes(v.id)}
            onChange={on => {
              const ids = variants.filter(item => item.id === v.id ? on : !q.variants || q.variants.includes(item.id)).map(item => item.id)
              change({ variants: ids.length === variants.length ? undefined : ids })
            }} />)}
        </Stack>
      </Stack>}
      <Rules earlier={earlier} label={s.when} values={q.showIf ?? []} onChange={showIf => change({ showIf })} />
      {Array.from(new Set([...(q.options ?? []), ...(q.optionRules ?? []).map(r => r.option)])).filter(Boolean).map(option =>
        <Rules key={option} earlier={earlier} label={option + ' · ' + s.when} values={q.optionRules?.find(r => r.option === option)?.showIf ?? []}
          onChange={showIf => change({ optionRules: [...(q.optionRules ?? []).filter(r => r.option !== option), ...(showIf.length ? [{ option, showIf }] : [])] })} />)}
      <Stack direction="horizontal" gap="sm" wrap>
        <Button size="sm" variant="secondary" disabled={!index} onPress={() => move(-1)}>{s.up}</Button>
        <Button size="sm" variant="secondary" disabled={index === questions.length - 1} onPress={() => move(1)}>{s.down}</Button>
        <Button size="sm" variant="secondary" onPress={() => update(questions.filter(item => item !== q))}>{t.team.remove}</Button>
      </Stack>
    </Stack>
  </Card>
}
