// Tests of the shared engine with plain data. Offboarding carries the same engine, so these tests hold there too.
import { describe, expect, it } from 'vitest'
import {
  addMonths,
  HISTORY_LIMIT,
  answerValues,
  addWorkingDays,
  blockChange,
  blockingOpen,
  checkTemplate,
  copyTemplate,
  digestFor,
  droppedOut,
  dueDate,
  fillPlaceholders,
  invalidAnswers,
  legalOpen,
  missingAnswers,
  moveDeadlines,
  parseDeadline,
  parseMail,
  parseItems,
  parseResponsible,
  parseRules,
  parseTemplateSteps,
  parseTexts,
  pickTemplate,
  withEvent,
  progress,
  reminderDue,
  reminderKey,
  digestKey,
  remindersByRecipient,
  staleReminders,
  leftAll,
  resolveResponsible,
  stepStatus,
  templateChange,
  textFor,
  waitingFor,
  type Item,
  type LibraryStep,
  type RunStep,
  type Template,
} from '../engine'

const LOCALES = ['en', 'de', 'pl', 'nb'] as const
const all = (s: string) => ({ en: s, de: s, pl: s, nb: s })

const library = new Map<string, LibraryStep>([
  ['laptop', { id: 'laptop', kind: 'general', name: all('Laptop'), items: [{ key: 'done', type: 'checkbox', label: all('Ready'), required: true }] }],
  ['safety', { id: 'safety', kind: 'legal', name: all('Safety instruction'), items: [{ key: 'on', type: 'date', label: all('Given on'), required: true }], legal: 'OD8' }],
  ['hello', { id: 'hello', kind: 'mail', name: all('Hello'), items: [], mail: { mode: 'onDue', subject: all('Welcome {{firstName}}'), body: all('See you on {{startDate}}'), to: [{ role: 'person' }] } }],
])

const template: Template = {
  id: 't1',
  name: all('Office'),
  position: 0,
  rules: [{ country: 'DE' }],
  revision: 1,
  steps: [
    { key: 'laptop', step: 'laptop', responsible: [{ role: 'group', ref: 'it' }], deadline: { anchor: 'start', offset: -5, unit: 'workingDays' } },
    { key: 'safety', step: 'safety', responsible: [{ role: 'manager' }], deadline: { anchor: 'firstWork', offset: 0, unit: 'days' }, blocks: true },
    { key: 'hello', step: 'hello', responsible: [], deadline: { anchor: 'start', offset: -7, unit: 'days' }, after: ['laptop'] },
  ],
}

const anchors = { start: '2027-01-04', firstWork: '2027-01-04', hired: '2026-12-01' }

describe('deadlines', () => {
  it('count days, weeks, months and working days from an anchor, or take a fixed day', () => {
    expect(dueDate({ anchor: 'start', offset: 7, unit: 'days' }, anchors)).toBe('2027-01-11')
    expect(dueDate({ anchor: 'start', offset: -2, unit: 'weeks' }, anchors)).toBe('2026-12-21')
    expect(dueDate({ anchor: 'start', offset: 1, unit: 'months' }, anchors)).toBe('2027-02-04')
    // Monday 4 January 2027: five working days before is Monday 28 December, one after skips nothing.
    expect(dueDate({ anchor: 'start', offset: -5, unit: 'workingDays' }, anchors)).toBe('2026-12-28')
    expect(addWorkingDays('2027-01-01', 1)).toBe('2027-01-04')
    expect(addWorkingDays('2027-01-04', 1, new Set(['2027-01-05']))).toBe('2027-01-06')
    expect(dueDate({ fixed: '2027-03-01' }, anchors)).toBe('2027-03-01')
    expect(dueDate({ anchor: 'exit', offset: 0, unit: 'days' }, anchors)).toBeNull()
  })

  it('a month later keeps the last day where the month is shorter', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonths('2027-03-31', -13)).toBe('2026-02-28')
  })

  it('a moved start moves open steps only (O8)', () => {
    const steps = copyTemplate(template, library, anchors)
    steps[0] = { ...steps[0]!, state: 'done' }
    const moved = moveDeadlines(steps, { ...anchors, start: '2027-01-11', firstWork: '2027-01-11' })
    expect(moved.map((m) => m.key)).toEqual(['safety', 'hello'])
    expect(moved[0]).toEqual({ key: 'safety', from: '2027-01-04', to: '2027-01-11' })
  })
})

