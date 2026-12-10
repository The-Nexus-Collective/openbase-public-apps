import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { isTimeZone } from '../shared/dates'
import { HOLIDAY_CALENDAR_MAX, placeOf } from '../shared/holiday-calendar'
import { COUNTRY, CURRENCY, RELATIONSHIPS, TEAM_KINDS } from '../shared/hr'
import { cleanCheckups, MAX_CHECKUP_LENGTH, MAX_CHECKUPS, POSTINGS } from '../shared/legal-facts'
import { PAY_FOR_MANAGERS } from '../shared/pay'
import { SELF_MODES } from '../shared/proposals'
import { listOf, VIEW_LISTS } from '../shared/views'

/** What of their own place an HR team's members may cover. */
const OWN = ['legalEntity', 'location', 'team']
import { holidayBook } from './holidays'
import { payGrant } from './pay'
import { coveredTeams, grantedApps, insertGranted, refreshCoveredTeams, refreshReaderApps, refreshTeamHr } from './sync'
import { forgetCostCenters, forgetHrTeams, checkCostCenter, conflict, existing, forbidden, invalid, isHr, listAll, notFound, patchOf, requireHr, trimmed, type Ctx, type Rec } from './model'
import { healthGrant } from './payroll-details'
import { refreshZones } from './zones'

function checkCountry(country: string | null | undefined): string | null {
  const c = trimmed(country)?.toUpperCase() ?? null
  if (c && !COUNTRY.test(c)) throw invalid('A country is its two-letter ISO code', ['country: e.g. DE, AT, PL'])
  return c
}

/** Refuses deleting what records still name, with what names it. */
async function stillUsed(ctx: Ctx, what: string, checks: Promise<number>[]): Promise<void> {
  const counts = await Promise.all(checks)
  const total = counts.reduce((a, b) => a + b, 0)
  if (total) throw conflict(`${what} is still used by ${total} record(s): employments, planned changes, company days, locations or teams. Move them elsewhere first.`)
}

function checkCurrency(value: string | null | undefined): string | null {
  const code = trimmed(value)?.toUpperCase() ?? null
  if (code && !CURRENCY.test(code)) throw invalid('A currency is its three-letter ISO code', ['currency: e.g. EUR, CHF, PLN'])
  return code
}

