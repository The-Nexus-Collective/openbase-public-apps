import { defineApp, f } from '@openbase/app-sdk'
import { engineCollections } from './engine/collections'
import { KINDS } from './shared/offboarding'

/** HR for offboarding (O19): templates, every run, legal steps. Workspace admins by default; a role can go to a group HR Core keeps per legal entity (ADR 0062). */
const HR = ['role:hr', 'app'] as const

const engine = engineCollections({
  kinds: KINDS,
  access: {
    setup: { read: [...HR], write: [...HR] },
    // Exits are confidential (O1, O19): members see no run by default. The leaver reads their own run through
    // `readers` only once HR released it; managers and others see only the steps that name them. No `owner`:
    // a run HR starts would otherwise belong to HR.
    runs: { read: [...HR, 'field:readers'], write: [...HR] },
    // Responsible people read and complete their steps (O5); the people a mail step goes to read it (`readers`).
    // Writes go through actions, which let only responsible people and HR complete a step (mayWork).
    steps: { read: [...HR, 'field:people', 'field:teams', 'field:readers'], write: [...HR, 'field:people', 'field:teams'] },
    close: [...HR],
  },
  runFields: {
    supervisor: f.person({ label: 'Manager', description: 'The manager’s account, from employment@1.manager; sees only the steps that name the manager.' }),
    released: f.boolean({ label: 'Released to the person', description: 'HR showed the run to the leaver after the exit was told to them (O19); until then the person sees nothing and gets no step.' }),
    releasedAt: f.datetime({ label: 'Released at' }),
    noticeOn: f.date({ label: 'Notice given on', description: 'The day the notice or agreement was handed over, as HR records it: deadlines counting from the notice start here.' }),
    withdrawn: f.boolean({ label: 'Exit withdrawn', description: 'HR Core no longer records the exit; HR confirms before the run is cancelled (O8).' }),
    hearing: f.json({ label: 'Works council heard', description: '{ heardOn, kind (ordinary, extraordinary), answer (none, agreed, concerns, objection), answerOn }: the hearing before a dismissal (OD19).' }),
    // Which consents an authority gave says what protection the person has: health data, HR only (O18, OD20).
    consents: f.json({ label: 'Consents', sensitive: 'health', access: { read: [...HR], write: [...HR] }, description: '{ severeDisability, maternity, parentalLeave }: the day the authority consented to the dismissal (OD20).' }),
    dismissal: f.json({ label: 'Dismissal sent', sensitive: 'health', access: { read: [...HR], write: [...HR] }, description: '{ sentOn, deliveredOn, how, by, claimEnd, reasons }: the written notice on paper, how and when it was handed over (OD18), and why HR let it go where a fact was not known.' }),
  },
})

export default defineApp({
  name: 'Offboarding',
  description:
    'Offboarding for the people HR Core records an exit for: templates of steps with responsible people and deadlines counted from the exit, the last working day or the notice, a confidential run per exit that HR shows the leaver when the time is right, and the legal steps at the end for Germany and Poland as country rules.',
  subtitle: 'Every exit handled, on time and in confidence',
  icon: 'briefcase',
  color: 'slate',
  category: 'hr',
  services: ['mail'],
  roles: {
    hr: { label: 'HR (offboarding)', description: 'Keeps the step library, groups and templates, sees and changes every offboarding, releases it to the leaver and closes runs. Nobody else sees an offboarding unless a step names them.', default: 'admin' },
  },
  collections: engine,
  contracts: {
    asks: ['employee@1', 'employment@1', 'legal-entity@1', 'location@1', 'absence-payroll@1'],
  },
  // A tab on HR Core's person page (ADR 0010) and a section of its navigation (ADR 0040).
  surfaces: { 'record:employee@1': { title: 'Offboarding' }, 'nav:employee@1': { title: 'Offboarding' } },
})