describe('status and progress', () => {
  it('late, on time, skipped and done (§5)', () => {
    expect(stepStatus({ state: 'open', due: '2027-01-03' }, '2027-01-04')).toBe('late')
    expect(stepStatus({ state: 'open', due: '2027-01-04' }, '2027-01-04')).toBe('onTime')
    expect(stepStatus({ state: 'open', due: null }, '2027-01-04')).toBe('onTime')
    expect(stepStatus({ state: 'skipped', due: '2027-01-01' }, '2027-01-04')).toBe('skipped')
    expect(stepStatus({ state: 'done', due: '2027-01-01' }, '2027-01-04')).toBe('done')
  })

  it('progress counts skipped steps as finished; blocking and legal steps still open are named', () => {
    const steps = copyTemplate(template, library, anchors)
    steps[2] = { ...steps[2]!, state: 'skipped' }
    expect(progress(steps, '2027-01-05')).toEqual({ total: 3, done: 0, skipped: 1, open: 2, late: 2, percent: 33 })
    expect(blockingOpen(steps)).toEqual(['safety'])
    expect(legalOpen(steps)).toEqual(['safety'])
    expect(progress([], '2027-01-05').percent).toBe(100)
  })

  it('a step waits for the steps it names until they are done or skipped', () => {
    const steps = copyTemplate(template, library, anchors)
    expect(waitingFor(steps[2]!, steps)).toEqual(['laptop'])
    expect(waitingFor(steps[2]!, [{ ...steps[0]!, state: 'skipped' }])).toEqual([])
  })
})

describe('items and answers', () => {
  const items: Item[] = [
    { key: 'info', type: 'text', label: all('Info'), body: all('Read this') },
    { key: 'ok', type: 'checkbox', label: all('Ok'), required: true },
    { key: 'when', type: 'date', label: all('When'), required: true },
    { key: 'size', type: 'choice', label: all('Size'), required: true, options: [{ key: 'm', label: all('M') }] },
    { key: 'link', type: 'url', label: all('Link') },
    { key: 'note', type: 'textField', label: all('Note'), required: true },
  ]

  it('a step needs every required answer; text and documents need none', () => {
    expect(missingAnswers(items, {})).toEqual(['ok', 'when', 'size', 'note'])
    expect(missingAnswers(items, { ok: true, when: '2027-01-04', size: 'm', note: ' x ' })).toEqual([])
    expect(missingAnswers(items, { ok: false, when: '2027-02-30', size: 'xl', note: '  ' })).toEqual(['ok', 'when', 'size', 'note'])
  })

  it('answers of the wrong kind, to unknown items or to text are refused', () => {
    expect(invalidAnswers(items, { ok: 'yes', when: '2027-01-04', size: 'xl', link: 'ftp://x', info: 'x', other: true, note: null })).toEqual(['ok', 'size', 'link', 'info', 'other'])
    expect(invalidAnswers(items, { link: 'https://example.org/a' })).toEqual([])
  })
})

