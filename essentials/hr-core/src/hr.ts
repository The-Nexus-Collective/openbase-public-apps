import { useMemo } from 'react'
import { useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import { notify, type SelectOption, type Tone } from '@openbase/app-sdk/ui'
import type { RecordOf } from '@openbase/app-sdk'
import app from '../openbase.app'
import { countingEmployment, localDay, zonesFrom, type Zones } from '../shared/zones'
import type { FixedTermWarning } from '../shared/exits'
import type { DataIssue, EmployeeState, EmploymentState } from '../shared/hr'
import type { AccountStatus } from '../shared/accounts'

type C = (typeof app)['collections']
export type Rec<K extends keyof C> = RecordOf<C[K]>

export type PersonRow = {
  id: string
  name: string
  firstName: string
  lastName: string
  account: string | null
  accountStatus: AccountStatus
  workEmail: string | null
  state: EmployeeState
  employment: string | null
  employmentState: EmploymentState | null
  jobTitle: string | null
  team: string | null
  teamName: string | null
  location: string | null
  locationName: string | null
  legalEntityName: string | null
  startDate: string | null
  /** The seniority date, else the start: where anniversaries count from. */
  since: string | null
  exitDate: string | null
  manager: string | null
  issues: DataIssue[]
  /** Values of fields the workspace added, by `$key`, to the person and to the current employment. */
  custom: { person: Record<string, unknown>; employment: Record<string, unknown> }
}
/** Where HR teams may hire: the legal entities, locations and teams they cover; null for HR of the whole company. */
export type HrLimits = { legalEntities: string[]; locations: string[]; teams: string[] } | null
export type PeopleResult = { people: PersonRow[]; total: number; mine: string | null; hr: boolean; hrLimits: HrLimits; canDelete: boolean; canPrivate: boolean; canExport: boolean; canImport: boolean }

type Named = { teamName: string | null; locationName: string | null; managerName: string | null; dottedLineManagerName: string | null }
export type EmploymentView = Rec<'employments'> &
  Named & { legalEntityName: string | null; legalEntityCountry: string | null; assignments: (Rec<'orgAssignments'> & Named)[]; workingTimes: Rec<'workingTimes'>[]; costShares: { code: string; share: number }[]; warnings: FixedTermWarning[]; hr: boolean; exits: boolean }
export type Colleague = { id: string | null; name: string; jobTitle: string | null; account: string | null }
export type Overview = {
  person: Rec<'employees'> & { name: string }
  hr: boolean
  self: boolean
  current: string | null
  employments: EmploymentView[]
  details: Rec<'personalDetails'> | null
  detailsVisible: boolean
  /** The person themself, or HR with the pay right. */
  payVisible: boolean
  payChanges: { date: string; percent: number | null; reason: string | null }[]
  canDelete: boolean
  /** HR of the person with the notes right. */
  canNotes: boolean
  reports: Colleague[]
  peers: Colleague[]
  timeZone: string | null
  changes: Rec<'personalChanges'>[]
  notes: Rec<'notes'>[]
}

export const PEOPLE_COLLECTIONS = ['employees', 'employments', 'orgAssignments', 'teams', 'locations', 'legalEntities'] as const
export const PERSON_COLLECTIONS = [...PEOPLE_COLLECTIONS, 'workingTimes', 'personalDetails', 'personalChanges', 'payEntries'] as const

/** Whether the person may change master data; the platform enforces it either way. */
export function useHr(): { hr: boolean; loaded: boolean } {
  const { access } = useMe(app)
  return { hr: Boolean(access && (access.isAdmin || access.roles.includes('hr'))), loaded: access !== null }
}

export function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err)
}

/** Runs one action and shows its refusal as a notice; true when it went through. */
export async function attempt(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run()
    return true
  } catch (err) {
    void notify({ message: errorText(err), tone: 'danger' })
    return false
  }
}

/** A change that may become a proposal: tells the person when it waits for approval. Returns whether it went through. */
export async function attemptChange(run: () => Promise<unknown>, waiting: string): Promise<boolean> {
  try {
    const result = (await run()) as { proposal?: { state?: string; needsApproval?: boolean | null } | null } | null
    const p = result?.proposal
    if (p?.needsApproval && p.state === 'inApproval') void notify({ message: waiting, tone: 'success' })
    return true
  } catch (err) {
    void notify({ message: errorText(err), tone: 'danger' })
    return false
  }
}

