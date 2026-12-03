import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { ASKED_CONTRACTS } from './shared/hr'
import { LIMITS } from './shared/settings'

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
  guarantees: { revision: true },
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
  collections: { settings },
  contracts: { asks: [...ASKED_CONTRACTS] },
})