describe('templates (O7, O9)', () => {
  const second: Template = { ...template, id: 't2', position: 1, rules: [{}] }
  const archived: Template = { ...template, id: 't0', position: -1, archived: true }

  it('the first template in order with a matching rule wins; archived ones and ones without rules are never picked', () => {
    expect(pickTemplate([second, template, archived], { country: 'de' })?.id).toBe('t1')
    expect(pickTemplate([second, template], { country: 'PL' })?.id).toBe('t2')
    expect(pickTemplate([{ ...template, rules: [] }], { country: 'DE' })).toBeNull()
    expect(pickTemplate([{ ...template, rules: [{ country: 'DE', relationship: 'intern' }] }], { country: 'DE', relationship: 'employee' })).toBeNull()
  })

  it('a run copies its steps with their due days', () => {
    const steps = copyTemplate(template, library, anchors)
    expect(steps.map((s) => [s.key, s.due, s.state, s.blocks ?? false, s.legal ?? null])).toEqual([
      ['laptop', '2026-12-28', 'open', false, null],
      ['safety', '2027-01-04', 'open', true, 'OD8'],
      ['hello', '2026-12-28', 'open', false, null],
    ])
    expect(copyTemplate({ steps: [{ ...template.steps[0]!, step: 'gone' }] }, library, anchors)).toEqual([])
  })

  it('a template change reaches open steps only; done steps and steps changed for one run stay (O9)', () => {
    const run = copyTemplate(template, library, anchors).map((s): RunStep => (s.key === 'laptop' ? { ...s, state: 'done' } : s))
    run.push({ ...run[2]!, key: 'own', state: 'open' })
    const changed: Template = {
      ...template,
      revision: 2,
      steps: [
        { ...template.steps[0]!, deadline: { anchor: 'start', offset: -10, unit: 'days' } },
        { ...template.steps[2]!, deadline: { anchor: 'start', offset: -1, unit: 'days' } },
        { key: 'extra', step: 'laptop', responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } },
      ],
    }
    const change = templateChange(run, changed, library, anchors, new Set(['own']))
    expect(change.add.map((s) => s.key)).toEqual(['extra'])
    expect(change.update.map((s) => [s.key, s.due])).toEqual([['hello', '2027-01-03']])
    expect(change.remove).toEqual(['safety'])
    expect(change.legal).toEqual(['safety'])
  })

  it('an unchanged template changes nothing, and answers given so far are kept', () => {
    const run = copyTemplate(template, library, anchors).map((s) => ({ ...s, answers: { done: true } }))
    expect(templateChange(run, template, library, anchors)).toEqual({ add: [], update: [], remove: [], legal: [] })
  })
})

describe('the setup check (§1.1, O10)', () => {
  const groups = new Map([['it', { members: [] as string[] }]])
  const placeholders = new Set(['firstName', 'startDate'])

  it('finds missing languages, empty groups, unknown placeholders, wrong `after` and dropped legal steps', () => {
    const broken: Template = {
      ...template,
      name: { en: 'Office' },
      steps: [
        template.steps[0]!,
        { ...template.steps[2]!, after: ['nope'] },
        { key: 'x', step: 'missing', responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } },
      ],
    }
    const lib = new Map(library)
    lib.set('hello', { ...library.get('hello')!, mail: { mode: 'onDue', subject: { en: 'Hi {{nickname}}' }, body: all('x'), to: [] } })
    const codes = checkTemplate({ template: broken, library: lib, groups, locales: LOCALES, placeholders, required: [{ step: 'safety', code: 'OD8' }] }).map((p) => `${p.code}${p.locale ? `:${p.locale}` : ''}`)
    expect(codes).toEqual([
      'engine.template.name:de',
      'engine.template.name:pl',
      'engine.template.name:nb',
      'engine.group.empty',
      'engine.step.after',
      'engine.mail.noRecipients',
      'engine.mail.subject:de',
      'engine.mail.subject:pl',
      'engine.mail.subject:nb',
      'engine.mail.placeholder',
      'engine.step.missing',
      'engine.legal.dropped',
    ])
  })

  it('a legal step left out with a reason passes; a complete template has no findings', () => {
    const ok = checkTemplate({ template, library, groups: new Map([['it', { members: ['p1'] }]]), locales: LOCALES, placeholders, required: [{ step: 'safety', code: 'OD8' }] })
    expect(ok).toEqual([])
    const without: Template = { ...template, steps: template.steps.filter((s) => s.key !== 'safety') }
    const args = { template: without, library, groups: new Map([['it', { members: ['p1'] }]]), locales: LOCALES, placeholders, required: [{ step: 'safety', code: 'OD8' }] }
    expect(checkTemplate({ ...args, dropped: new Map([['safety', 'A contractor works remotely; the client instructs on site']]) })).toEqual([])
    expect(checkTemplate({ ...args, dropped: new Map([['safety', '  ']]) }).map((p) => p.code)).toEqual(['engine.legal.dropped'])
  })
})

