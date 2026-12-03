import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { ASKED_CONTRACTS } from './shared/hr'
import { LIMITS } from './shared/settings'
import { ENTRY_SOURCES, ENTRY_STATES } from './shared/states'
import { MAX_BREAK_MINUTES } from './shared/time'

/** HR runs Time: settings per legal entity, flags, corrections in closed months, the exports. */
const HR = ['role:timeAdmin', 'app'] as const

/**
 * What a legal entity decided for Time, from `validFrom` until the next
 * record of the same legal entity. Only plain company choices live here; a
 * value the law sets comes from the country pack and is never stored.
 */
const settings = defineCollection({
  label: 'Settings',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['legalEntity', 'validFrom']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref as HR Core gave it.' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name', description: 'The legal entity’s name when the setting was saved.' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    closeDay: f.number({ min: LIMITS.closeDay.min, max: LIMITS.closeDay.max, integer: true, label: 'Month closes on day', description: 'The day of the next month on which a month closes by itself (T3, default 10).' }),
    editDays: f.number({ min: LIMITS.editDays.min, max: LIMITS.editDays.max, integer: true, label: 'Days people change their entries', description: 'How many days back people add and change their own entries without approval (T3, default 14).' }),
    splitHours: f.number({ min: LIMITS.splitHours.min, max: LIMITS.splitHours.max, integer: true, label: 'Break that starts a new workday', description: 'Hours without work after which the next entry starts a new workday (T4, default 4).' }),
    livePresence: f.boolean({ label: 'Managers see who is clocked in', description: 'Only when a works agreement allows it (T18); off by default.' }),
    note: f.text({ maxLength: 1000, label: 'Note', description: 'Why it changed, or the agreement it follows.' }),
  },
})

/**
 * One period of work with start and end (T2), recorded by the clock or on
 * the timesheet. It counts for the workday it starts on, or for the one
 * before when it follows within the workday split (T4). An entry is never
 * deleted while it must be kept (two years at least, T17): a mistaken one
 * is withdrawn, and history keeps every old and new value (T3).
 */
const entries = defineCollection({
  label: 'Time entries',
  classification: 'personal',
  writes: 'actions',
  access: {
    owner: 'person',
    // The manager is the workspace's: they read their reports' days, totals and warnings (T18).
    read: ['owner', 'manager', ...HR],
    write: ['owner', ...HR],
  },
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment', description: 'The employment@1 ref the time counts for; empty while HR Core has none for the person.' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref of the employment.' }),
    start: f.datetime({ required: true, label: 'Start' }),
    end: f.datetime({ required: true, label: 'End' }),
    breakMinutes: f.number({ min: 0, max: MAX_BREAK_MINUTES, integer: true, label: 'Break (minutes)', description: 'Break taken inside the entry.' }),
    workday: f.date({ required: true, label: 'Workday', description: 'The day the entry counts for (T4).' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone', description: 'The time zone the workday was counted in: the location’s, else the device’s.' }),
    source: f.enum(ENTRY_SOURCES, { required: true, label: 'Recorded by' }),
    state: f.enum(ENTRY_STATES, { required: true, label: 'State', description: 'confirmed counts; pending waits for an approval; rejected and withdrawn do not count.' }),
    note: f.text({ maxLength: 500, label: 'Note' }),
    reason: f.text({ maxLength: 500, label: 'Reason for the change', description: 'Asked when an entry is changed after the edit window or by HR.' }),
    changedBy: f.person({ label: 'Last changed by', description: 'Set when someone other than the person changed the entry.' }),
  },
  guarantees: { revision: true, retention: { years: 2 } },
})

/**
 * The clock running for a person: one at most. It becomes an entry when the
 * person clocks out. The person, HR and the app read it; a manager reads it
 * only when the legal entity allows live presence (T18), through `visibleTo`.
 */
const clocks = defineCollection({
  label: 'Running clocks',
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'person', read: ['owner', 'field:visibleTo', ...HR], write: ['owner', ...HR] },
  unique: [['person']],
  fields: {
    person: f.person({ required: true, label: 'Person' }),
    employment: f.string({ maxLength: 200, label: 'Employment' }),
    legalEntity: f.string({ maxLength: 200, label: 'Legal entity' }),
    start: f.datetime({ required: true, label: 'Clocked in at' }),
    timeZone: f.string({ maxLength: 60, label: 'Time zone' }),
    note: f.text({ maxLength: 500, label: 'Note' }),
    visibleTo: f.people({ label: 'Managers who see it', description: 'Filled only while the legal entity allows live presence.' }),
  },
})

export default defineApp({
  name: 'Time',
  description: 'Working time for every employment: clock in and out or a timesheet with start and end, breaks and limits per country, approvals of exceptions, the overtime account against HR Core’s target hours and the month export for payroll.',
  subtitle: 'Working time, recorded lawfully',
  icon: 'clock',
  color: 'teal',
  category: 'hr',
  roles: {
    timeAdmin: { label: 'Time admin', description: 'HR: sets up Time per legal entity, reads everyone’s time, corrects closed months and runs the exports.', default: 'admin' },
  },
  collections: { settings, entries, clocks },
  contracts: { asks: [...ASKED_CONTRACTS] },
})
