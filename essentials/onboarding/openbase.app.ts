import { defineApp, defineCollection, f } from '@openbase/app-sdk'
import { engineCollections } from './engine/collections'
import { KINDS } from './shared/onboarding'

/** HR for onboarding (O19): templates, every run, legal steps. Workspace admins by default; a role can go to a group HR Core keeps per legal entity (ADR 0062). */
const HR = ['role:hr', 'app'] as const

const engine = engineCollections({
  kinds: KINDS,
  // A person's runs go when HR Core reduces or erases them (O20).
  expire: true,
  access: {
    setup: { read: [...HR], write: [...HR] },
    // The new hire, the manager, buddy and mentor see the run through `readers` (O6, O19). No `owner`: a run HR
    // starts for someone without an account yet would otherwise belong to HR.
    // The manager names the buddy and mentor (setRunPeople), which writes the run.
    runs: { read: [...HR, 'field:readers'], write: [...HR, 'field:supervisor'] },
    // Responsible people read and complete their steps (O5); the run's readers see them. Writes go through
    // actions only, which let only responsible people and HR complete a step (mayWork); a reader's write is
    // the people of a step following a new buddy or mentor.
    steps: { read: [...HR, 'field:people', 'field:teams', 'field:readers'], write: [...HR, 'field:people', 'field:teams', 'field:readers'] },
    close: [...HR],
  },
  runFields: {
    buddy: f.person({ label: 'Buddy', description: 'Shown to the new hire and in the welcome; may be responsible for steps; no HR Core rights, never an approver (O6).' }),
    mentor: f.person({ label: 'Mentor', description: 'As the buddy (O6).' }),
    supervisor: f.person({ label: 'Manager', description: 'The manager’s account, from employment@1.manager.' }),
    guest: f.boolean({ label: 'Guest', description: 'The person is a guest of the workspace before the start (O3): HR invited them at their private email; HR Core’s Turn into employee makes them a member.' }),
    invitedAt: f.datetime({ label: 'Invited as a guest', description: 'When HR last invited the person as a guest (O3).' }),
    terms: f.string({ maxLength: 16, label: 'Terms seen', description: 'A fingerprint of the statement items HR Core gave last, to see a change (OD3); never the items themselves.' }),
    repeat: f.boolean({ label: 'Repeat', description: 'A run the app started for a legal step that falls due again after the onboarding closed (OD8, OD11).' }),
  },
})

/**
 * The private email of a new hire who is a guest before the start (O3, O22; Till, 2026-12-05): a copy only while they
 * are a guest, so step mails and reminders reach them. Only HR (onboarding) reads it, every read is logged, and it is
 * erased when HR Core turns the guest into an employee or the run closes or is cancelled, whichever comes first.
 */
const guestAddresses = defineCollection({
  label: 'Guest addresses',
  classification: 'personal',
  writes: 'actions',
  access: { read: [...HR], write: [...HR], sensitive: [...HR] },
  fields: {
    run: f.ref('runs', { required: true, label: 'Onboarding' }),
    email: f.string({ sensitive: 'personal', maxLength: 320, label: 'Private email', description: 'From HR Core’s employee@1 privateEmail, while the person is a guest.' }),
  },
  guarantees: { reads: 'logged' },
})

export default defineApp({
  name: 'Onboarding',
  description:
    'Onboarding for the people HR Core hires: templates of steps with responsible people and deadlines, a run per new employment, the welcome, the time before the start as a guest, and the legal steps at the start for Germany and Poland as country rules.',
  subtitle: 'Every new hire ready on day one',
  icon: 'clipboard-check',
  color: 'teal',
  category: 'hr',
  services: ['mail'],
  roles: {
    hr: { label: 'HR (onboarding)', description: 'Keeps the step library, groups and templates, sees and changes every onboarding, and closes runs.', default: 'admin' },
  },
  collections: { ...engine, guestAddresses },
  contracts: {
    asks: ['employee@1', 'employment@1', 'legal-entity@1', 'location@1', 'team@1', 'absence-payroll@1'],
  },
  // A tab on HR Core's person page (ADR 0010) and a section of its navigation (ADR 0040).
  surfaces: { 'record:employee@1': { title: 'Onboarding' }, 'nav:employee@1': { title: 'Onboarding' } },
})