describe('responsible people (§4)', () => {
  const people = { person: 'p', manager: 'm', dottedLineManager: null, hr: ['h1', 'h2'], extra: { buddy: ['b'] }, teams: { t: ['m', 'x'] }, groups: { g: [] } }

  it('roles resolve to people, each once', () => {
    expect(resolveResponsible([{ role: 'manager' }, { role: 'team', ref: 't' }, { role: 'extra', name: 'buddy' }, { role: 'named', ref: 'n' }], people)).toEqual({ people: ['m', 'x', 'b', 'n'], teams: [], fallback: false })
  })

  it('a step whose roles name nobody falls to HR', () => {
    expect(resolveResponsible([{ role: 'dottedLineManager' }, { role: 'group', ref: 'g' }], people)).toEqual({ people: ['h1', 'h2'], teams: [], fallback: true })
    expect(resolveResponsible([{ role: 'team', ref: 'w' }], { ...people, teams: {} })).toEqual({ people: [], teams: ['w'], fallback: false })
  })

  it('people who left drop out of a group; a group of only leavers gives the step to HR, and the setup check says so', () => {
    const staffed = { ...people, groups: { it: ['a', 'b'], gone: ['c'] }, gone: new Set(['b', 'c']) }
    expect(resolveResponsible([{ role: 'group', ref: 'it' }], staffed)).toEqual({ people: ['a'], teams: [], fallback: false })
    expect(resolveResponsible([{ role: 'group', ref: 'gone' }], staffed)).toEqual({ people: ['h1', 'h2'], teams: [], fallback: true })
    const step = { id: 'it-step', kind: 'general' as const, name: all('IT'), items: [{ key: 'ok', type: 'checkbox' as const, label: all('Done') }], archived: false }
    const template = { id: 't', name: all('T'), steps: [{ key: 'it', step: 'it-step', responsible: [{ role: 'group' as const, ref: 'gone' }], deadline: { anchor: 'start', offset: 0, unit: 'days' as const } }] }
    const check = (gone?: Set<string>) => checkTemplate({ template, library: new Map([['it-step', step]]), groups: new Map([['gone', { members: ['c'] }]]), locales: LOCALES, placeholders: new Set(), ...(gone ? { gone } : {}) }).map((p) => p.code)
    expect(check()).toEqual([])
    expect(check(new Set(['c']))).toEqual(['engine.group.left'])
    expect([leftAll(['former', 'erased']), leftAll(['former', 'active']), leftAll([]), leftAll(['joining'])]).toEqual([true, false, false, false])
  })
})

