/**
 * What Payroll data reads from HR Core (ADR 0007). The reader is `ctx.formats` on
 * the server; without a holder it finds nothing, and Payroll data shows
 * that HR Core is missing instead of guessing.
 */

export type ContractItem = { ref: string; format: string; state: string | null } & Record<string, unknown>

export type ContractReader = {
  get(ref: string): Promise<ContractItem | null>
  list(format: string, query: { where?: Record<string, string>; limit?: number; cursor?: string }): Promise<{ items: ContractItem[]; next?: string | null }>
}

export const ASKED_CONTRACTS = ['employee@1', 'employment@1', 'legal-entity@1', 'location@1', 'working-time@1', 'org-assignment@1'] as const

export type LegalEntity = { ref: string; name: string; country: string | null }

export const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)

/** A holder that refuses a read gives nothing; Payroll data never fails a person's call because HR Core said no. */
export async function quietly<T>(work: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await work()
  } catch {
    return empty
  }
}

export function legalEntityOf(item: ContractItem): LegalEntity {
  const country = text(item.country)
  return { ref: item.ref, name: text(item.name) ?? '', country: country ? country.toUpperCase() : null }
}

/** Every legal entity HR Core lets the caller read, by name. */
export async function legalEntities(reader: ContractReader): Promise<LegalEntity[]> {
  const out: LegalEntity[] = []
  let cursor: string | undefined
  for (let page = 0; page < 5; page++) {
    const res = await quietly(() => reader.list('legal-entity@1', { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    out.push(...res.items.filter((i) => i.format === 'legal-entity@1' && !text(i.dissolvedOn)).map(legalEntityOf))
    if (!res.next) break
    cursor = res.next
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** What Payroll data reads of an employment (employment@1). */
export type Employment = {
  ref: string
  employee: string | null
  relationship: string | null
  legalEntity: string | null
  location: string | null
  manager: string | null
  personnelNumber: string | null
  costCenter: string | null
  exitType: string | null
  startDate: string | null
  exitDate: string | null
}

export function employmentOf(item: ContractItem): Employment {
  return {
    ref: item.ref,
    employee: text(item.employee),
    relationship: text(item.relationship),
    legalEntity: text(item.legalEntity),
    location: text(item.location),
    manager: text(item.manager),
    personnelNumber: text(item.personnelNumber),
    costCenter: text(item.costCenter),
    exitType: text(item.exitType),
    startDate: text(item.startDate),
    exitDate: text(item.exitDate),
  }
}

/** Whether an employment runs on a day: started, and not yet past its exit. */
export const runsOn = (e: Employment, day: string): boolean => (!e.startDate || e.startDate <= day) && (!e.exitDate || e.exitDate >= day)

/** The employments of an Openbase account that run on a day, through the employee records naming the account. */
export async function employmentsOfPerson(reader: ContractReader, person: string, day: string): Promise<Employment[]> {
  const employees = (await quietly(() => reader.list('employee@1', { where: { account: person }, limit: 5 }), { items: [] })).items
  const out: Employment[] = []
  for (const employee of employees) {
    const found = (await quietly(() => reader.list('employment@1', { where: { employee: employee.ref }, limit: 20 }), { items: [] })).items
    out.push(...found.filter((i) => i.format === 'employment@1' && i.state !== 'left').map(employmentOf).filter((e) => runsOn(e, day)))
  }
  return out
}

/** The Openbase account of an employee ref, e.g. an employment's manager. */
export async function accountOf(reader: ContractReader, employeeRef: string | null): Promise<string | null> {
  if (!employeeRef) return null
  const e = await quietly(() => reader.get(employeeRef), null)
  return e?.format === 'employee@1' ? text(e.account) : null
}

/** The IANA time zone of a location, which a workday is counted in. */
export async function timeZoneOf(reader: ContractReader, location: string | null): Promise<string | null> {
  if (!location) return null
  const l = await quietly(() => reader.get(location), null)
  return l?.format === 'location@1' ? text(l.timeZone) : null
}

/** The employments of a legal entity HR Core lets the caller read, including those that ended. */
export async function employmentsOfEntity(reader: ContractReader, legalEntity: string): Promise<Employment[]> {
  const out: Employment[] = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page++) {
    const res = await quietly(() => reader.list('employment@1', { where: { legalEntity }, limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    out.push(...res.items.filter((i) => i.format === 'employment@1').map(employmentOf))
    if (!res.next) break
    cursor = res.next
  }
  return out
}

/** An employee's name and Openbase account, from employee@1; `accountGuest` is the guest the person is before the start, until the account is linked. */
export type Employee = { ref: string; name: string; account: string | null; accountGuest: string | null; firstName: string | null; lastName: string | null; title: string | null }

export async function employeeOf(reader: ContractReader, ref: string | null): Promise<Employee | null> {
  if (!ref) return null
  const e = await quietly(() => reader.get(ref), null)
  if (e?.format !== 'employee@1') return null
  const name = text(e.displayName) ?? [text(e.firstName), text(e.lastName)].filter(Boolean).join(' ')
  return { ref, name, account: text(e.account), accountGuest: text(e.accountGuest), firstName: text(e.firstName), lastName: text(e.lastName), title: text(e.title) }
}

/** One employment by its ref, or null when HR Core does not share it with the caller. */
export async function employmentByRef(reader: ContractReader, ref: string): Promise<Employment | null> {
  const e = await quietly(() => reader.get(ref), null)
  return e?.format === 'employment@1' ? employmentOf(e) : null
}

/** Every employment of an Openbase account, ended ones included, through the employee records naming the account. */
export async function allEmploymentsOfPerson(reader: ContractReader, person: string): Promise<Employment[]> {
  const employees = (await quietly(() => reader.list('employee@1', { where: { account: person }, limit: 5 }), { items: [] })).items
  const out: Employment[] = []
  for (const employee of employees) {
    const found = (await quietly(() => reader.list('employment@1', { where: { employee: employee.ref }, limit: 20 }), { items: [] })).items
    out.push(...found.filter((i) => i.format === 'employment@1').map(employmentOf))
  }
  return out
}