/** The cost centre, or a split as "K-100 60 % · K-200 40 %" in the person's number format. */
export function costCenterText(e: { costCenter?: string | null; costShares?: readonly { code: string; share: number }[] | null }, locale: string): string {
  if (!e.costShares?.length) return e.costCenter ?? ''
  const pct = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 })
  return e.costShares.map((c) => `${c.code} ${pct.format(c.share / 100)}`).join(' · ')
}

export function formatDate(date: string | null | undefined, locale: string): string {
  if (!date) return ''
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
  } catch {
    return date
  }
}

/**
 * A day as a property row: the shell shows a `date` row's value as stored
 * (2027-02-15), so a row the reader only reads is text in their language
 * (15.02.2027, 15 lut 2027). A row they edit keeps the date picker.
 * TODO: keep `date` for read-only rows once the shell formats them (OPEN-229).
 */
export function dayRow(value: string | null | undefined, locale: string, editable: boolean): { type?: 'date'; value: string } {
  return editable ? { type: 'date', value: value ?? '' } : { value: formatDate(value, locale) }
}

/** Day and month without the year, e.g. 24 December, for yearly company days. */
export function formatDayMonth(date: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
  } catch {
    return date.slice(5)
  }
}

/** An amount in its currency, in the reader's language; the amount as it is when the currency is unknown to the browser. */
export function formatMoney(m: { amount: string; currency: string } | null | undefined, locale: string): string {
  if (!m) return ''
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: m.currency }).format(Number(m.amount))
  } catch {
    return `${m.amount} ${m.currency}`
  }
}

/** A share such as 50 %, without a sign: a component given as a percent of base pay. */
export function formatShare(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(n / 100)
}

export function formatPercent(n: number, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(n / 100)
}

export function formatHours(n: number | null | undefined, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n ?? 0)
}

export const EMPLOYEE_TONES: Record<EmployeeState, Tone> = { joining: 'info', active: 'success', departing: 'warning', former: 'neutral', reduced: 'neutral', erased: 'neutral' }
export const EMPLOYMENT_TONES: Record<EmploymentState, Tone> = { hired: 'info', active: 'success', leaving: 'warning', left: 'neutral' }

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The bytes of a base64 `data:` URL, e.g. a picture a canvas made; app pages decode it themselves, without browser APIs. */
export function bytesOfDataUrl(url: string): Uint8Array<ArrayBuffer> {
  const text = url.slice(url.indexOf(',') + 1).replace(/=+$/, '')
  const out = new Uint8Array(new ArrayBuffer(Math.floor((text.length * 3) / 4)))
  let bits = 0
  let value = 0
  let at = 0
  for (const ch of text) {
    const n = B64.indexOf(ch)
    if (n < 0) continue
    value = (value << 6) | n
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[at++] = (value >> bits) & 0xff
    }
  }
  return out.slice(0, at)
}

/** Teams as choices named by their path through the teams above, e.g. Finance › Accounting, in that order. */
export function teamPaths(teams: readonly { id: string; name: string; parent?: string | null }[]): SelectOption[] {
  const byId = new Map(teams.map((t) => [t.id, t]))
  const path = (t: { id: string; name: string; parent?: string | null }) => {
    const names = [t.name]
    for (let up = t.parent ? byId.get(t.parent) : undefined, depth = 0; up && depth < 20; up = up.parent ? byId.get(up.parent) : undefined, depth++) names.unshift(up.name)
    return names.join(' › ')
  }
  return teams.map((t) => ({ value: t.id, label: path(t) })).sort((a, b) => a.label.localeCompare(b.label))
}

