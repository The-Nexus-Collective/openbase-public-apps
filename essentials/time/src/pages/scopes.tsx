import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, Form, PersonSelect, Section } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { LegalEntity } from '../../shared/hr'
import { attempt, useT } from '../i18n'
import { Confirm } from '../confirm'
import { Table } from '../table'

/** Who is HR for some legal entities only (§17), on the Settings page for Time admins. */
export function HrScopes({ entities }: { entities: LegalEntity[] }) {
  const { t } = useT()
  const save = useAction(app, 'saveHrScope')
  const { items } = useCollection(app, 'hrScopes', { limit: 200 })
  const [open, setOpen] = useState(false)
  const [person, setPerson] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [ending, setEnding] = useState<string | null>(null)
  const name = new Map(entities.map((e) => [e.ref, e.name]))
  const rows = items
    .filter((s) => Array.isArray(s.legalEntities) && s.legalEntities.length)
    .map((s) => ({ id: s.id, person: s.person, entities: (s.legalEntities as string[]).map((r) => name.get(r) ?? '').join(', ') }))
  async function submit() {
    if (await attempt(t, () => save.run({ person, legalEntities: chosen }))) setOpen(false)
  }
  return (
    <Section
      title={t('hrScopes')}
      description={t('hrScopesHint')}
      actions={
        <Button variant="secondary" icon="add" onPress={() => setOpen(true)}>
          {t('addHrScope')}
        </Button>
      }
    >
      {rows.length > 0 && (
        <Table
          columns={[
            { key: 'person', label: t('person'), type: 'person' },
            { key: 'entities', label: t('legalEntity') },
          ]}
          rows={rows}
          rowActions={[{ id: 'end', label: t('endHrScope'), icon: 'x' }]}
          onRowAction={(d) => {
            const s = items.find((x) => x.id === d.rowId)
            if (s && d.actionId === 'end') setEnding(s.person)
          }}
        />
      )}
      {ending && (
        <Confirm
          title={t('endHrScopeTitle')}
          text={t('endHrScopeText')}
          action={t('endHrScope')}
          tone="danger"
          loading={save.loading}
          onConfirm={() => attempt(t, () => save.run({ person: ending, legalEntities: [] }))}
          onClose={() => setEnding(null)}
        />
      )}
      {open && (
        <Dialog
          open
          title={t('addHrScope')}
          description={t('hrScopesHint')}
          onClose={() => setOpen(false)}
          actions={
            <>
              <Button variant="secondary" onPress={() => setOpen(false)}>
                {t('cancel')}
              </Button>
              <Button variant="primary" type="submit" loading={save.loading} disabled={!person}>
                {t('save')}
              </Button>
            </>
          }
        >
          <Form onSubmit={() => void submit()}>
            <PersonSelect app={app} label={t('person')} value={person || null} onChange={setPerson} />
            {entities.map((e) => (
              <Checkbox key={e.ref} label={e.name} checked={chosen.includes(e.ref)} onChange={(on) => setChosen((c) => (on ? [...c, e.ref] : c.filter((x) => x !== e.ref)))} />
            ))}
          </Form>
        </Dialog>
      )}
    </Section>
  )
}