describe('reminders and the digest (O14)', () => {
  const step = { state: 'open' as const, due: '2027-01-20', legal: undefined }

  it('one reminder from seven days before, then the day after the deadline and every seven days', () => {
    expect(reminderDue(step, '2027-01-12', null)).toBeNull()
    expect(reminderDue(step, '2027-01-13', null)).toBe('before')
    expect(reminderDue(step, '2027-01-15', '2027-01-13')).toBeNull()
    expect(reminderDue(step, '2027-01-21', '2027-01-13')).toBe('overdue')
    expect(reminderDue(step, '2027-01-27', '2027-01-21')).toBeNull()
    expect(reminderDue(step, '2027-01-28', '2027-01-21')).toBe('overdue')
    expect(reminderDue(step, '2027-01-14', null, { lead: 3, every: 2 })).toBeNull()
    expect(reminderDue(step, '2027-01-17', null, { lead: 3, every: 2 })).toBe('before')
    expect(reminderDue({ ...step, state: 'done' }, '2027-01-21', null)).toBeNull()
  })

  it('overdue steps drop out after three months, legal steps never', () => {
    expect(droppedOut(step, '2027-04-20')).toBe(false)
    expect(droppedOut(step, '2027-04-21')).toBe(true)
    expect(reminderDue(step, '2027-05-01', '2027-04-01')).toBeNull()
    expect(droppedOut({ ...step, legal: 'OP5' }, '2028-01-01')).toBe(false)
  })

  it('the digest lists what is due within a week and what is overdue, overdue alone too', () => {
    const steps = [
      { key: 'a', state: 'open' as const, due: '2027-01-08' },
      { key: 'b', state: 'open' as const, due: '2027-01-03' },
      { key: 'c', state: 'open' as const, due: '2027-01-20' },
      { key: 'd', state: 'done' as const, due: '2027-01-05' },
      { key: 'e', state: 'open' as const, due: '2026-09-01' },
      { key: 'f', state: 'open' as const, due: '2026-09-01', legal: 'OD1' },
    ]
    const d = digestFor(steps, '2027-01-04')
    expect(d.upcoming.map((s) => s.key)).toEqual(['a'])
    expect(d.overdue.map((s) => s.key)).toEqual(['f', 'b'])
    expect(digestFor([steps[1]!], '2027-01-04').overdue).toHaveLength(1)
  })

  it('a step is named at most once a week, whatever its template asks (OPEN-237)', () => {
    expect(reminderDue(step, '2027-01-19', null, { lead: 1, every: 1 })).toBe('before')
    expect(reminderDue(step, '2027-01-21', '2027-01-19', { lead: 1, every: 1 })).toBeNull()
    expect(reminderDue(step, '2027-01-26', '2027-01-19', { lead: 1, every: 1 })).toBe('overdue')
    expect(reminderDue(step, '2027-01-28', '2027-01-26', { lead: 1, every: 2 })).toBeNull()
    expect(reminderDue(step, '2027-02-02', '2027-01-26', { lead: 1, every: 2 })).toBe('overdue')
    expect(reminderDue({ ...step, legal: 'OD1' }, '2027-02-01', '2027-01-26', { lead: 7, every: 1 })).toBeNull()
  })

  it('a day’s reminders go as one message per person and per team, and a retried night has the same key (OPEN-237)', () => {
    const a = { id: 'a', people: ['p', 'q'], teams: ['t'] }
    const b = { id: 'b', people: ['p', 'p'], teams: [] }
    const { people, teams } = remindersByRecipient([{ step: a, kind: 'before' }, { step: b, kind: 'overdue' }])
    expect([...people.entries()].map(([k, v]) => [k, v.map((r) => r.step.id)])).toEqual([['p', ['a', 'b']], ['q', ['a']]])
    expect([...teams.keys()]).toEqual(['t'])
    expect(reminderKey('p', '2027-01-20', ['a', 'b'])).toBe(reminderKey('p', '2027-01-20', ['b', 'a']))
    expect(reminderKey('p', '2027-01-20', ['a', 'b'])).not.toBe(reminderKey('p', '2027-01-20', ['a']))
    expect(reminderKey('p', '2027-01-20', ['a'])).not.toBe(reminderKey('q', '2027-01-20', ['a']))
  })

  it('a reminder is taken back once each of its steps is closed or named again later to the same person or team (OPEN-237)', () => {
    const sent = [
      { key: 'p1', day: '2027-01-10', person: 'p', team: null, steps: ['a', 'b'] },
      { key: 'p2', day: '2027-01-17', person: 'p', team: null, steps: ['a'] },
      { key: 'q1', day: '2027-01-10', person: 'q', team: null, steps: ['b'] },
      { key: 't1', day: '2027-01-10', person: null, team: 't', steps: ['c'] },
    ]
    const open = (closed: string[]) => (s: string) => !closed.includes(s)
    expect(staleReminders(sent, open([])).map((r) => r.key)).toEqual([])
    expect(staleReminders(sent, open(['b'])).map((r) => r.key).sort()).toEqual(['p1', 'q1'])
    expect(staleReminders(sent, open(['a', 'b', 'c'])).map((r) => r.key).sort()).toEqual(['p1', 'p2', 'q1', 't1'])
  })

  it('a digest is apart from the daily reminders: neither takes the other back, and its key follows its steps (OPEN-237)', () => {
    const week = digestKey('p', '2027-01-18', ['a'])
    expect(week).toBe(digestKey('p', '2027-01-18', ['a']))
    expect(week).not.toBe(digestKey('p', '2027-01-25', ['a']))
    expect(week).not.toBe(digestKey('p', '2027-01-18', ['a', 'b']))
    const sent = [
      { key: week, day: '2027-01-18', person: 'p', team: null, steps: ['a'] },
      { key: 'remind:p', day: '2027-01-19', person: 'p', team: null, steps: ['a'] },
    ]
    expect(staleReminders(sent, () => true)).toEqual([])
    expect(staleReminders(sent, () => false).map((r) => r.key).sort()).toEqual(['remind:p', week].sort())
  })
})

