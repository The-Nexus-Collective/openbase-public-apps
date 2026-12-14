import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { REPORT_KINDS, type ReportSettings } from './shared/reports'
import { SURFACE_TITLES } from './shared/surfaces'
import { withFieldTitles } from './shared/field-titles'
import { fieldNames } from './shared/field-names'

/**
 * The contracts HR Analytics reads at HR Core (ADR 0007). It keeps no copy:
 * every figure is worked out from what the person asking may read there, so
 * HR sees the whole company, a manager their reports and nobody more.
 * `compensation@1` only the person themself, HR with the pay right and the
 * managers HR Core's legal entity lets read it; everyone else gets no records
 * and so no pay figures. `birthday@1` carries day and month of the people
 * who agreed, never the year; `gender-figures@1` only HR Core's counts by
 * gender, never a person's gender.
 */
export const READS = ['employee@1', 'employment@1', 'org-assignment@1', 'working-time@1', 'team@1', 'location@1', 'legal-entity@1', 'compensation@1', 'birthday@1', 'gender-figures@1'] as const

/**
 * A report someone saved: a template or their own settings, with the
 * timeframe kept relative ("the last 12 months") unless they fixed the days.
 * Only the settings are kept, never figures or people: whoever opens it sees
 * the numbers their own rights at HR Core allow.
 */
export const reports = defineCollection({
  label: 'Reports', titles: { de: 'Berichte', pl: 'Raporty', nb: 'Rapporter' },
  // Names the person who saved it and those it is shared with.
  classification: 'personal',
  writes: 'actions',
  access: { owner: 'owner', read: ['owner', 'field:sharedWith'], write: ['owner'] },
  fields: {
    name: f.string({ required: true, maxLength: 100, label: 'Name', search: true }),
    owner: f.person({ required: true, label: 'Made by' }),
    kind: f.enum(REPORT_KINDS, {
      required: true,
      label: 'Kind',
      description: 'snapshot (one day), trend (a timeframe month by month), changes (what changed in a timeframe), birthdays (the next ones shared) or gender (counts and pay by gender).',
    }),
    template: f.string({ maxLength: 40, label: 'Template', description: 'The template it started from, if any.' }),
    settings: f.json<ReportSettings>({ label: 'Settings', description: 'Day or timeframe, grouping, filters, kinds of change and days ahead.' }),
    sharedWith: f.people({ label: 'Shared with', description: 'Members who see the report; each sees the figures their own rights allow.' }),
  },
})

export default defineApp({
  name: 'HR Analytics',
  description: 'Headcount, FTE, hires, exits and turnover of the company on any day and over any timeframe, base pay for those who may read it, every change to team, manager, location, job title, working time and pay, upcoming birthdays people share and headcount and pay gap by gender, worked out from HR Core as the person asking may read it.',
  subtitle: 'Headcount, turnover and changes over time',
  icon: 'chart',
  color: 'teal',
  category: 'hr',
  collections: withFieldTitles({ reports }, fieldNames),
  contracts: { asks: [...READS] },
  // HR Core shows HR Analytics as a section of its own navigation (ADR 0040).
  surfaces: { 'nav:employee@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav } },
})
