import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { ASKED_CONTRACTS } from './shared/hr'
import { PRORATION, VARIABLE_ITEMS } from './shared/settings'

/** HR running payroll: the admin role, and the app itself in triggers. */
const SETUP = ['role:payrollAdmin', 'app'] as const

/**
 * What a legal entity decided for payroll preparation, from `validFrom` until
 * the next record of the same legal entity (CP3). A value the law sets comes
 * from the country pack and is never stored here.
 */
const settings = defineCollection({
  label: 'Settings',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['role:payrollAdmin', 'role:payroll', 'app'], write: [...SETUP] },
  unique: [['legalEntity', 'validFrom']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 200, label: 'Legal entity', description: 'The legal-entity@1 ref as HR Core gave it.' }),
    name: f.string({ maxLength: 200, search: true, label: 'Name', description: 'The legal entity’s name when the setting was saved.' }),
    validFrom: f.date({ required: true, label: 'Valid from' }),
    notOnPayroll: f.json({ label: 'Not on payroll', description: 'Relationships of HR Core that this legal entity does not pay through payroll, e.g. ["contractor"]. Everyone else with an employment of the legal entity is.' }),
    variableItems: f.enum(VARIABLE_ITEMS, { label: 'Variable items from', description: 'previous-month (default): overtime, premiums and hours of the month before go with this month’s payroll; same-month for companies that pay later (P8).' }),
    payDay: f.number({ min: 1, max: 31, integer: true, label: 'Payday', description: 'Day of the month pay is due; in Poland by the 10th of the next month at the latest (art. 85 § 2 KP).' }),
    reminderDay: f.number({ min: 1, max: 28, integer: true, label: 'Close reminder on day', description: 'Day of the month on which people with the payroll role are reminded to close the month before.' }),
    proration: f.enum(PRORATION, { label: 'Pro rata hint by', description: 'How the hint for an entry or exit month divides pay: calendar days, 30 days or working days (P7). The payroll software’s result counts.' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
  },
  guarantees: { revision: true },
})

export default defineApp({
  name: 'Payroll data',
  description:
    'Payroll preparation for every employment HR Core holds: the payroll master data no other app keeps, the month’s figures from HR Core, Leave and Time, a close per legal entity and month, and the files for the tax advisor or the accounting office. Germany and Poland as country rules; payroll itself is computed by the advisor’s software.',
  subtitle: 'Prepare payroll, never retype it',
  icon: 'banknote',
  color: 'purple',
  category: 'hr',
  roles: {
    payrollAdmin: { label: 'Payroll admin', description: 'HR: sets up payroll per legal entity and does everything the payroll role does.', default: 'admin' },
    payroll: { label: 'Payroll', description: 'Keeps payroll master data, closes months and makes the exports.' },
  },
  collections: { settings },
  contracts: { asks: [...ASKED_CONTRACTS] },
})
