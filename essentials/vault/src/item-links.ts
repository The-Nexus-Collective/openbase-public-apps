type Linked = { record: { id: string; linkId?: string | null }; damaged?: true }

export const linkIdFor = (record: Linked['record']): string => record.linkId || record.id

/** Prefer a still-live original, otherwise a single moved item in this vault. */
export function localItemLink<T extends Linked>(rows: ReadonlyMap<string, T>, id: string): T | undefined {
  const exact = rows.get(id)
  if (exact) return exact.damaged ? undefined : exact
  const aliases = [...rows.values()].filter((row) => row.record.linkId === id)
  return aliases.length === 1 && !aliases[0]?.damaged ? aliases[0] : undefined
}