describe('texts', () => {
  it('reads the person’s language, then English, then any', () => {
    expect(textFor({ en: 'Hi', de: 'Hallo' }, 'de')).toBe('Hallo')
    expect(textFor({ en: 'Hi', de: 'Hallo' }, 'pl')).toBe('Hi')
    expect(textFor({ nb: 'Hei' }, 'pl')).toBe('Hei')
    expect(textFor(null, 'pl')).toBe('')
  })

  it('fills placeholders and never leaves one in the text', () => {
    expect(fillPlaceholders('Hi {{ firstName }}, see you on {{startDate}}{{nope}}.', { firstName: 'Ola', startDate: '4.1.2027' })).toBe('Hi Ola, see you on 4.1.2027.')
  })

  it('a mail names the answers of other steps as {{step.item}}: a choice in the reader’s language, a date as a day; the setup check knows them', () => {
    const items: Item[] = [
      { key: 'serial', type: 'textField', label: all('Serial') },
      { key: 'model', type: 'choice', label: all('Model'), options: [{ key: 'm1', label: { en: 'Small', de: 'Klein' } }] },
      { key: 'on', type: 'date', label: all('On') },
      { key: 'ok', type: 'checkbox', label: all('Ok') },
    ]
    const steps = [{ key: 'it-kit', items, answers: { serial: 'S-1', model: 'm1', on: '2027-01-04', ok: true } }]
    expect(answerValues(steps, 'de')).toEqual({ 'it-kit.serial': 'S-1', 'it-kit.model': 'Klein', 'it-kit.on': '2027-01-04' })
    expect(fillPlaceholders('Laptop {{it-kit.serial}}', answerValues(steps, 'en'))).toBe('Laptop S-1')
    const lib = new Map<string, LibraryStep>([
      ['kit', { id: 'kit', kind: 'general', name: all('Kit'), items }],
      ['it', { id: 'it', kind: 'mail', name: all('IT'), items: [], mail: { mode: 'afterSteps', subject: all('Laptop {{kit.serial}}'), body: all('{{kit.ok}} {{kit.nope}} {{firstName}}'), to: [{ role: 'hr' }] } }],
    ])
    const tpl = { id: 't', name: all('T'), steps: [{ key: 'kit', step: 'kit', responsible: [{ role: 'hr' as const }], deadline: { anchor: 'start', offset: 0, unit: 'days' as const } }, { key: 'it', step: 'it', responsible: [{ role: 'hr' as const }], deadline: { anchor: 'start', offset: 0, unit: 'days' as const } }] }
    const codes = checkTemplate({ template: tpl, library: lib, groups: new Map(), locales: LOCALES, placeholders: new Set(['firstName']) }).filter((p) => p.code === 'engine.mail.placeholder').map((p) => p.data?.placeholder)
    expect(codes.sort()).toEqual(['kit.nope', 'kit.ok'])
  })

  it('a mail step keeps the mailbox it is sent from', () => {
    const base = { mode: 'manual', subject: all('S'), body: all('B'), to: [{ role: 'person' }] }
    expect(parseMail({ ...base, from: 'mbx-1' }, 'mail').value).toMatchObject({ from: 'mbx-1' })
    expect(parseMail(base, 'mail').value).not.toHaveProperty('from')
    expect(parseMail({ ...base, from: 5 }, 'mail').issues).toEqual(['mail.from: a mailbox id'])
  })
})

