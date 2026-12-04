import { defineApp, f } from '@openbase/app-sdk'
import { engineCollections } from './engine/collections'
import { KINDS } from './shared/onboarding'

/** HR for onboarding (O19): templates, every run, legal steps. Workspace admins by default. */
const HR = ['role:hr', 'app'] as const

const engine = engineCollections({
  kinds: KINDS,
  access: {
    setup: { read: [...HR], write: [...HR] },
    runs: { owner: 'person', read: [...HR, 'owner', 'field:readers', 'field:hr'], write: [...HR, 'field:hr'] },
    steps: { read: [...HR, 'field:people'], write: [...HR, 'field:people'] },
  },
  runFields: {
    buddy: f.person({ label: 'Buddy', description: 'Shown to the new hire and in the welcome; may be responsible for steps; no HR Core rights, never an approver (O6).' }),
    mentor: f.person({ label: 'Mentor', description: 'As the buddy (O6).' }),
  },
})

const { library, templates, groups } = engine

export default defineApp({
  name: 'Onboarding',
  description:
    'Onboarding for the people HR Core hires: templates of steps with responsible people and deadlines, a run per new employment, the welcome, the time before the start as a guest, and the legal steps at the start for Germany and Poland as country rules.',
  subtitle: 'Every new hire ready on day one',
  icon: 'clipboard-check',
  color: 'teal',
  category: 'hr',
  roles: {
    hr: { label: 'HR (onboarding)', description: 'Keeps the step library, groups and templates, sees and changes every onboarding, and closes runs.', default: 'admin' },
  },
  collections: { library, templates, groups },
})
