import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { SETTING_BASES } from './rules/core/rooms'

/** HR for leave and people with the app role keep the company settings. */
const HR = ['role:leaveAdmin', 'admin', 'app'] as const

/**
 * A company setting of one legal entity from a day on (country-rule-packs.md, 1.3): the notice date, the
 * certificate day, whether reductions are declared, the leave plan. A setting that touches a legal value is
 * checked against the pack's room when saved and clamped to it on the day it applies, so the law wins from
 * its date. Resting on an agreement, it names the agreement.
 */
const settings = defineCollection({
  label: 'Company settings',
  classification: 'internal',
  writes: 'actions',
  access: { read: ['members', 'app'], write: [...HR] },
  unique: [['legalEntity', 'key', 'validFrom']],
  fields: {
    legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref of HR Core.' }),
    key: f.string({ required: true, maxLength: 120, label: 'Setting', description: 'The setting’s key, e.g. de.leave.noticeDate.' }),
    value: f.json({ label: 'Value' }),
    validFrom: f.date({ required: true, label: 'From' }),
    basis: f.enum(SETTING_BASES, { required: true, label: 'Basis', description: 'The company alone, or a collective agreement, works agreement or work regulations.' }),
    reference: f.string({ maxLength: 300, label: 'Agreement', description: 'Name and date of the agreement the setting rests on.' }),
  },
})

export default defineApp({
  name: 'Leave',
  description:
    'Leave, sickness and other absences of a company’s people, with the law of each legal entity’s country: leave accounts in days or hours, requests through Approvals, the team calendar, notices before days expire and exports for payroll. Germany and Poland first; other countries get the company’s own rules.',
  subtitle: 'Leave and absences with the law of each country',
  icon: 'calendar',
  color: 'green',
  category: 'hr',
  roles: {
    leaveAdmin: { label: 'HR (leave)', description: 'Keeps the company settings, types and policies, books absences for others, sees sickness and certificates.', default: 'admin' },
  },
  collections: { settings },
})
