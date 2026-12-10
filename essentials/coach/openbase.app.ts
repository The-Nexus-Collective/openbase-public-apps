import { defineApp } from '@openbase/app-sdk'
import { coachCollections } from './coach.collections'
import { SURFACE_TITLES } from './shared/surfaces'

export const COACH_LIVE_MODELS: [string, string] = ['anthropic/claude-sonnet-5.5', 'google/gemini-4-hydrogen']
export const COACH_REPORT_MODEL = 'openbase:standard'

export default defineApp({
  name: 'Coach',
  subtitle: 'Private AI sales coach for your calls',
  description:
    'A plugin for OpenMeet that sits privately beside your live call, suggests concise evidence-bound questions grounded in your team briefs and playbook facts, and writes a private post-call coaching report with one-click CRM pushes.',
  icon: 'sparkles',
  color: 'purple',
  category: 'sales',
  services: ['ai'],
  models: [...COACH_LIVE_MODELS, COACH_REPORT_MODEL],
  collections: coachCollections,
  contracts: {
    asks: ['meeting@1', 'deal@1', 'account@1', 'market@1', 'knowledge@1'],
  },
  surfaces: {
    'record:meeting@1': { title: SURFACE_TITLES.meeting.en, titles: SURFACE_TITLES.meeting, captions: true },
    'nav:meeting@1': { title: SURFACE_TITLES.nav.en, titles: SURFACE_TITLES.nav },
  },
})
