import { useEffect, useState } from 'react'
import { Button, Card, Dialog, Select, Stack, Text } from '@openbase/app-sdk/ui'
import { ROW_COLORS, type ColorRule, type DatabaseProperty, type RowColor } from '../../openbase.app'
import { fill, useStrings } from '../i18n'
import { AdvancedFilter, rulesCount } from './database-filters'

export const RULES_MAX = 10

export function movedRule(rules: ColorRule[], at: number, by: -1 | 1): ColorRule[] {
  const to = at + by
  if (to < 0 || to >= rules.length) return rules
  const next = [...rules]
  ;[next[at], next[to]] = [next[to]!, next[at]!]
  return next
}

export function ColorRulesDialog({ open, properties, rules, hex, onClose, onSave }: { open: boolean; properties: DatabaseProperty[]; rules: ColorRule[]; hex: Record<string, string>; onClose: () => void; onSave: (rules: ColorRule[]) => void }) {
  const t = useStrings()
  const [draft, setDraft] = useState<ColorRule[]>(rules)
  const [editing, setEditing] = useState<number | null>(null)
  useEffect(() => {
    if (open) setDraft(rules)
  }, [open])
  const colors = ROW_COLORS.map((c) => ({ value: c, label: t[`color_${c}`], color: hex[c] }))
  const setAt = (i: number, rule: ColorRule) => setDraft(draft.map((r, j) => (j === i ? rule : r)))
  const add = () => {
    setDraft([...draft, { color: ROW_COLORS[draft.length % ROW_COLORS.length]!, match: 'and', filters: [], groups: [] }])
    setEditing(draft.length)
  }
  const shown = editing !== null ? draft[editing] : undefined
  return (
    <>
      <Dialog
        open={open && editing === null}
        title={t.conditionalColor}
        size="lg"
        onClose={onClose}
        actions={
          <>
            <Button onPress={onClose}>{t.cancel}</Button>
            <Button variant="primary" onPress={() => onSave(draft)}>
              {t.save}
            </Button>
          </>
        }
      >
        <Stack gap="sm">
          <Text tone="muted">{t.conditionalColorHint}</Text>
          {draft.map((rule, i) => (
            <Card key={i} padding="sm">
              <Stack direction="horizontal" gap="xs" align="end" wrap>
                <Select label={t.optionColor} value={rule.color} options={colors} onChange={(color) => setAt(i, { ...rule, color: color as RowColor })} />
                <Stack grow>
                  <Text size="sm">{rulesCount(rule) ? fill(t.colorRuleWhen, { n: rulesCount(rule) }) : t.colorRuleEmpty}</Text>
                </Stack>
                <Button variant="ghost" icon="filter" onPress={() => setEditing(i)}>
                  {t.editCondition}
                </Button>
                <Button variant="ghost" icon="arrow-up" label={t.moveUp} disabled={i === 0} onPress={() => setDraft(movedRule(draft, i, -1))} />
                <Button variant="ghost" icon="arrow-down" label={t.moveDown} disabled={i === draft.length - 1} onPress={() => setDraft(movedRule(draft, i, 1))} />
                <Button variant="ghost" icon="trash" label={t.removeColorRule} onPress={() => setDraft(draft.filter((_, j) => j !== i))} />
              </Stack>
            </Card>
          ))}
          {draft.length < RULES_MAX ? (
            <Stack direction="horizontal">
              <Button variant="ghost" icon="add" onPress={add}>
                {t.newColorSetting}
              </Button>
            </Stack>
          ) : null}
          <Text tone="muted" size="sm">
            {t.colorRulesShown}
          </Text>
        </Stack>
      </Dialog>
      <AdvancedFilter
        open={shown !== undefined}
        properties={properties}
        value={shown ?? { match: 'and', filters: [], groups: [] }}
        onClose={() => setEditing(null)}
        onSave={(next) => {
          if (editing !== null && shown) setAt(editing, { ...shown, ...next })
          setEditing(null)
        }}
      />
    </>
  )
}