describe('parsing what HR sends', () => {
  it('names every problem with its path', () => {
    expect(parseTexts({ en: ' ', xx_YY: 'a' }, 'name').issues).toEqual(['name.xx_YY: not a language code'])
    expect(parseTexts({}, 'name').issues).toEqual(['name: a text in at least one language'])
    expect(parseItems([{ key: 'a', type: 'checkbox', label: { en: 'A' } }, { key: 'a', type: 'nope', label: {} }]).issues).toEqual([
      'items[1].key: a is used twice',
      'items[1].type: one of text, document, checkbox, textField, url, upload, date, choice, detail',
      'items[1].label: a text in at least one language',
    ])
    expect(parseResponsible([{ role: 'extra', name: 'coach' }, { role: 'team' }, { role: 'boss' }], 'r', ['buddy']).issues).toEqual([
      'r[0].name: one of buddy',
      'r[1].ref: the team',
      'r[2].role: one of person, manager, dottedLineManager, hr, extra, team, group, named',
    ])
    expect(parseDeadline({ anchor: 'exit', offset: 500, unit: 'days' }, 'd', ['start']).issues).toEqual(['d.anchor: one of start', 'd.offset: a whole number from -400 to 400'])
    expect(parseDeadline({ fixed: '2027-01-04' }, 'd', ['start']).value).toEqual({ fixed: '2027-01-04' })
    expect(parseRules([{ country: 'deu' }, { team: 'x', other: 1 }]).issues).toEqual(['rules[0].country: two letters', 'rules[1].other: rules name legalEntity, country, relationship, location, team'])
    expect(parseRules([{ country: 'pl' }]).value).toEqual([{ country: 'PL' }])
    expect(parseTemplateSteps([{ key: 'a', step: 'laptop', deadline: { anchor: 'start', offset: 0, unit: 'days' } }, { key: 'a', step: '' }], { anchors: ['start'] }).issues).toEqual([
      'steps[1].key: a is used twice',
      'steps[1].step: a step of the library',
      'steps[1].deadline: { anchor, offset, unit } or { fixed }',
    ])
  })
})

describe('a step that stops blocking (O10)', () => {
  it('a legal step stops blocking only with a reason; other changes need none; the history keeps the last changes', () => {
    const legal = { legal: 'pl.OP1.contract', blocks: true }
    expect(blockChange(legal, false, '  ')).toMatchObject({ what: 'blocksOff', issue: expect.stringContaining('reason') })
    expect(blockChange(legal, false, ' Courier ')).toEqual({ what: 'blocksOff', reason: 'Courier', issue: null })
    expect(blockChange(legal, true, null)).toEqual({ what: null, reason: null, issue: null })
    expect(blockChange({ legal: null, blocks: true }, false, null)).toEqual({ what: 'blocksOff', reason: null, issue: null })
    expect(blockChange({ legal: 'pl.OP1.contract', blocks: false }, true, null)).toEqual({ what: 'blocksOn', reason: null, issue: null })
    const event = { at: '2027-01-04T10:00:00.000Z', by: null, step: 's', key: 'k', what: 'blocksOff' as const, reason: 'r' }
    const full = Array.from({ length: HISTORY_LIMIT }, () => event)
    expect(withEvent(full, { ...event, reason: 'last' })).toHaveLength(HISTORY_LIMIT)
    expect(withEvent(null, event)).toEqual([event])
  })
})