export const saveTeam = defineAction(
  app,
  {
    title: 'Save team',
    description: 'Creates a team, or changes one when `team` is given: its name, its kind (department or team), the team it belongs to (`parent`), its lead, co-lead and deputy lead (people of HR Core), a short code, a description and cost centre. A team never sits inside itself. Fields left out keep their value; null clears one. Returns the team.',
    effect: 'write',
    input: {
      team: f.ref('teams', { label: 'Team', description: 'Leave out to create one.' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
      kind: f.enum(TEAM_KINDS, { label: 'Kind', description: 'department or team.' }),
      parent: f.ref('teams', { label: 'Part of' }),
      lead: f.string({ maxLength: 200, label: 'Lead', description: 'A person of HR Core: the record’s id, or its ref.' }),
      coLead: f.string({ maxLength: 200, label: 'Co-lead', description: 'A person of HR Core who leads the team together with the lead.' }),
      deputyLead: f.string({ maxLength: 200, label: 'Deputy lead', description: 'A person of HR Core who stands in for the lead.' }),
      code: f.string({ maxLength: 20, label: 'Code', description: 'e.g. FIN.' }),
      description: f.text({ maxLength: 1000, label: 'Description' }),
      costCenter: f.string({ maxLength: 40, label: 'Cost centre' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.name !== undefined && !trimmed(input.name)) throw invalid('A team needs a name', ['name: required'])
    const lead = input.lead ? (await existing(ctx, 'employees', input.lead, 'lead')).id : input.lead
    const deputyLead = input.deputyLead ? (await existing(ctx, 'employees', input.deputyLead, 'deputy lead')).id : input.deputyLead
    const coLead = input.coLead ? (await existing(ctx, 'employees', input.coLead, 'co-lead')).id : input.coLead
    if (input.parent) {
      let at: string | null | undefined = input.parent
      for (let depth = 0; at; depth++) {
        if (at === input.team || depth > 50) throw invalid('A team cannot sit inside itself', ['parent: a team outside this one'])
        const up: { parent?: string | null } | null = await ctx.db.collection('teams').get(at)
        if (!up) throw notFound('Parent team')
        at = up.parent
      }
    }
    const values = {
      ...patchOf(input, ['parent', 'costCenter', 'kind']),
      ...(lead !== undefined ? { lead } : {}),
      ...(deputyLead !== undefined ? { deputyLead } : {}),
      ...(coLead !== undefined ? { coLead } : {}),
      ...(input.code !== undefined ? { code: trimmed(input.code)?.toUpperCase() ?? null } : {}),
      ...(input.description !== undefined ? { description: trimmed(input.description) } : {}),
    }
    if ('costCenter' in values) {
      values.costCenter = trimmed(values.costCenter)
      await checkCostCenter(ctx, values.costCenter)
    }
    if (input.team) {
      const t = await ctx.db.collection('teams').get(input.team)
      if (!t) throw notFound('Team')
      const updated = await ctx.db.collection('teams').update(t.id, { ...values, ...(input.name !== undefined ? { name: trimmed(input.name)! } : {}) })
      // A team moved into another one comes under the HR teams covering that one, and leaves the ones of its old place.
      if (input.parent !== undefined && (input.parent ?? null) !== (t.parent ?? null) && (await refreshCoveredTeams(ctx))) await refreshTeamHr(ctx)
      return updated
    }
    const name = trimmed(input.name)
    if (!name) throw invalid('A team needs a name', ['name: required'])
    const made = await insertGranted(ctx, 'teams', { name, ...values })
    if (made.parent && (await refreshCoveredTeams(ctx))) await refreshTeamHr(ctx)
    return made
  },
)

export const deleteTeam = defineAction(
  app,
  {
    title: 'Delete team',
    description: 'Deletes a team that no employment, planned change or other team names any more.',
    effect: 'write',
    input: { team: f.ref('teams', { required: true, label: 'Team' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const t = await ctx.db.collection('teams').get(input.team)
    if (!t) throw notFound('Team')
    await stillUsed(ctx, `The team ${t.name}`, [
      ctx.db.collection('employments').count({ team: t.id }),
      ctx.db.collection('orgAssignments').count({ team: t.id }),
      ctx.db.collection('teams').count({ parent: t.id }),
    ])
    // Planned changes of a team that goes are moot.
    for (const c of await listAll(ctx, 'teamChanges', { team: t.id })) await ctx.db.collection('teamChanges').delete(c.id)
    await ctx.db.collection('teams').delete(t.id)
    return { removed: t.id }
  },
)

export const saveLocation = defineAction(
  app,
  {
    title: 'Save location',
    description: `Creates a location, or changes one when \`location\` is given: name, address (street, postal code, city, country as ISO code), the legal entity running it (none for a shared office), public holiday calendar, time zone and, when it differs from the legal entity, the full-time week. A calendar is a country or a country and region the OS calendar knows (holidayRegions lists them) and must belong to the location’s country (DE-BY to DE, GB-ENG to GB). Fields left out keep their value; null clears one. Returns the location.`,
    effect: 'write',
    input: {
      location: f.ref('locations', { label: 'Location', description: 'Leave out to create one.' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
      street: f.string({ maxLength: 200, label: 'Street', description: 'Street and number.' }),
      postalCode: f.string({ maxLength: 20, label: 'Postal code' }),
      city: f.string({ maxLength: 100, label: 'City' }),
      country: f.string({ maxLength: 2, label: 'Country', description: 'ISO code, e.g. DE.' }),
      legalEntity: f.ref('legalEntities', { label: 'Legal entity', description: 'The company of the group running the location; null for a shared office.' }),
      holidayCalendar: f.string({ maxLength: HOLIDAY_CALENDAR_MAX, label: 'Public holidays', description: 'A country, DE, or a country and region, DE-BY.' }),
      timeZone: f.string({ maxLength: 60, label: 'Time zone', description: 'IANA name, e.g. Europe/Berlin; the days of the people working here count in it. Empty: the zone of the legal entity’s main location.' }),
      fullTimeHours: f.number({ min: 1, max: 80, label: 'Full time', description: 'Hours a week of a full-time job here, when it differs from the legal entity’s.' }),
      currency: f.string({ maxLength: 3, label: 'Currency', description: 'ISO 4217, e.g. CHF, when it differs from the legal entity’s; null to follow it.' }),
      latitude: f.number({ min: -90, max: 90, label: 'Latitude', description: 'e.g. 48.1374.' }),
      longitude: f.number({ min: -180, max: 180, label: 'Longitude', description: 'e.g. 11.5755.' }),
      holidayExceptions: f.json<string[]>({ label: 'Not a holiday here', description: 'Keys (English names) of the calendar’s holidays that do not apply here, e.g. ["Corpus Christi"]; an empty list for none.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.name !== undefined && !trimmed(input.name)) throw invalid('A location needs a name', ['name: required'])
    const current = input.location ? await ctx.db.collection('locations').get(input.location) : null
    if (input.location && !current) throw notFound('Location')
    const country = input.country === undefined ? (current?.country ?? null) : checkCountry(input.country)
    const book = holidayBook(ctx)
    const given = input.holidayCalendar === undefined ? undefined : (trimmed(input.holidayCalendar) ?? null)
    const calendar = given === undefined ? (current?.holidayCalendar ?? null) : given && (await book.known(given))
    if (given && !calendar) throw invalid('Unknown holiday calendar', ['holidayCalendar: a country (DE) or a country and region (DE-BY) the OS calendar knows; holidayRegions lists them'])
    if (calendar && country && placeOf(calendar).country !== country) throw invalid(`The calendar ${calendar} does not belong to ${country}`, ['holidayCalendar: a calendar of the location’s country'])
    const zone = input.timeZone === undefined ? undefined : (trimmed(input.timeZone) ?? null)
    if (zone && !isTimeZone(zone)) throw invalid('Unknown time zone', ['timeZone: an IANA name such as Europe/Berlin'])
    if (input.legalEntity && !(await ctx.db.collection('legalEntities').get(input.legalEntity))) throw notFound('Legal entity')
    let exceptions: string[] | undefined
    if (input.holidayExceptions !== undefined) {
      const keys = input.holidayExceptions ?? []
      if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) throw invalid('Holiday exceptions are a list of holiday keys', ['holidayExceptions: e.g. ["Corpus Christi"]'])
      const known = calendar ? await book.keys(calendar) : []
      const unknown = keys.filter((k) => !known.includes(k))
      if (unknown.length) throw invalid(`Not a holiday of ${calendar ?? 'this location'}: ${unknown.join(', ')}`, [`holidayExceptions: keys (English names) of ${calendar ?? 'the calendar'}'s holidays, as publicHolidays lists them`])
      exceptions = [...new Set(keys)]
    }
    const values = {
      ...Object.fromEntries((['street', 'postalCode', 'city'] as const).flatMap((k) => (input[k] === undefined ? [] : [[k, trimmed(input[k])]]))),
      ...(input.legalEntity !== undefined ? { legalEntity: input.legalEntity } : {}),
      ...(input.country !== undefined ? { country } : {}),
      ...(input.holidayCalendar !== undefined ? { holidayCalendar: calendar } : {}),
      ...(zone !== undefined ? { timeZone: zone } : {}),
      ...(input.fullTimeHours !== undefined ? { fullTimeHours: input.fullTimeHours } : {}),
      ...(input.currency !== undefined ? { currency: checkCurrency(input.currency) } : {}),
      ...(exceptions !== undefined ? { holidayExceptions: exceptions } : {}),
      ...patchOf(input, ['latitude', 'longitude']),
    }
    const name = trimmed(input.name)
    if (!current && !name) throw invalid('A location needs a name', ['name: required'])
    const saved = current
      ? await ctx.db.collection('locations').update(current.id, { ...values, ...(input.name !== undefined ? { name: name! } : {}) })
      : await insertGranted(ctx, 'locations', { name: name!, ...values })
    if (!current || zone !== undefined || input.legalEntity !== undefined) await refreshZones(ctx)
    if (calendar === 'DE-BY' && current?.holidayCalendar !== 'DE-BY') await addAssumptionDay(ctx, book, saved.id)
    return saved
  },
)

/**
 * Q29: Assumption Day is a holiday in most Bavarian municipalities but not
 * in the whole state, so the OS calendar leaves it out of DE-BY. A location
 * that takes the Bavarian calendar gets it as a yearly closed company day,
 * named as the OS names it in Augsburg; HR deletes it where the
 * municipality does not keep it.
 */
async function addAssumptionDay(ctx: Ctx, book: ReturnType<typeof holidayBook>, location: string): Promise<void> {
  const have = await ctx.db.collection('companyDays').list({ where: { location, yearly: true }, limit: 200 })
  if (have.some((d) => !d.rule && d.date.slice(5) === '08-15')) return
  const named = (await book.list('DE-Augsburg', new Date().getUTCFullYear()).catch(() => [])).find((h) => h.key === 'Assumption Day')
  await ctx.db.collection('companyDays').insert({ date: '2000-08-15', name: named?.name ?? 'Assumption Day', workShare: 0, location, yearly: true })
}

export const deleteLocation = defineAction(
  app,
  {
    title: 'Delete location',
    description: 'Deletes a location that no employment, planned change or company day names any more.',
    effect: 'write',
    input: { location: f.ref('locations', { required: true, label: 'Location' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const l = await ctx.db.collection('locations').get(input.location)
    if (!l) throw notFound('Location')
    await stillUsed(ctx, `The location ${l.name}`, [
      ctx.db.collection('employments').count({ location: l.id }),
      ctx.db.collection('orgAssignments').count({ location: l.id }),
      ctx.db.collection('companyDays').count({ location: l.id }),
    ])
    await ctx.db.collection('locations').delete(l.id)
    await refreshZones(ctx)
    return { removed: l.id }
  },
)

function parsedUrl(text: string): URL | null {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

/** A link people open from the welcome: https only, so it never runs script or leaves the browser. */
function checkUrl(value: string | null): string | null {
  const text = trimmed(value)
  if (!text) return null
  const url = parsedUrl(text)
  if (!url || url.protocol !== 'https:') throw invalid('The link must start with https://', ['postingsUrl: e.g. https://intranet.example.com/postings'])
  return url.toString()
}

export const saveLegalEntity = defineAction(
  app,
  {
    title: 'Save legal entity',
    description:
      'Creates a legal entity of the group, or changes one (`legalEntity`): name, country, the full-time week (default 40 hours), the next personnel number for automatic numbering, legal form, register, registered office, the further terms of the statement of essential terms (`statementTerms`), currency, `dissolvedOn` (nobody hired from then), which managers read pay (`payForManagers`: none, line, chain), how its people change their contact, personal details and working time (`selfContact`, `selfDetails`, `selfWorkingTime`: direct, approval, hr), whether org changes need approval (`approveOrgChanges`), a German § 2a SchwarzArbG sector (`undeclaredWorkSector`), a works council (`worksCouncil`; once works councils are entered it follows them), the collective agreement (`collectiveBinding`, `collectiveAgreement`), Polish monitoring or sobriety checks (`monitoring`, `monitoringTerms`) and German statutory postings (`postings`, `postingsUrl`). Left out keeps a value; null clears it.',
    effect: 'write',
    input: {
      legalEntity: f.ref('legalEntities', { label: 'Legal entity', description: 'Leave out to create one.' }),
      name: f.string({ maxLength: 200, label: 'Name', description: 'e.g. Acme GmbH.' }),
      country: f.string({ maxLength: 2, label: 'Country', description: 'ISO code, e.g. DE.' }),
      fullTimeHours: f.number({ min: 1, max: 80, label: 'Full time', description: 'Hours a week of a full-time job; default 40.' }),
      nextPersonnelNumber: f.number({ min: 1, max: 999999999, label: 'Next personnel number', description: 'Set it to number hires automatically from here; null to number by hand.' }),
      retentionYears: f.number({ min: 1, max: 50, integer: true, label: 'Keep after exit (years)', description: 'Years after the end of the exit year before a former person may be reduced to the small record; default 3.' }),
      legalForm: f.string({ maxLength: 40, label: 'Legal form', description: 'e.g. GmbH.' }),
      registerNumber: f.string({ maxLength: 60, label: 'Commercial register', description: 'e.g. Amtsgericht München HRB 123456.' }),
      street: f.string({ maxLength: 200, label: 'Street', description: 'Of the registered office.' }),
      postalCode: f.string({ maxLength: 20, label: 'Postal code' }),
      city: f.string({ maxLength: 100, label: 'City' }),
      currency: f.string({ maxLength: 3, label: 'Currency', description: 'ISO 4217, e.g. EUR.' }),
      dissolvedOn: f.date({ label: 'Dissolved on', description: 'From this day nobody is hired into it; null if it is not.' }),
      payForManagers: f.enum(PAY_FOR_MANAGERS, { label: 'Managers see pay', description: 'none, line (the line manager) or chain (everyone above in the reporting line); read only, while the employment runs.' }),
      selfContact: f.enum(SELF_MODES, { label: 'People change their contact', description: 'direct (default), approval (through the Approvals app) or hr (only HR): how its people change how they are called and their work phone.' }),
      selfDetails: f.enum(SELF_MODES, { label: 'People change their personal details', description: 'direct (default), approval or hr.' }),
      selfWorkingTime: f.enum(SELF_MODES, { label: 'People change their working time', description: 'approval (default), direct or hr.' }),
      approveOrgChanges: f.boolean({ label: 'Org changes need approval', description: 'true: HR’s changes of team, manager, location, job title or cost centre wait for the Approvals app; default false.' }),
      undeclaredWorkSector: f.boolean({ label: 'Sector of § 2a SchwarzArbG', description: 'Germany: the statement of terms goes out on paper and people carry their ID at work.' }),
      worksCouncil: f.boolean({ label: 'Has a works council', description: 'Only while no works council is entered; then it follows their terms.' }),
      collectiveBinding: f.enum(['none', 'bound', 'applying'] as const, { label: 'Collective agreement', description: 'none, bound (by a collective agreement) or applying (one without being bound).' }),
      collectiveAgreement: f.string({ maxLength: 200, label: 'Collective agreement (name)', description: 'e.g. TV-L.' }),
      monitoring: f.boolean({ label: 'Monitoring or sobriety checks', description: 'Poland: video, e-mail or other monitoring or sobriety checks (art. 22² ff. KP); null: HR decides.' }),
      monitoringTerms: f.text({ maxLength: 10000, label: 'Information on monitoring', description: 'What new hires are told about it.' }),
      postings: f.enums(POSTINGS, { label: 'Statutory postings', description: 'Germany: agg, arbzg, muschg and/or jarbschg; null: HR decides.' }),
      postingsUrl: f.string({ maxLength: 500, label: 'Where the postings are', description: 'An https link, e.g. on the intranet.' }),
      statementTerms: f.text({ maxLength: 10000, label: 'Further terms of the written statement', description: 'The text the statement of terms (essentialTerms) adds for everyone employed here, e.g. pay date, breaks, overtime, training, notice procedure; in Poland also rest, shifts, ZUS, the settlement period, night time, attendance and absences.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.name !== undefined && !trimmed(input.name)) throw invalid('A legal entity needs a name', ['name: required'])
    const country = input.country === undefined ? undefined : checkCountry(input.country)
    const texts = Object.fromEntries((['legalForm', 'registerNumber', 'street', 'postalCode', 'city', 'statementTerms', 'monitoringTerms', 'collectiveAgreement'] as const).filter((k) => input[k] !== undefined).map((k) => [k, trimmed(input[k])]))
    const numbers = {
      ...patchOf(input, ['fullTimeHours', 'nextPersonnelNumber', 'retentionYears', 'dissolvedOn', 'payForManagers', 'selfContact', 'selfDetails', 'selfWorkingTime', 'approveOrgChanges', 'undeclaredWorkSector', 'worksCouncil', 'monitoring', 'collectiveBinding']),
      ...texts,
      ...(input.postings !== undefined ? { postings: input.postings === null ? null : POSTINGS.filter((p) => input.postings!.includes(p)) } : {}),
      ...(input.postingsUrl !== undefined ? { postingsUrl: checkUrl(input.postingsUrl) } : {}),
      ...(input.currency !== undefined ? { currency: checkCurrency(input.currency) } : {}),
    }
    if (numbers.nextPersonnelNumber != null && !Number.isInteger(numbers.nextPersonnelNumber)) throw invalid('A personnel number is a whole number', ['nextPersonnelNumber: e.g. 1001'])
    if (input.legalEntity) {
      const l = await ctx.db.collection('legalEntities').get(input.legalEntity)
      if (!l) throw notFound('Legal entity')
      // Once works councils are entered the flag follows their terms (legal-entity@1, read by Offboarding).
      if (input.worksCouncil != null && input.worksCouncil !== Boolean(l.worksCouncil) && (await ctx.db.collection('worksCouncils').count({ legalEntity: l.id }))) throw conflict('This legal entity’s works council follows the works councils entered; change those instead')
      const saved = await ctx.db.collection('legalEntities').update(l.id, { ...(input.name !== undefined ? { name: trimmed(input.name)! } : {}), ...(country !== undefined ? { country } : {}), ...numbers })
      // Who among the managers reads pay follows at once.
      if ((saved.payForManagers ?? 'none') !== (l.payForManagers ?? 'none')) await refreshTeamHr(ctx)
      return saved
    }
    const name = trimmed(input.name)
    if (!name) throw invalid('A legal entity needs a name', ['name: required'])
    const made = await insertGranted(ctx, 'legalEntities', { name, country: country ?? null, ...numbers })
    return (await refreshZones(ctx)).find((e) => e.id === made.id) ?? made
  },
)

export const deleteLegalEntity = defineAction(
  app,
  {
    title: 'Delete legal entity',
    description: 'Deletes a legal entity no employment belongs to and no location names.',
    effect: 'write',
    input: { legalEntity: f.ref('legalEntities', { required: true, label: 'Legal entity' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const l = await ctx.db.collection('legalEntities').get(input.legalEntity)
    if (!l) throw notFound('Legal entity')
    await stillUsed(ctx, `The legal entity ${l.name}`, [ctx.db.collection('employments').count({ legalEntity: l.id }), ctx.db.collection('locations').count({ legalEntity: l.id })])
    await ctx.db.collection('legalEntities').delete(l.id)
    await refreshZones(ctx)
    return { removed: l.id }
  },
)

export const saveHrTeam = defineAction(
  app,
  {
    title: 'Save HR team',
    description:
      'Creates an HR team, or changes one when `team` is given: its name, its people, what it covers (`everywhere`, or `legalEntities`, `locations` and/or `teams` with the teams inside them, or with `own` each member’s own legal entity, location or team; `relationships` narrows it, e.g. to apprentices) and its rights beyond people, employments, organisation and working time: `exits`, `personalDetails`, `pay` (base pay, pay components and one-time payments), `deletion` (needs personalDetails), `notes`, `export` and `imports` (import people and dated entries from files). Its people read and change only the people it covers. Fields left out keep their value. HR of the workspace only. Returns the team.',
    effect: 'write',
    input: {
      team: f.ref('hrTeams', { label: 'HR team', description: 'Leave out to create one.' }),
      name: f.string({ maxLength: 100, label: 'Name', description: 'e.g. HR Munich.' }),
      people: f.people({ label: 'People' }),
      everywhere: f.boolean({ label: 'Whole company' }),
      legalEntities: f.refs('legalEntities', { label: 'Legal entities' }),
      locations: f.refs('locations', { label: 'Locations' }),
      teams: f.refs('teams', { label: 'Teams', description: 'Covers these teams and the teams inside them.' }),
      own: f.json<string[]>({ label: 'Each member’s own', description: 'legalEntity, location and/or team: each member also covers the people of their own one.' }),
      relationships: f.json<string[]>({ label: 'Only for', description: `Of the people covered, only these relationships: ${RELATIONSHIPS.join(', ')}; empty: all.` }),
      exits: f.boolean({ label: 'Exits' }),
      personalDetails: f.boolean({ label: 'Personal details' }),
      deletion: f.boolean({ label: 'Deletion' }),
      notes: f.boolean({ label: 'Notes' }),
      export: f.boolean({ label: 'Export' }),
      pay: f.boolean({ label: 'Pay' }),
      imports: f.boolean({ label: 'Import', description: 'Import people, employments and dated entries from files for the people the team covers.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const before = input.team ? await ctx.db.collection('hrTeams').get(input.team) : null
    if (input.team && !before) throw notFound('HR team')
    const patch = {
      ...(input.name !== undefined ? { name: trimmed(input.name) ?? '' } : {}),
      ...(input.people !== undefined ? { people: [...new Set(input.people ?? [])] } : {}),
      ...(input.legalEntities !== undefined ? { legalEntities: [...new Set(input.legalEntities ?? [])] } : {}),
      ...(input.locations !== undefined ? { locations: [...new Set(input.locations ?? [])] } : {}),
      ...(input.teams !== undefined ? { teams: [...new Set(input.teams ?? [])], teamsCovered: [...coveredTeams(await listAll(ctx, 'teams'), input.teams ?? [])].slice(0, 500) } : {}),
      ...(input.relationships !== undefined ? { relationships: [...new Set(input.relationships ?? [])] } : {}),
      ...(input.own !== undefined ? { own: [...new Set(input.own ?? [])] } : {}),
      ...patchOf(input, ['everywhere', 'exits', 'personalDetails', 'deletion', 'notes', 'export', 'pay', 'imports']),
    }
    const next = { ...(before ?? {}), ...patch } as Partial<Rec<'hrTeams'>>
    if (!next.name) throw invalid('An HR team needs a name', ['name: required'])
    if (!next.everywhere && !(next.legalEntities ?? []).length && !(next.locations ?? []).length && !(next.teams ?? []).length && !(next.own ?? []).length) {
      throw invalid('Say what the team covers', ['everywhere, legalEntities, locations, teams or own: at least one'])
    }
    if ((next.own ?? []).some((k) => !OWN.includes(k))) throw invalid('Unknown own place', [`own: of ${OWN.join(', ')}`])
    const unknown = (next.relationships ?? []).filter((r) => !(RELATIONSHIPS as readonly string[]).includes(r))
    if (unknown.length) throw invalid('Unknown relationship', [`relationships: of ${RELATIONSHIPS.join(', ')}`])
    // Deleting a person deletes their personal details too, so whoever may delete must be able to reach them.
    if (next.deletion && !next.personalDetails) throw invalid('Deletion needs the personal-details right', ['personalDetails: true when deletion is true'])
    forgetHrTeams(ctx)
    if (before) return ctx.db.collection('hrTeams').update(before.id, patch as Partial<Rec<'hrTeams'>>)
    return ctx.db.collection('hrTeams').insert({ everywhere: false, exits: false, personalDetails: false, pay: false, deletion: false, notes: false, export: false, people: [], legalEntities: [], locations: [], teams: [], teamsCovered: [], relationships: [], own: [], ...patch, name: next.name } as Rec<'hrTeams'>)
  },
)

export const deleteHrTeam = defineAction(
  app,
  {
    title: 'Delete HR team',
    description: 'Deletes an HR team; its people lose the access it gave them. HR of the workspace only.',
    effect: 'write',
    input: { team: f.ref('hrTeams', { required: true, label: 'HR team' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const t = await ctx.db.collection('hrTeams').get(input.team)
    if (!t) throw notFound('HR team')
    forgetHrTeams(ctx)
    await ctx.db.collection('hrTeams').delete(t.id)
    return { removed: t.id }
  },
)

export const readerApps = defineAction(
  app,
  {
    description:
      'The apps HR lets read people, employments, teams, legal entities and locations as themselves (`granted`), those HR lets read pay (`payGranted`), those HR lets ask facts from health data (`healthGranted`), and every app of the workspace with the contracts it asks for, so HR sees which want people or pay. HR of the workspace only.',
    effect: 'read',
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [granted, pay, health, apps] = await Promise.all([grantedApps(ctx), payGrant(ctx), healthGrant(ctx), ctx.apps.list()])
    return { granted, payGranted: pay.apps, healthGranted: health, apps: apps.map((a) => ({ id: a.id, name: a.name, asks: a.asks })) }
  },
)

/** Checks a list of apps HR names: at most 20, each an app of this workspace. */
async function workspaceApps(ctx: Ctx, given: readonly string[] | null | undefined): Promise<string[]> {
  const apps = [...new Set(given ?? [])]
  if (apps.length > 20) throw invalid('At most 20 apps', ['apps: up to 20'])
  const known = new Set((await ctx.apps.list()).map((a) => a.id))
  const unknown = apps.filter((id) => !known.has(id))
  if (unknown.length) throw invalid('Not an app of this workspace', [`apps: ${unknown.join(', ')}`])
  return apps
}

export const saveReaderApps = defineAction(
  app,
  {
    title: 'Let apps read people',
    description: 'Sets which other apps of the workspace read people, employments, teams, legal entities and locations as themselves, e.g. Approvals finding a person’s manager or Leave the country of a legal entity (up to 20). They read only what the contracts share: never sensitive fields or the contract terms. HR of the workspace only; every change is in the history.',
    effect: 'write',
    input: { apps: f.apps({ label: 'Apps' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const apps = await workspaceApps(ctx, input.apps)
    const [grant] = await ctx.db.collection('readerGrants').list({ limit: 1 })
    const saved = grant ? await ctx.db.collection('readerGrants').update(grant.id, { apps }) : await ctx.db.collection('readerGrants').insert({ apps })
    await refreshReaderApps(ctx)
    return { apps: [...(saved.apps ?? [])] }
  },
)

export const savePayApps = defineAction(
  app,
  {
    title: 'Let apps read pay',
    description:
      'Sets which other apps of the workspace read base pay and pay components as themselves (up to 20), e.g. HR Payroll data checking pay at night, outside a person’s session. None by default. They read only what compensation@1 and pay-component@1 share, never notes. HR of the workspace only; every change is in the history, and an app taken away reads no pay from then on.',
    effect: 'write',
    input: { apps: f.apps({ label: 'Apps' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const apps = await workspaceApps(ctx, input.apps)
    const [grant] = await ctx.db.collection('readerGrants').list({ limit: 1 })
    const saved = grant ? await ctx.db.collection('readerGrants').update(grant.id, { payApps: apps }) : await ctx.db.collection('readerGrants').insert({ apps: [], payApps: apps })
    await refreshTeamHr(ctx)
    return { apps: [...(saved.payApps ?? [])] }
  },
)

export const saveHealthApps = defineAction(
  app,
  {
    title: 'Let apps ask facts from health data',
    description:
      'Sets which other apps of the workspace ask yes-or-no facts drawn from health data as themselves (up to 20), e.g. HR Leave asking whether a person is owed extra leave for a disability (employment@1 extraLeave). None by default; they never read the data itself, and only for people HR also lets them read. HR of the workspace only; every change is in the history.',
    effect: 'write',
    input: { apps: f.apps({ label: 'Apps' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const apps = await workspaceApps(ctx, input.apps)
    const [grant] = await ctx.db.collection('readerGrants').list({ limit: 1 })
    const saved = grant ? await ctx.db.collection('readerGrants').update(grant.id, { healthApps: apps }) : await ctx.db.collection('readerGrants').insert({ apps: [], healthApps: apps })
    return { apps: [...(saved.healthApps ?? [])] }
  },
)

export const orgData = defineAction(
  app,
  {
    description:
      'The organisation as other systems need it: legal entities (with country, currency, full-time week and whether dissolved), locations (address, legal entity, holiday calendar, time zone, currency), teams (kind, parent, lead, deputy lead, code, cost centre), cost centres, job titles with their family, track, level and grade, job families and levels. Every member reads it.',
    effect: 'read',
    api: true,
  },
  async (_input, ctx) => {
    const [legalEntities, locations, teams, costCenters, jobTitles, jobFamilies, jobLevels] = await Promise.all([
      listAll(ctx, 'legalEntities'),
      listAll(ctx, 'locations'),
      listAll(ctx, 'teams'),
      listAll(ctx, 'costCenters'),
      listAll(ctx, 'jobTitles'),
      listAll(ctx, 'jobFamilies'),
      listAll(ctx, 'jobLevels'),
    ])
    const pick = <T extends Record<string, unknown>, K extends keyof T>(r: T, keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, r[k] ?? null])) as Pick<T, K>
    return {
      legalEntities: legalEntities.map((l) => pick(l, ['id', 'name', 'country', 'currency', 'fullTimeHours', 'dissolvedOn', 'legalForm', 'registerNumber', 'street', 'postalCode', 'city'] as const)),
      locations: locations.map((l) => pick(l, ['id', 'name', 'street', 'postalCode', 'city', 'country', 'legalEntity', 'holidayCalendar', 'timeZone', 'currency', 'fullTimeHours', 'latitude', 'longitude'] as const)),
      teams: teams.map((t) => pick(t, ['id', 'name', 'kind', 'parent', 'lead', 'coLead', 'deputyLead', 'code', 'costCenter'] as const)),
      costCenters: costCenters.map((c) => pick(c, ['id', 'code', 'name', 'legalEntity'] as const)),
      jobTitles: jobTitles.map((j) => pick(j, ['id', 'name', 'family', 'level'] as const)),
      jobFamilies: jobFamilies.map((j) => pick(j, ['id', 'name', 'description'] as const)),
      jobLevels: jobLevels.map((l) => pick(l, ['id', 'track', 'name', 'rank', 'grade'] as const)),
    }
  },
)

export const saveCostCenter = defineAction(
  app,
  {
    title: 'Save cost centre',
    description: 'Adds a cost centre to the list, or changes one when `costCenter` is given: its code, name and the legal entity it belongs to (none: every legal entity). Once the list has entries, every cost centre given to an employment, a change or a team must be one of them. Returns the cost centre.',
    effect: 'write',
    input: {
      costCenter: f.ref('costCenters', { label: 'Cost centre', description: 'Leave out to add one.' }),
      code: f.string({ maxLength: 40, label: 'Code' }),
      name: f.string({ maxLength: 200, label: 'Name' }),
      legalEntity: f.ref('legalEntities', { label: 'Legal entity' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.code !== undefined && !trimmed(input.code)) throw invalid('A cost centre needs a code', ['code: required'])
    if (input.legalEntity && !(await ctx.db.collection('legalEntities').get(input.legalEntity))) throw notFound('Legal entity')
    const code = input.code === undefined ? undefined : trimmed(input.code)!
    if (code) {
      const [same] = await ctx.db.collection('costCenters').list({ where: { code }, limit: 1 })
      if (same && same.id !== input.costCenter) throw conflict(`The cost centre ${code} exists already`)
    }
    const values = { ...(code !== undefined ? { code } : {}), ...(input.name !== undefined ? { name: trimmed(input.name) } : {}), ...(input.legalEntity !== undefined ? { legalEntity: input.legalEntity } : {}) }
    if (input.costCenter) {
      const c = await ctx.db.collection('costCenters').get(input.costCenter)
      if (!c) throw notFound('Cost centre')
      forgetCostCenters(ctx)
      return ctx.db.collection('costCenters').update(c.id, values)
    }
    if (!code) throw invalid('A cost centre needs a code', ['code: required'])
    forgetCostCenters(ctx)
    return ctx.db.collection('costCenters').insert({ ...values, code })
  },
)

export const deleteCostCenter = defineAction(
  app,
  {
    title: 'Delete cost centre',
    description: 'Removes a cost centre from the list. Employments, changes and teams that name it keep the code as it is.',
    effect: 'write',
    input: { costCenter: f.ref('costCenters', { required: true, label: 'Cost centre' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const c = await ctx.db.collection('costCenters').get(input.costCenter)
    if (!c) throw notFound('Cost centre')
    forgetCostCenters(ctx)
    await ctx.db.collection('costCenters').delete(c.id)
    return { removed: c.id }
  },
)

function checkCheckups(value: unknown): string[] | null {
  if (value === null) return null
  if (!Array.isArray(value) || value.some((c) => typeof c !== 'string')) throw invalid('Check-ups are a list of short texts', ['checkups: e.g. ["Screen work"]'])
  const list = cleanCheckups(value as string[])
  if (list.length > MAX_CHECKUPS) throw invalid(`A job has at most ${MAX_CHECKUPS} check-ups`, [`checkups: at most ${MAX_CHECKUPS}`])
  if (list.some((c) => c.length > MAX_CHECKUP_LENGTH)) throw invalid(`A check-up is at most ${MAX_CHECKUP_LENGTH} characters`, [`checkups: at most ${MAX_CHECKUP_LENGTH} characters each`])
  return list
}

export const saveJobTitle = defineAction(
  app,
  {
    title: 'Save job title',
    description: `Adds a job title to the list HR picks from when hiring or planning a change, or changes one when \`jobTitle\` is given: its name, its job family and level in the job catalog (\`family\`, \`level\`; null clears one), whether it is food work (\`foodWork\`) and the occasions of its occupational check-ups (\`checkups\`, at most ${MAX_CHECKUPS}; an empty list: none). Left out keeps a value; null leaves it to HR at each hire. People keep the title they have; org entries and employments with exactly this title and no job yet name it from now on. Returns the job title.`,
    effect: 'write',
    input: {
      jobTitle: f.ref('jobTitles', { label: 'Job title', description: 'Leave out to add one.' }),
      name: f.string({ required: true, maxLength: 200, label: 'Name' }),
      foodWork: f.boolean({ label: 'Works with food', description: 'Germany § 42 IfSG, Poland the sanitary-epidemiological certificate; null: HR decides.' }),
      checkups: f.json<string[]>({ label: 'Occupational check-ups', description: 'Short texts, e.g. screen work; [] for none, null: HR decides.' }),
      family: f.ref('jobFamilies', { label: 'Job family' }),
      level: f.ref('jobLevels', { label: 'Level', description: 'A level of a career track, which carries the grade.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = trimmed(input.name)
    if (!name) throw invalid('A job title needs a name', ['name: required'])
    const family = input.family === undefined ? undefined : input.family ? await ctx.db.collection('jobFamilies').get(input.family) : null
    if (input.family && !family) throw notFound('Job family')
    const level = input.level === undefined ? undefined : input.level ? await ctx.db.collection('jobLevels').get(input.level) : null
    if (input.level && !level) throw notFound('Level')
    const facts = {
      ...(input.foodWork !== undefined ? { foodWork: input.foodWork } : {}),
      ...(input.checkups !== undefined ? { checkups: checkCheckups(input.checkups) } : {}),
      ...(family !== undefined ? { family: family?.id ?? null } : {}),
      ...(level !== undefined ? { level: level?.id ?? null } : {}),
    }
    const [same] = await ctx.db.collection('jobTitles').list({ where: { name }, limit: 1 })
    if (same && same.id !== input.jobTitle) throw conflict(`The job title ${name} exists already`)
    let saved: Rec<'jobTitles'>
    if (input.jobTitle) {
      const j = await ctx.db.collection('jobTitles').get(input.jobTitle)
      if (!j) throw notFound('Job title')
      saved = await ctx.db.collection('jobTitles').update(j.id, { name, ...facts })
    } else saved = await ctx.db.collection('jobTitles').insert({ name, ...facts })
    await linkJob(ctx, saved)
    return saved
  },
)

/**
 * Entries that carry a job title as text, typed before it was in the list, name its job of the catalog (C2): the
 * org entries and the employments with exactly that title and no job yet. Nothing about the person changes, so no
 * statement of changed terms follows.
 */
async function linkJob(ctx: Ctx, job: Rec<'jobTitles'>): Promise<void> {
  for (const name of ['orgAssignments', 'employments'] as const) {
    for (const r of await listAll(ctx, name, { jobTitle: job.name })) if (!r.job) await ctx.db.collection(name).update(r.id, { job: job.id })
  }
}

export const deleteJobTitle = defineAction(
  app,
  {
    title: 'Delete job title',
    description: 'Removes a job title from the list; people keep the title they have.',
    effect: 'write',
    input: { jobTitle: f.ref('jobTitles', { required: true, label: 'Job title' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const j = await ctx.db.collection('jobTitles').get(input.jobTitle)
    if (!j) throw notFound('Job title')
    await ctx.db.collection('jobTitles').delete(j.id)
    return { removed: j.id }
  },
)

export const saveJobFamily = defineAction(
  app,
  {
    title: 'Save job family',
    description: 'Adds a job family to the job catalog (e.g. Engineering, Sales), or changes one when `family` is given: its name and description. Returns the family.',
    effect: 'write',
    input: {
      family: f.ref('jobFamilies', { label: 'Job family', description: 'Leave out to add one.' }),
      name: f.string({ required: true, maxLength: 100, label: 'Name' }),
      description: f.text({ maxLength: 1000, label: 'Description' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const name = trimmed(input.name)
    if (!name) throw invalid('A job family needs a name', ['name: required'])
    const [same] = await ctx.db.collection('jobFamilies').list({ where: { name }, limit: 1 })
    if (same && same.id !== input.family) throw conflict(`The job family ${name} exists already`)
    const values = { name, ...(input.description !== undefined ? { description: trimmed(input.description) } : {}) }
    if (!input.family) return ctx.db.collection('jobFamilies').insert(values)
    const have = await ctx.db.collection('jobFamilies').get(input.family)
    if (!have) throw notFound('Job family')
    return ctx.db.collection('jobFamilies').update(have.id, values)
  },
)

export const deleteJobFamily = defineAction(
  app,
  {
    title: 'Delete job family',
    description: 'Removes a job family that no job title names any more.',
    effect: 'write',
    input: { family: f.ref('jobFamilies', { required: true, label: 'Job family' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const have = await ctx.db.collection('jobFamilies').get(input.family)
    if (!have) throw notFound('Job family')
    if ((await ctx.db.collection('jobTitles').count({ family: have.id })) > 0) throw conflict('Job titles still belong to this family: move them to another family first')
    await ctx.db.collection('jobFamilies').delete(have.id)
    return { removed: have.id }
  },
)

export const saveJobLevel = defineAction(
  app,
  {
    title: 'Save job level',
    description: 'Adds a level to a career track of the job catalog (e.g. Specialist: Junior, Professional, Senior), or changes one when `level` is given: the track, its name, its order in the track (1 is the first) and its grade. A track is the name its levels share. Returns the level.',
    effect: 'write',
    input: {
      level: f.ref('jobLevels', { label: 'Level', description: 'Leave out to add one.' }),
      track: f.string({ required: true, maxLength: 100, label: 'Career track' }),
      name: f.string({ required: true, maxLength: 100, label: 'Level' }),
      rank: f.number({ required: true, min: 1, max: 99, integer: true, label: 'Order' }),
      grade: f.string({ maxLength: 40, label: 'Grade' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const track = trimmed(input.track)
    const name = trimmed(input.name)
    const issues = [!track && 'track: required', !name && 'name: required'].filter((x): x is string => Boolean(x))
    if (issues.length) throw invalid('A level needs a track and a name', issues)
    const [same] = await ctx.db.collection('jobLevels').list({ where: { track: track!, name: name! }, limit: 1 })
    if (same && same.id !== input.level) throw conflict(`The level ${name} exists already in ${track}`)
    const values = { track: track!, name: name!, rank: input.rank, ...(input.grade !== undefined ? { grade: trimmed(input.grade) } : {}) }
    if (!input.level) return ctx.db.collection('jobLevels').insert(values)
    const have = await ctx.db.collection('jobLevels').get(input.level)
    if (!have) throw notFound('Level')
    return ctx.db.collection('jobLevels').update(have.id, values)
  },
)

export const deleteJobLevel = defineAction(
  app,
  {
    title: 'Delete job level',
    description: 'Removes a level that no job title names any more.',
    effect: 'write',
    input: { level: f.ref('jobLevels', { required: true, label: 'Level' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const have = await ctx.db.collection('jobLevels').get(input.level)
    if (!have) throw notFound('Level')
    if ((await ctx.db.collection('jobTitles').count({ level: have.id })) > 0) throw conflict('Job titles are still at this level: give them another level first')
    await ctx.db.collection('jobLevels').delete(have.id)
    return { removed: have.id }
  },
)

const VIEW_STATE_LIMIT = 8000

export const saveView = defineAction(
  app,
  {
    title: 'Save a view',
    description:
      'Saves how someone looks at the people list (filters, sort, list or table, columns) or, with `list: documents`, at the documents across people (which documents, category, title, timeframe) under a name, or changes the `view` given. A view is its maker’s; HR may share one with everyone (`shared`) and make one the default of its list (`isDefault`) for everyone who has not chosen another. Returns the view.',
    effect: 'write',
    input: {
      view: f.ref('peopleViews', { label: 'View', description: 'Leave out to save a new one.' }),
      list: f.enum(VIEW_LISTS, { label: 'List', description: 'people (default) or documents; a saved view stays with its list.' }),
      name: f.string({ maxLength: 100, label: 'Name' }),
      state: f.json<Record<string, unknown>>({ label: 'View', description: 'Filters, sort, layout and columns as the list keeps them.' }),
      shared: f.boolean({ label: 'For everyone' }),
      isDefault: f.boolean({ label: 'Default' }),
    },
  },
  async (input, ctx) => {
    const current = input.view ? await ctx.db.collection('peopleViews').get(input.view) : null
    if (input.view && !current) throw notFound('View')
    const hr = await isHr(ctx)
    if (current && current.owner !== ctx.user.id && !hr) throw forbidden('Only who made a view, and HR, change it')
    if ((input.shared || input.isDefault) && !hr) throw forbidden('Only HR shares a view with everyone or makes it the default')
    if (input.state !== undefined && JSON.stringify(input.state ?? {}).length > VIEW_STATE_LIMIT) throw invalid('This view holds too much', ['state: fewer filters or columns'])
    const name = input.name === undefined ? current?.name : trimmed(input.name)
    if (!name) throw invalid('A view needs a name', ['name: required'])
    if (current && input.list && input.list !== listOf(current)) throw invalid('A view stays with its list', ['list: save a new view for the other list'])
    const list = current ? listOf(current) : (input.list ?? 'people')
    const isDefault = input.isDefault ?? current?.isDefault ?? false
    // The default is for everyone, so it is shared; one view at most is the default of each list.
    if (isDefault) {
      for (const other of await listAll(ctx, 'peopleViews', { isDefault: true })) if (other.id !== current?.id && listOf(other) === list) await ctx.db.collection('peopleViews').update(other.id, { isDefault: false })
    }
    const values = { name, state: input.state ?? current?.state ?? {}, shared: isDefault || (input.shared ?? current?.shared ?? false), isDefault }
    if (current) return ctx.db.collection('peopleViews').update(current.id, values)
    return ctx.db.collection('peopleViews').insert({ ...values, list, owner: ctx.user.id })
  },
)

export const deleteView = defineAction(
  app,
  {
    title: 'Delete a view',
    description: 'Deletes a saved view of the people list or the documents: one’s own, or for HR a shared one.',
    effect: 'write',
    input: { view: f.ref('peopleViews', { required: true, label: 'View' }) },
  },
  async (input, ctx) => {
    const v = await ctx.db.collection('peopleViews').get(input.view)
    if (!v) throw notFound('View')
    if (v.owner !== ctx.user.id && !(await isHr(ctx))) throw forbidden('Only who made a view, and HR, delete it')
    await ctx.db.collection('peopleViews').delete(v.id)
    return { removed: v.id }
  },
)
