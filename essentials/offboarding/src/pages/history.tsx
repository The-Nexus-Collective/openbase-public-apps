import { Section, Table } from '@openbase/app-sdk/ui'
import { useT } from '../i18n'
import type { RunView, StepView } from '../views'

/** What HR changed on this person's run that the law cares about, newest first, each with its reason (O10). HR only. */
export function HistorySection({ run, steps }: { run: RunView; steps: StepView[] }) {
  const { t, tx, date } = useT()
  const names = new Map(steps.map((s) => [s.id, tx(s.name)]))
  return (
    <Section title={t('history')} description={t('historyHint')}>
      <Table
        columns={[
          { key: 'on', label: t('historyOn'), width: 'sm' },
          { key: 'step', label: t('step') },
          { key: 'change', label: t('historyChange') },
          { key: 'reason', label: t('historyReason') },
          { key: 'by', label: t('historyBy'), type: 'person', width: 'md' },
        ]}
        rows={[...run.history].reverse().map((e, i) => ({
          id: `${e.at}-${i}`,
          on: date(e.at.slice(0, 10)),
          step: names.get(e.step) ?? e.key,
          change: t(e.what === 'blocksOff' ? 'blocksDismissalOff' : 'blocksDismissalOn'),
          reason: e.reason ?? '',
          by: e.by,
        }))}
      />
    </Section>
  )
}
