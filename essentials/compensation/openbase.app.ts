import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { strings } from './shared/strings'
import { CATEGORY_BASES } from './shared/categories'

/** Compensation admins: HR with the pay right in HR Core sees pay through it (C7); workspace admins by default. */
const HR = ['role:hr', 'app'] as const

/**
 * A salary band of a job of HR Core's catalog (`job@1`, C2): minimum, midpoint and maximum of a year's base pay at
 * full time, in one currency, from a day, for one location, one legal entity or everywhere. A later band of the same
 * job and place takes over from its day; the earlier one stays as history.
 */
const bands = defineCollection({
  label: 'Salary bands',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  unique: [['job', 'legalEntity', 'location', 'validFrom']],
  fields: {
    job: f.string({ required: true, maxLength: 300, label: 'Job', description: 'The job@1 ref.' }),
    jobName: f.string({ maxLength: 200, search: true, label: 'Job (name)', description: 'A copy of the job’s name when the band was saved.' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref; empty with a location or for everywhere.' }),
    location: f.string({ maxLength: 300, label: 'Location', description: 'The location@1 ref; empty for a legal entity or everywhere.' }),
    min: f.money({ required: true, label: 'Minimum', description: 'A year’s base pay at full time, gross.' }),
    mid: f.money({ label: 'Midpoint', description: 'Empty: halfway between minimum and maximum.' }),
    max: f.money({ required: true, label: 'Maximum' }),
    validFrom: f.date({ required: true, label: 'From' }),
    note: f.text({ maxLength: 1000, label: 'Note' }),
  },
  guarantees: { revision: true },
})

/**
 * The evaluation of a job on the four criteria of Art. 4(4) of Directive 2023/970 (C3): points per criterion, the
 * weighted total and the pay category the job belongs to. One record per job.
 */
const evaluations = defineCollection({
  label: 'Job evaluations',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  unique: [['job']],
  fields: {
    job: f.string({ required: true, maxLength: 300, label: 'Job', description: 'The job@1 ref.' }),
    jobName: f.string({ maxLength: 200, search: true, label: 'Job (name)' }),
    scores: f.json<Record<string, number>>({ label: 'Points', description: '{ skills, effort, responsibility, conditions }: 1 to 10 each; empty until HR evaluates the job.' }),
    total: f.number({ label: 'Total', description: 'The weighted total, 10 to 100, from the weights in force.' }),
    category: f.ref('categories', { onDelete: 'nullify', label: 'Pay category' }),
    evaluatedOn: f.date({ label: 'Evaluated on' }),
    evaluatedBy: f.person({ label: 'Evaluated by' }),
    note: f.text({ maxLength: 2000, label: 'Note', description: 'Why the job got these points, for whoever checks the evaluation later.' }),
  },
  guarantees: { revision: true },
})

/**
 * A pay category: workers doing the same work or work of equal value (Art. 3(1)(h) Directive 2023/970), the group
 * pay is compared in. HR confirms it, says on what it rests and who agreed to it (works council, unions) and when.
 */
const categories = defineCollection({
  label: 'Pay categories',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    name: f.string({ required: true, maxLength: 120, search: true, label: 'Name' }),
    legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'The legal-entity@1 ref; empty for every legal entity.' }),
    basis: f.enum(CATEGORY_BASES, { required: true, label: 'Rests on', description: 'evaluation: the job evaluation; grade: the jobs’ grade; agreement: a pay group of a collective agreement.' }),
    description: f.text({ maxLength: 2000, label: 'Description' }),
    agreedWith: f.string({ maxLength: 300, label: 'Agreed with', description: 'e.g. the works council or the unions; empty when no one was asked.' }),
    agreedOn: f.date({ label: 'Agreed on' }),
    confirmedBy: f.person({ label: 'Confirmed by' }),
    confirmedOn: f.date({ label: 'Confirmed on' }),
  },
  guarantees: { revision: true },
})

/** How jobs are evaluated in this workspace: the weights of the four criteria and how wide a suggested group is. One record. */
const settings = defineCollection({
  label: 'Settings',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: {
    weights: f.json<Record<string, number>>({ label: 'Weights', description: '{ skills, effort, responsibility, conditions } in percent, adding up to 100.' }),
    categoryWidth: f.number({ min: 2, max: 50, integer: true, label: 'Points per suggested group' }),
  },
})

/** Whether HR finished setting HR Compensation up: while `doneAt` is empty, Settings shows HR the setup checklist. One record. */
const setup = defineCollection({
  label: 'Setup',
  classification: 'internal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR] },
  fields: { doneAt: f.datetime({ label: 'Done at', description: 'When HR marked the setup done; empty while the checklist shows.' }) },
})

export default defineApp({
  name: 'HR Compensation',
  description:
    'Salary bands per job of HR Core’s job catalog, where each person’s pay sits in the band and the compa-ratio, compared at full time, and the gender-neutral evaluation of jobs into pay categories of equal value that the EU pay transparency rules ask for. Reads pay from HR Core as the HR person using it.',
  subtitle: 'Salary bands, positions in band and job evaluation',
  icon: 'scale',
  color: 'teal',
  category: 'hr',
  roles: {
    hr: {
      label: 'HR (compensation)',
      description: 'Sets salary bands, evaluates jobs and confirms pay categories, and sees where pay sits in the bands; the pay itself only as far as HR Core lets them read it. Assignable to a group HR Core keeps per legal entity.',
      default: 'admin',
    },
  },
  collections: { bands, evaluations, categories, settings, setup },
  contracts: {
    asks: ['job@1', 'job-family@1', 'job-level@1', 'employee@1', 'employment@1', 'compensation@1', 'working-time@1', 'legal-entity@1', 'location@1'],
  },
  surfaces: { 'record:employee@1': { title: 'Salary band', titles: strings.byLanguage('surfaceTitle') } },
})
