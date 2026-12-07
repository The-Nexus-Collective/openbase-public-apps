import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { DEFAULT_REMINDERS, type Deadline, type Item, type ItemType, type Responsible, type Texts } from '../engine'
import type { WelcomeSection } from '../shared/onboarding'
import { strings, type Key } from '../shared/strings'
import { listAll, requireHr } from './model'

const tx = (key: string): Texts => strings.byLanguage(key as Key)

type Example = {
  key: string
  kind: 'general' | 'mail' | 'welcome' | 'guest'
  items?: { key: string; type: ItemType; required?: boolean; target?: string }[]
  mail?: { mode: 'manual' | 'afterSteps'; to: Responsible[]; sections?: WelcomeSection[] }
  responsible: Responsible[]
  deadline: Deadline
  after?: string[]
}

const HR: Responsible[] = [{ role: 'hr' }]
const at = (anchor: string, offset: number): Deadline => ({ anchor, offset, unit: 'days' })

/**
 * The example office onboarding (§1.4, Personio's examples): the guest invite, the welcome, the personnel file, the
 * person's own details, accounts, laptop with a mail naming its serial number, the workplace, the first day, the
 * buddy and feedback after 30 days. Legal steps come with a country's pack, never here (O10).
 */
const EXAMPLES: Example[] = [
  { key: 'guest', kind: 'guest', responsible: HR, deadline: at('start', -21) },
  { key: 'welcome', kind: 'welcome', mail: { mode: 'manual', to: [{ role: 'person' }], sections: [{ kind: 'account' }, { kind: 'location' }, { kind: 'team' }, { kind: 'buddy' }, { kind: 'custom', heading: tx('example_welcome_firstDay'), body: tx('example_welcome_firstDayText'), contact: 'manager' }] }, responsible: HR, deadline: at('start', -7) },
  { key: 'file', kind: 'general', items: [{ key: 'contract', type: 'upload', target: 'contract' }, { key: 'filed', type: 'checkbox', required: true }], responsible: HR, deadline: at('hired', 3) },
  { key: 'profile', kind: 'general', items: [{ key: 'address', type: 'detail', required: true, target: 'personal-details:street,postalCode,city,country' }], responsible: [{ role: 'person' }], deadline: at('start', -5) },
  { key: 'accounts', kind: 'general', items: [{ key: 'email', type: 'checkbox', required: true }, { key: 'tools', type: 'checkbox', required: true }], responsible: HR, deadline: at('start', -3) },
  { key: 'hardware', kind: 'general', items: [{ key: 'serial', type: 'textField', required: true }, { key: 'ready', type: 'checkbox', required: true }], responsible: HR, deadline: at('start', -2) },
  { key: 'itMail', kind: 'mail', mail: { mode: 'afterSteps', to: [{ role: 'manager' }] }, responsible: HR, deadline: at('start', -2), after: ['hardware', 'accounts'] },
  { key: 'workplace', kind: 'general', items: [{ key: 'desk', type: 'checkbox', required: true }, { key: 'key', type: 'textField' }], responsible: HR, deadline: at('start', -1) },
  { key: 'firstDay', kind: 'general', items: [{ key: 'plan', type: 'textField' }, { key: 'done', type: 'checkbox', required: true }], responsible: [{ role: 'manager' }], deadline: at('start', -2) },
  { key: 'buddy', kind: 'general', items: [{ key: 'met', type: 'checkbox', required: true }], responsible: [{ role: 'extra', name: 'buddy' }], deadline: at('firstWork', 3) },
  { key: 'feedback', kind: 'general', items: [{ key: 'on', type: 'date', required: true }, { key: 'note', type: 'textField' }], responsible: [{ role: 'manager' }], deadline: at('start', 30) },
]

function libraryData(e: Example) {
  const items: Item[] = (e.items ?? []).map((i) => ({ key: i.key, type: i.type, label: tx(`example_${e.key}_${i.key}`), ...(i.required ? { required: true } : {}), ...(i.target ? { target: i.target } : {}), ...(i.type === 'textField' && i.key === 'plan' ? { multiline: true } : {}) }))
  const mail = e.mail ? { mode: e.mail.mode, subject: tx(`example_${e.key}_subject`), body: tx(`example_${e.key}_body`), to: e.mail.to, ...(e.mail.sections ? { sections: e.mail.sections } : {}) } : null
  return { kind: e.kind, name: tx(`example_${e.key}`), items, mail, seed: `example:${e.key}`, archived: false }
}

export const seedExamples = defineAction(
  app,
  {
    title: 'Add the example template',
    description:
      'Adds the example office onboarding to the library and the templates, or brings it up to date: a guest invite, the welcome mail with its sections, the personnel file, the person’s own details in HR Core, accounts, laptop with a mail to the manager naming its serial number, the workplace, the first day, the buddy and feedback after 30 days, every text in every platform language. The template has no rules, so it starts no run by itself; HR picks it or gives it rules. Legal steps come with a country’s pack. HR (onboarding) only.',
    effect: 'write',
    input: {},
    output: { template: f.string({ required: true }), steps: f.number({ required: true }) },
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const rows = ctx.db.collection('library')
    const had = new Map((await listAll(ctx, 'library', {})).filter((r) => r.seed?.startsWith('example:')).map((r) => [r.seed as string, r]))
    const ids = new Map<string, string>()
    for (const e of EXAMPLES) {
      const data = libraryData(e)
      const row = had.get(data.seed)
      const saved = row ? await rows.update(row.id, data as never, { expectedVersion: row.version }) : await rows.insert(data as never)
      ids.set(e.key, saved.id)
    }
    const steps = EXAMPLES.map((e) => ({ key: e.key, step: ids.get(e.key) as string, responsible: e.responsible, deadline: e.deadline, ...(e.after ? { after: e.after } : {}) }))
    const templates = ctx.db.collection('templates')
    const all = await listAll(ctx, 'templates', {})
    const ours = all.find((t) => ((t.steps ?? []) as { step: string }[]).some((s) => s.step === ids.get('welcome')))
    const saved = ours
      ? await templates.update(ours.id, { steps }, { expectedVersion: ours.version })
      : await templates.insert({ name: tx('exampleTemplate'), position: Math.max(-1, ...all.map((t) => t.position)) + 1, rules: [], steps, reminders: DEFAULT_REMINDERS, dropped: {}, archived: false })
    return { template: saved.id, steps: EXAMPLES.length }
  },
)
