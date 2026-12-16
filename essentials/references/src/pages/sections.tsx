import { useEffect, useReducer, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, Checkbox, Heading, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Key } from '../../shared/strings'
import { Help } from '../help'
import { attempt, useT } from '../i18n'
import { picks } from '../picks'
import type { Term } from '../terms'
import type { Queue } from '../serial'
import type { Planned, ReferenceView } from '../views'

/** Help next to a section's title, where a term needs explaining. */
const SECTION_TERMS: Partial<Record<string, Term[]>> = { opening: ['template'], expertise: ['grades', 'tone'], reason: ['leaving'], closing: ['closing'] }

/** A text HR edits in place and saves with one press, so typing does not save every letter. */
function SavedText({ label, value, onSave, from, fromLabel }: { label: string; value: string; onSave: (v: string) => void; from?: string | null; fromLabel?: string }) {
  const { t } = useT()
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <Stack gap="xs">
      <TextField label={label} multiline value={text} onChange={setText} />
      <Stack direction="horizontal" gap="sm" wrap>
        {text !== value && (
          <Button variant="secondary" size="sm" icon="save" onPress={() => onSave(text)}>
            {t('save')}
          </Button>
        )}
        {from?.trim() && from.trim() !== text.trim() && fromLabel && (
          <Button variant="ghost" size="sm" onPress={() => setText(from.trim())}>
            {fromLabel}
          </Button>
        )}
      </Stack>
    </Stack>
  )
}

/**
 * HR builds the reference section by section (OPEN-268): the modules each section offers to pick, the grade and text
 * of each assessment section, the tasks and achievements HR takes from the manager's input or writes.
 */
export function SectionsBuilder({ r, queue }: { r: ReferenceView; queue: Queue }) {
  const { t } = useT()
  const res = useReadAction<{ sections: Planned[]; missing: string[]; reviewed: boolean; version: string }>(app, 'draftSections', { id: r.id }, { collections: ['references', 'modules', 'sections'] })
  const update = useAction(app, 'updateReference')
  const run = (data: Record<string, unknown>, refused?: () => void) =>
    void attempt(t, () => queue(() => update.run({ id: r.id, ...data })).catch((err: unknown) => { refused?.(); throw err }))
  const sections = res.data?.sections ?? []
  const [ticks] = useState(picks)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => ticks.heldNow(Object.fromEntries(sections.map((s) => [s.key, s.picked]))), [ticks, sections])
  const a = r.assessment
  const qualified = r.type === 'qualified'
  let gradedShown = false
  return (
    <Stack gap="md">
      {res.data && !res.data.reviewed && <Banner tone="warning">{t('notReviewedByLawyer', { version: res.data.version })}</Banner>}
      {sections.map((s) => {
        if (s.graded) {
          // The assessment sections show as one card: the grades come from the manager's input next to it.
          if (!qualified || gradedShown) return null
          gradedShown = true
          const graded = sections.filter((x) => x.graded && x.applies)
          return (
            <Card key="assessment" padding="md">
              <Stack gap="sm">
                <Stack direction="horizontal" justify="between" align="center" gap="sm">
                  <Heading level={3}>{t('section_assessment')}</Heading>
                  <Help terms={['grades', 'tone']} />
                </Stack>
                <Text tone="muted" size="sm">{t('sectionHint_assessment')}</Text>
                {graded.map((g) => (
                  <Stack key={g.key} gap="xs">
                    <Stack direction="horizontal" gap="sm" align="center" wrap>
                      <Text weight="medium">{t(`section_${g.key}` as Key)}</Text>
                      <Badge tone={g.grade ? (g.grade > 3 ? 'warning' : 'success') : 'neutral'}>{g.grade ? t(`grade_${g.grade}` as Key) : t('noGrade')}</Badge>
                    </Stack>
                    {g.text ? <Text tone="muted" size="sm">{g.text}</Text> : <Text tone="muted" size="sm">{t('gradeMissingHint')}</Text>}
                  </Stack>
                ))}
              </Stack>
            </Card>
          )
        }
        if (!qualified && s.key === 'achievements') return null
        if (s.key === 'reason' && r.kind === 'interim' && !r.why?.trim() && !s.chosen) return null
        const title = s.name ?? t(`section_${s.key}` as Key)
        const hint = s.name ? t('sectionHint_own') : t(`sectionHint_${s.key}${s.key === 'reason' && r.kind === 'interim' ? 'Interim' : ''}` as Key)
        const terms = SECTION_TERMS[s.key]
        const picked = ticks.of(s.key, s.picked)
        const toggle = (id: string, on: boolean) => {
          run({ choices: { [s.key]: ticks.toggle(s.key, s.picked, id, on) } }, () => (ticks.forget(s.key), redraw()))
          redraw()
        }
        return (
          <Card key={s.key} padding="md">
            <Stack gap="sm">
              <Stack direction="horizontal" justify="between" align="center" gap="sm">
                <Stack direction="horizontal" gap="sm" align="center" wrap>
                  <Heading level={3}>{title}</Heading>
                  {!s.chosen && s.picked.length > 0 && <Badge tone="neutral">{t('defaultPicked')}</Badge>}
                </Stack>
                {terms && <Help terms={terms} />}
              </Stack>
              <Text tone="muted" size="sm">{hint}</Text>
              {s.key === 'reason' && r.kind === 'final' && <Checkbox label={t('leavingWished')} checked={r.leavingWished} onChange={(leavingWished) => run({ leavingWished })} />}
              {s.key === 'tasks' && <SavedText label={r.template === 'trainee' ? t('trainingDuties') : t('duties')} value={r.duties ?? ''} onSave={(duties) => run({ duties })} from={a?.tasks} fromLabel={t('useManagerTasks')} />}
              {s.key === 'achievements' && <SavedText label={t('achievements')} value={r.achievements ?? ''} onSave={(achievements) => run({ achievements })} from={a?.achievements} fromLabel={t('useManagerAchievements')} />}
              {s.applies && s.options.length > 0 && (
                <Stack gap="xs">
                  {(s.key === 'tasks' || s.key === 'achievements') && <Text size="sm" weight="medium">{t('leadIn')}</Text>}
                  {s.options.map((o) => (
                    <Checkbox key={o.id} label={o.own ? `${o.text} (${t('ownModule')})` : o.text} checked={picked.includes(o.id)} onChange={(on) => toggle(o.id, on)} />
                  ))}
                </Stack>
              )}
              {s.applies && s.options.length === 0 && <Text tone="muted" size="sm">{t('noModulesHere')}</Text>}
              {s.chosen && !s.name && (
                <Stack direction="horizontal">
                  <Button variant="ghost" size="sm" icon="restore" onPress={() => (ticks.forget(s.key), run({ choices: { [s.key]: null } }))}>
                    {t('useDefault')}
                  </Button>
                </Stack>
              )}
              {s.key === 'closing' && r.kind === 'final' && qualified && picked.length === 0 && <Text tone="muted" size="sm">{t('closingNone')}</Text>}
            </Stack>
          </Card>
        )
      })}
    </Stack>
  )
}
