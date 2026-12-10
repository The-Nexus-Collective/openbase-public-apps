import type { ReactNode } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Filter, FilterBar, type FilterOption } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Filter as Narrowing } from '../shared/analytics'
import { relationshipLabel } from './format'
import { useHrNames } from './hr-names'
import { useT } from './i18n'

export type Options = {
  teams: { ref: string; name: string; parent: string | null }[]
  locations: { ref: string; name: string }[]
  legalEntities: { ref: string; name: string }[]
  relationships: string[]
  onlySelf: boolean
}

export function useOptions() {
  return useReadAction<Options>(app, 'filterOptions', {}, { collections: [] }).data
}

/** A team with the teams above it, e.g. "Engineering › Platform", so teams of the same name stay apart. */
function teamPath(teams: Options['teams'], ref: string): string {
  const byRef = new Map(teams.map((t) => [t.ref, t]))
  const names: string[] = []
  for (let at = byRef.get(ref); at && names.length < 8; at = at.parent ? byRef.get(at.parent) : undefined) names.unshift(at.name)
  return names.join(' › ')
}

/** Filter chips for team (with the teams inside it), location, legal entity and relationship, after the chips a page passes; `actions` sit at the right, e.g. the day. */
export function Filters({ value, onChange, actions, children, onClear }: { value: Narrowing; onChange: (next: Narrowing) => void; actions?: ReactNode; children?: ReactNode; onClear?: () => void }) {
  const named = useHrNames()
  const { t, locale } = useT()
  const options = useOptions()
  const sorted = (list: FilterOption[]) => [...list].sort((a, b) => a.label.localeCompare(b.label, locale))
  const teams = sorted((options?.teams ?? []).map((x) => ({ value: x.ref, label: teamPath(options?.teams ?? [], x.ref) })))
  const locations = (options?.locations ?? []).map((x) => ({ value: x.ref, label: x.name }))
  const entities = (options?.legalEntities ?? []).map((x) => ({ value: x.ref, label: x.name }))
  const relationships = sorted((options?.relationships ?? []).map((r) => ({ value: r, label: relationshipLabel(t, r, named) })))
  const set = (key: keyof Narrowing) => (v: unknown) => onChange({ ...value, [key]: typeof v === 'string' && v ? v : null })
  return (
    <FilterBar
      onClear={() => {
        onChange({})
        onClear?.()
      }}
      actions={actions}
    >
      {children}
      <Filter id="team" label={t('team')} value={value.team ?? ''} options={teams} searchable onChange={set('team')} />
      <Filter id="location" label={t('location')} value={value.location ?? ''} options={locations} onChange={set('location')} />
      {entities.length > 1 ? <Filter id="legalEntity" label={t('legalEntity')} value={value.legalEntity ?? ''} options={entities} onChange={set('legalEntity')} /> : null}
      <Filter id="relationship" label={t('relationship')} value={value.relationship ?? ''} options={relationships} onChange={set('relationship')} />
    </FilterBar>
  )
}

/** The filter as action input: only what is set. */
export function filterInput(filter: Narrowing): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of ['team', 'location', 'legalEntity', 'relationship'] as const) {
    const v = filter[k]
    if (v) out[k] = v
  }
  return out
}
