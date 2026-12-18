/** What HR sets up, in the order to do it; each step says when it is needed and when to skip it. */
export type ChecklistStep = { key: 'people' | 'template' | 'legal' | 'groups' | 'hrScope' | 'connections' | 'check'; done: boolean }

export type ChecklistInput = {
  /** Whether HR Core has a person with an employment the HR person reads. */
  people: boolean
  /** Templates not archived with at least one step. */
  templates: number
  /** The country packs offered, and whether each was added. */
  packs: { country: string; added: boolean }[]
  groups: number
  /** Legal entities HR Core knows; with fewer than two, HR per legal entity does not apply. */
  legalEntities: number
  /** Whether any HR holder is named for a legal entity. */
  scoped: boolean
  /** Apps HR lets read the steps of onboardings (connections). */
  readers: number
  /** Findings of the setup check. */
  problems: number
}

export function setupChecklist(i: ChecklistInput): ChecklistStep[] {
  const steps: ChecklistStep[] = [
    { key: 'people', done: i.people },
    { key: 'template', done: i.templates > 0 },
    { key: 'legal', done: i.packs.some((p) => p.added) },
    { key: 'groups', done: i.groups > 0 },
  ]
  if (i.legalEntities > 1) steps.push({ key: 'hrScope', done: i.scoped })
  steps.push({ key: 'connections', done: i.readers > 0 })
  steps.push({ key: 'check', done: i.templates > 0 && i.problems === 0 })
  return steps
}
