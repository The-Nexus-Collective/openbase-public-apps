import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Select, Stack } from '@openbase/app-sdk/ui'
import app, { ROLLUP_AGGREGATES, type DatabaseProperty } from '../../openbase.app'
import { useCall } from '../call'
import { fill, useStrings, type Strings } from '../i18n'
import { FormulaEditor } from './formula-editor'
import type { PreviewRow } from './formula-preview'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>

export const editsComputed = (p: DatabaseProperty) => p.type === 'formula' || p.type === 'rollup'

export function ComputedDialog({ database, property, properties, row, onClose, run }: { database: string; property: DatabaseProperty | null; properties: DatabaseProperty[]; row: PreviewRow | null; onClose: () => void; run: Run }) {
  return property ? <Editor key={property.id} database={database} p={property} properties={properties} row={row} onClose={onClose} run={run} /> : null
}

function Editor({ database, p, properties, row, onClose, run }: { database: string; p: DatabaseProperty; properties: DatabaseProperty[]; row: PreviewRow | null; onClose: () => void; run: Run }) {
  const t = useStrings()
  const change = useCall('changeProperty')
  const [formula, setFormula] = useState(p.formula ?? '')
  const [relation, setRelation] = useState(p.rollup?.relation ?? '')
  const [of, setOf] = useState(p.rollup?.property ?? '')
  const [aggregate, setAggregate] = useState<string>(p.rollup?.aggregate ?? 'count')
  const target = properties.find((x) => x.id === relation)?.relation ?? null
  const targetProps = useReadAction<{ properties: { id: string; name: string; type: string }[] }>(app, 'databaseProperties', p.type === 'rollup' && target ? { database: target } : null, { collections: ['pages'], touches: (c) => c.id === target })
  const ready = p.type === 'formula' ? !!formula.trim() : !!relation && !!of
  const save = () =>
    void run(async () => {
      if (!ready) return
      await change.run({ database, property: p.id, ...(p.type === 'formula' ? { formula: formula.trim() } : { rollup: { relation, property: of, aggregate } }) })
      onClose()
    }, t.propertySettingsSaved)
  return (
    <Dialog
      open
      title={fill(p.type === 'formula' ? t.editFormulaOf : t.editRollupOf, { name: p.name })}
      {...(p.type === 'formula' ? { size: 'lg' as const } : {})}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t.cancel}</Button>
          <Button variant="primary" disabled={!ready} loading={change.loading} onPress={save}>
            {t.save}
          </Button>
        </>
      }
    >
      {p.type === 'formula' ? (
        <FormulaEditor database={database} property={p.id} name={p.name} properties={properties} row={row} value={formula} onChange={setFormula} autoFocus />
      ) : (
        <Stack gap="sm">
          <Select label={t.rollupRelation} value={relation || undefined} options={properties.filter((x) => x.type === 'relation').map((x) => ({ value: x.id, label: x.name }))} onChange={(next) => (setRelation(next), setOf(''))} />
          {relation ? <Select label={t.rollupProperty} value={of || undefined} options={[{ value: 'title', label: t.title }, ...(targetProps.data?.properties ?? []).filter((x) => x.type !== 'relation' && x.type !== 'formula' && x.type !== 'rollup').map((x) => ({ value: x.id, label: x.name }))]} onChange={setOf} /> : null}
          <Select label={t.rollupAggregate} value={aggregate} options={ROLLUP_AGGREGATES.map((a) => ({ value: a, label: t[`aggregate_${a}` as keyof Strings] as string }))} onChange={setAggregate} />
        </Stack>
      )}
    </Dialog>
  )
}