/** Teams, locations, legal entities, templates and people as choices for pickers. */
export function useChoices() {
  const zones = useZones()
  const teams = useCollection(app, 'teams', { orderBy: { field: 'name' }, limit: 500 })
  const locations = useCollection(app, 'locations', { orderBy: { field: 'name' }, limit: 500 })
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'createdAt' }, limit: 500 })
  const templates = useCollection(app, 'workingTimeTemplates', { orderBy: { field: 'name' }, limit: 500 })
  const costCenters = useCollection(app, 'costCenters', { orderBy: { field: 'code' }, limit: 500 })
  const jobTitles = useCollection(app, 'jobTitles', { orderBy: { field: 'name' }, limit: 500 })
  const people = useReadAction<PeopleResult>(app, 'listPeople', {}, { collections: ['employees', 'employments'] })
  const opt = (rows: readonly { id: string; name: string }[]): SelectOption[] => rows.map((r) => ({ value: r.id, label: r.name }))
  return {
    teams: teams.items,
    locations: locations.items,
    entities: entities.items,
    templates: templates.items,
    costCenters: costCenters.items,
    jobTitles: jobTitles.items,
    people: people.data?.people ?? [],
    teamOptions: teamPaths(teams.items),
    locationOptions: opt(locations.items),
    entityOptions: opt(entities.items),
    // HR teams hire only where they are HR: into their legal entities, or at their locations whatever the legal entity.
    hrLimits: people.data?.hrLimits ?? null,
    hireEntities: entities.items.filter((e) => {
      const limits = people.data?.hrLimits
      // A dissolved legal entity hires nobody any more.
      if (e.dissolvedOn && e.dissolvedOn <= todayLocal(zones.ofLegalEntity(e.id))) return false
      return !limits || limits.locations.length > 0 || limits.teams.length > 0 || limits.legalEntities.includes(e.id)
    }),
    templateOptions: opt(templates.items),
    peopleOptions: (people.data?.people ?? []).map((p) => ({ value: p.id, label: p.name })),
  }
}

/** Which zone counts which day (shared/zones.ts), from the same locations and legal entities the server reads. */
export function useZones(): Zones {
  const locations = useCollection(app, 'locations', { orderBy: { field: 'name' }, limit: 500 })
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'createdAt' }, limit: 500 })
  return useMemo(
    () =>
      zonesFrom(
        entities.items.map((e) => ({ id: e.id, createdAt: String(e.createdAt ?? '') })),
        locations.items.map((l) => ({ id: l.id, legalEntity: l.legalEntity ?? null, timeZone: l.timeZone ?? null, createdAt: String(l.createdAt ?? '') })),
      ),
    [entities.items, locations.items],
  )
}

/** Today for the company, as the server counts it. */
export function useCompanyDay(): string {
  return todayLocal(useZones().company)
}

/** The zone the person's days count in: their work location's; the company's while their employments load or none is readable. */
export function usePersonZone(employee: string | null | undefined): string {
  const zones = useZones()
  const { items } = useCollection(app, 'employments', { where: { employee: employee ?? '' }, limit: 20 })
  const e = employee ? countingEmployment(items) : undefined
  return e ? zones.ofEmployment(e) : zones.company
}

/** Today where the person works, as the server counts it. */
export function usePersonDay(employee: string | null | undefined): string {
  return todayLocal(usePersonZone(employee))
}

/** Today where an employment's person works, as the server counts it. */
export function useEmploymentDay(employment: { location?: string | null; legalEntity?: string | null } | null | undefined): string {
  const zones = useZones()
  return todayLocal(employment ? zones.ofEmployment(employment) : zones.company)
}

/** Each person's day today, for a list over many people; the company's for someone without a readable employment. */
export function usePeopleDays(): (employee: string | null | undefined) => string {
  const zones = useZones()
  const { items } = useCollection(app, 'employments', { limit: 500 })
  return useMemo(() => {
    const by = new Map<string, Rec<'employments'>[]>()
    for (const e of items) by.set(e.employee, [...(by.get(e.employee) ?? []), e])
    return (employee) => {
      const e = employee ? countingEmployment(by.get(employee) ?? []) : undefined
      return todayLocal(e ? zones.ofEmployment(e) : zones.company)
    }
  }, [zones, items])
}

/** Today as YYYY-MM-DD in a time zone: the company's (`useZones().company`) or a person's (`dayZone` of their overview), as the server counts it. */
export function todayLocal(timeZone: string): string {
  return localDay(timeZone)
}
