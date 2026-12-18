import { describe, expect, it } from 'vitest'
import { addDays, nextWorkingDay } from '../engine'
import { strings } from '../shared/strings'
import { csvFormat, toCsv } from '../shared/table-csv'
import { all, as, day, hr, hrCore, officeTemplate, people, settle, unique } from './helpers'

type StepView = { id: string; key: string; state: string; status: string; due: string | null; people: string[]; legal: string | null; blocks: boolean; answers: Record<string, unknown>; own: boolean }
type RunView = { id: string; name: string; state: string; total: number; finished: number; late: number; start: string | null; supervisor: string | null; buddy: string | null; reason: string | null }
type Detail = { run: RunView; steps: StepView[]; blocking: string[]; legal: string[]; readyToStart: boolean }

const runOf = async (employment: string, persona: Parameters<typeof as>[0] = 'admin') => {
  const [run] = await as(persona).collection('runs').list({ where: { employment }, limit: 1 })
  return run
}
const detail = (run: string, persona: Parameters<typeof as>[0] = 'admin') => as(persona).action<Detail>('getRun', { run })
const stepByKey = (d: Detail, key: string) => d.steps.find((s) => s.key === key)!

async function hired(opts: { start?: string; account?: string | null; workEmail?: string | null } = {}) {
  const core = await hrCore([{ start: opts.start ?? day(10), account: opts.account, workEmail: opts.workEmail }])
  const t = await officeTemplate({ legalEntity: core.de })
  await core.employments.raise('hired', core.refs[0]!)
  await settle()
  const run = await runOf(core.refs[0]!)
  return { core, t, run: run! }
}

describe('runs (O7, O8, O9)', () => {
  it('[S9] a hire in HR Core starts a run with the first matching template, its steps copied with their due days and people', async () => {
    const start = day(10)
    const { run } = await hired({ start })
    expect(run).toMatchObject({ state: 'open', name: 'New0 Hire', person: people.employee.id, supervisor: people.manager.id, total: 3, finished: 0 })
    const d = await detail(run.id)
    expect(stepByKey(d, 'laptop')).toMatchObject({ due: day(7), people: expect.arrayContaining([people.admin.id]), state: 'open' })
    expect(stepByKey(d, 'safety')).toMatchObject({ people: [people.manager.id], blocks: true })
    expect(d.blocking).toEqual(['safety'])
    expect(d.readyToStart).toBe(false)
  })

  it('[S10] without a matching template no run starts; HR starts one by hand with a template, once per employment', async () => {
    const core = await hrCore([{ start: day(20), country: 'NL' }])
    const { template } = await officeTemplate({ legalEntity: core.de })
    await core.employments.raise('hired', core.refs[0]!)
    await settle()
    expect(await runOf(core.refs[0]!)).toBeUndefined()
    const started = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template })
    const again = await hr.action<{ run: string }>('startOnboarding', { employment: core.refs[0]!, template })
    expect(again.run).toBe(started.run)
    await expect(as('employee').action('startOnboarding', { employment: core.refs[0]!, template })).rejects.toMatchObject({ status: 403 })
  })

  it('[S11] the responsible manager completes their step with its answers; the new hire reads their run; an uninvolved colleague sees nothing', async () => {
    const { run } = await hired()
    const safety = stepByKey(await detail(run.id), 'safety')
    await expect(as('manager').action('completeStep', { step: safety.id })).rejects.toMatchObject({ status: 400, issues: ['given'] })
    await expect(as('colleague').action('completeStep', { step: safety.id, answers: { given: day(0) } })).rejects.toMatchObject({ status: 404 })
    await as('manager').action('completeStep', { step: safety.id, answers: { given: day(0) } })
    await settle()
    const d = await detail(run.id, 'manager')
    expect(stepByKey(d, 'safety')).toMatchObject({ state: 'done', answers: { given: day(0) } })
    expect(d.readyToStart).toBe(true)
    expect((await runOf(run.employment, 'employee'))?.id).toBe(run.id)
    expect(await runOf(run.employment, 'colleague')).toBeUndefined()
    // The new hire sees their run, not HR's own steps.
    await expect(as('employee').action('getStep', { step: stepByKey(d, 'laptop').id })).rejects.toMatchObject({ status: 404 })
    await expect(as('manager').action('saveAnswers', { step: safety.id, answers: { given: day(1) } })).rejects.toMatchObject({ status: 409 })
  })

  it('[S12] a moved start moves open deadlines only, and a new manager takes over the manager’s steps', async () => {
    const { core, run } = await hired({ start: day(10) })
    const laptop = stepByKey(await detail(run.id), 'laptop')
    await hr.action('completeStep', { step: laptop.id, answers: { serial: 'X1' } })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const employments = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, startDate: day(17), manager: core.employees.refs[1] }] })
    expect(employments.refs[0]).toBe(core.refs[0])
    await employments.raise('changed', employments.refs[0]!)
    await settle()
    const fresh = await hr.collection('runs').get(run.id)
    expect(fresh).toMatchObject({ supervisor: people.colleague.id })
    const d = await detail(run.id)
    expect(stepByKey(d, 'laptop')).toMatchObject({ state: 'done', due: day(7) })
    // Safety is due on the first working day on or after the start: a start on a weekend moves it to the Monday (OPEN-256).
    expect(stepByKey(d, 'safety')).toMatchObject({ due: nextWorkingDay(day(17)), people: [people.colleague.id] })
  })

  it('[S13] HR skips a step only with a reason; a run with open legal steps closes only with a reason; a run closes by itself when every step is finished', async () => {
    const { run } = await hired()
    const d = await detail(run.id)
    await expect(as('manager').action('skipStep', { step: stepByKey(d, 'safety').id, reason: 'x' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('skipStep', { step: stepByKey(d, 'safety').id, reason: '  ' })).rejects.toMatchObject({ status: 400 })
    await hr.action('skipStep', { step: stepByKey(d, 'safety').id, reason: 'Works remotely; the client instructs on site' })
    await hr.action('skipStep', { step: stepByKey(d, 'hello').id, reason: 'Told in person' })
    await hr.action('reopenStep', { step: stepByKey(d, 'hello').id })
    await hr.action('skipStep', { step: stepByKey(d, 'hello').id, reason: 'Told in person' })
    await hr.action('completeStep', { step: stepByKey(d, 'laptop').id, answers: { serial: 'X2' } })
    await settle()
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'closed', finished: 3 })
    await expect(hr.action('reopenStep', { step: stepByKey(d, 'laptop').id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S14] applying a newer template version reaches open steps only; done steps and steps changed for one person stay', async () => {
    const { run, t } = await hired()
    const d = await detail(run.id)
    await hr.action('completeStep', { step: stepByKey(d, 'laptop').id, answers: { serial: 'X3' } })
    await hr.action('editRunStep', { step: stepByKey(d, 'safety').id, deadline: { anchor: 'start', offset: 2, unit: 'days' } })
    const tpl = await hr.collection('templates').get(t.template)
    const steps = (tpl!.steps as { key: string; deadline: unknown }[]).map((s) => ({ ...s, deadline: { anchor: 'start', offset: -1, unit: 'days' } }))
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...steps, { key: 'extra', step: t.laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'hired', offset: 1, unit: 'days' } }] })
    const dry = await hr.action<{ runs: number; added: number; updated: number }>('applyTemplate', { template: t.template, dryRun: true })
    expect(dry).toMatchObject({ runs: 1, added: 1, updated: 1 })
    expect((await detail(run.id)).steps).toHaveLength(3)
    await hr.action('applyTemplate', { template: t.template })
    const after = await detail(run.id)
    expect(after.steps.map((s) => s.key)).toEqual(['laptop', 'safety', 'hello', 'extra'])
    expect(stepByKey(after, 'laptop')).toMatchObject({ state: 'done', due: day(7) })
    expect(stepByKey(after, 'safety')).toMatchObject({ own: true, due: day(12) })
    expect(stepByKey(after, 'hello')).toMatchObject({ due: day(9) })
  })

  it('[S15] a mail on its due day goes to the new hire’s work email, and to the manager as a notification in their language; then the step is done', async () => {
    const { run } = await hired({ start: day(3) })
    await settle()
    const hello = stepByKey(await detail(run.id), 'hello')
    expect(hello.state).toBe('done')
    const notes = await as('manager').notifications.list()
    expect(notes.items.map((n) => (n as { title: string }).title)).toContain('Welcome New0 (de)')
  })

  it('[S16] the morning reminder tells responsible people of steps due within a week, and the Monday digest lists them', async () => {
    const { run } = await hired({ start: day(5) })
    await hr.triggers.fire('daily')
    await settle()
    // The manager's steps of the day come as one message: the new hire is named in it (OPEN-237).
    const notes = await as('manager').notifications.list({ limit: 100 })
    expect(notes.items.some((n) => `${n.title}\n${n.body ?? ''}`.includes('New0 Hire'))).toBe(true)
    await hr.triggers.fire('digest')
    await settle()
    const after = await as('manager').notifications.list()
    expect(after.items.some((n) => /Onboarding/.test((n as { title: string }).title))).toBe(true)
    expect((await hr.collection('steps').list({ where: { run: run.id, key: 'safety' }, limit: 1 }))[0]).toMatchObject({ remindedOn: day(0) })
  })

  it('[S17] an employment that ends cancels its open onboarding; done steps stay', async () => {
    const { core, run } = await hired()
    await core.employments.raise('left', core.refs[0]!)
    await settle()
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'cancelled', reason: 'employment-ended' })
  })

  it('[S18] the manager names a buddy, who then sees the run and gets the buddy’s steps; an employee may not name one', async () => {
    const { run } = await hired()
    await expect(as('employee').action('setRunPeople', { run: run.id, buddy: people.colleague.id })).rejects.toMatchObject({ status: 403 })
    await as('manager').action('setRunPeople', { run: run.id, buddy: people.colleague.id })
    expect((await runOf(run.employment, 'colleague'))?.id).toBe(run.id)
    const lib = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Lunch')), items: [{ key: 'done', type: 'checkbox', label: all('Done'), required: true }] })).id
    const added = await hr.action<{ id: string }>('addRunStep', { run: run.id, step: lib, responsible: [{ role: 'extra', name: 'buddy' }], deadline: { anchor: 'start', offset: 1, unit: 'days' } })
    await as('colleague').action('completeStep', { step: added.id, answers: { done: true } })
    expect(await hr.collection('steps').get(added.id)).toMatchObject({ state: 'done', doneBy: people.colleague.id, own: true })
  })

  it('[S19][S100] lists, the person-page tab, my tasks and the export show what the caller may see; the export in the reader’s language', async () => {
    const { run } = await hired()
    const listed = await hr.action<{ items: RunView[] }>('listRuns', { state: 'open' })
    expect(listed.items.map((r) => r.id)).toContain(run.id)
    const managerList = await as('manager').action<{ items: RunView[] }>('listRuns', {})
    expect(managerList.items.map((r) => r.id)).toContain(run.id)
    expect((await as('colleague').action<{ items: RunView[] }>('listRuns', {})).items.map((r) => r.id)).not.toContain(run.id)
    const tab = await as('manager').action<{ items: Detail[] }>('runsOf', { employee: run.employee })
    expect(tab.items[0]?.run.id).toBe(run.id)
    const tasks = await as('manager').action<{ steps: StepView[] }>('myTasks', {})
    expect(tasks.steps.map((s) => s.key)).toContain('safety')
    const own = await as('employee').action<{ own: RunView[] }>('myTasks', {})
    expect(own.own.map((r) => r.id)).toContain(run.id)
    const out = await hr.action<{ id: string; file: { id: string; name: string; contentType: string }; rows: number }>('exportRuns', { state: 'open' })
    expect(out.file.name).toMatch(/^Onboardings, .+\.csv$/)
    expect(out.file.contentType).toMatch(/^text\/csv/)
    const text = (await (await hr.files.download(out.file.id)).text()).replace(/^\uFEFF/, '')
    expect(text.split('\r\n')[0]).toBe('Person,Start,State,Steps,Done or skipped,Late steps')
    expect(text.split('\r\n')[1]).toMatch(/,Open,\d+,\d+,\d+$/)
    expect(text.trim().split('\n')).toHaveLength(out.rows + 1)
    expect(text).toContain('New0 Hire')
    // With the list's filter "Only with late steps", the export holds what the list shows.
    const late = await hr.action<{ rows: number }>('exportRuns', { state: 'open', late: true })
    expect(late.rows).toBe((await hr.action<{ items: RunView[] }>('listRuns', { state: 'open', late: true })).items.length)
  })

  it('[S69] an export is a file only the person who made it reads, with every row; the night removes it a day later', async () => {
    const core = await hrCore([{ start: day(10), manager: 'colleague' }])
    const t = await officeTemplate({ legalEntity: core.de })
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: t.template })
    const out = await hr.action<{ id: string; file: { id: string }; rows: number }>('exportRuns', { state: 'open' })
    expect(await hr.collection('exports').get(out.id)).toMatchObject({ requestedBy: people.admin.id, rows: out.rows })
    expect(await as('manager').collection('exports').get(out.id).catch(() => null)).toBeNull()
    const theirs = await as('manager').action<{ file: { id: string }; rows: number }>('exportRuns', { state: 'open' })
    expect(await (await as('manager').files.download(theirs.file.id)).text()).toContain(`${strings.for('de')('person')};${strings.for('de')('startDate')};`)
    expect(theirs.rows).toBeLessThan(out.rows)
    await hr.triggers.fire('daily')
    await settle()
    expect(await hr.collection('exports').get(out.id)).not.toBeNull()
  })

  it('[S70] the person who made an export reads it: a header row and every run', async () => {
    const out = await hr.action<{ id: string; file: { id: string }; rows: number }>('exportRuns', {})
    expect(await hr.collection('exports').get(out.id)).toMatchObject({ rows: out.rows })
    expect((await (await hr.files.download(out.file.id)).text()).trim().split('\n')).toHaveLength(out.rows + 1)
  })

  it('the export writes every row, and a cell a spreadsheet would run stays text', () => {
    const rows = Array.from({ length: 3000 }, (_, i) => [`Person ${i}`, '=SUM(A1)', 'a,b'])
    const text = toCsv(rows, csvFormat('en'))
    expect(text.trim().split('\r\n')).toHaveLength(3000)
    expect(text.replace(/^\uFEFF/, '').split('\r\n')[0]).toBe("Person 0,'=SUM(A1),\"a,b\"")
  })

  it('[S20] answers are saved before completing, uploads land in an upload item, and a step is read by its responsible people', async () => {
    const { run } = await hired()
    const d = await detail(run.id)
    const laptop = stepByKey(d, 'laptop')
    await hr.action('saveAnswers', { step: laptop.id, answers: { serial: 'S-1' } })
    await expect(hr.action('saveAnswers', { step: laptop.id, answers: { nope: 'x' } })).rejects.toMatchObject({ status: 400, issues: ['nope'] })
    const got = await as('manager').action<{ step: StepView }>('getStep', { step: stepByKey(d, 'safety').id })
    expect(got.step.key).toBe('safety')
    await expect(hr.action('attachUpload', { step: laptop.id, item: 'serial', file: { id: 'x', name: 'a.pdf', size: 1, contentType: 'application/pdf' } })).rejects.toMatchObject({ status: 400 })
    await hr.action('completeStep', { step: laptop.id })
    expect(await hr.collection('steps').get(laptop.id)).toMatchObject({ state: 'done', answers: { serial: 'S-1' } })
  })

  it('[S21] the responsible manager uploads into their step and reads the run, the step and the file', async () => {
    const core = await hrCore([{ start: day(10) }])
    const t = await officeTemplate({ legalEntity: core.de })
    const proof = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Proof')), items: [{ key: 'scan', type: 'upload', label: all('Scan'), required: true }] })).id
    const tpl = await hr.collection('templates').get(t.template)
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'proof', step: proof, responsible: [{ role: 'manager' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } }] })
    await core.employments.raise('hired', core.refs[0]!)
    await settle()
    const run = (await runOf(core.refs[0]!))!
    const step = stepByKey(await detail(run.id), 'proof')
    const manager = as('manager')
    const file = await manager.files.upload(new Blob(['%PDF-1.4 proof'], { type: 'application/pdf' }), { collection: 'uploads', field: 'file', name: 'proof.pdf' })
    await manager.action('attachUpload', { step: step.id, item: 'scan', file })
    const got = await manager.action<{ step: StepView; uploads: { item: string }[] }>('getStep', { step: step.id })
    expect(got.uploads.map((u) => u.item)).toEqual(['scan'])
    expect((await detail(run.id, 'manager')).run.id).toBe(run.id)
    await manager.action('completeStep', { step: step.id })
  })

  it('[S22] a colleague who is not involved finds neither the run, nor its steps, nor their uploads', async () => {
    const { run } = await hired()
    const step = stepByKey(await detail(run.id), 'laptop')
    await expect(as('colleague').action('getRun', { run: run.id })).rejects.toMatchObject({ status: 404 })
    await expect(as('colleague').action('getStep', { step: step.id })).rejects.toMatchObject({ status: 404 })
    expect(await as('colleague').collection('uploads').list({ limit: 5 })).toEqual([])
  })

  it('[S23] only HR closes or cancels a run, keeping the reason; a manual mail is sent by its responsible person', async () => {
    const core = await hrCore([{ start: day(10) }])
    const t = await officeTemplate({ legalEntity: core.de })
    const note = (await hr.action<{ id: string }>('saveStep', { kind: 'mail', name: all(unique('Note')), mail: { mode: 'manual', subject: all('Hi'), body: all('Your desk is ready'), to: [{ role: 'person' }] } })).id
    const tpl = await hr.collection('templates').get(t.template)
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'note', step: note, responsible: [{ role: 'manager' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } }] })
    await core.employments.raise('hired', core.refs[0]!)
    await settle()
    const run = (await runOf(core.refs[0]!))!
    await expect(as('manager').collection('runs').transition(run.id, 'close', { data: { reason: 'x' } })).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').collection('runs').transition(run.id, 'cancel', { data: { reason: 'x' } })).rejects.toMatchObject({ status: 403 })
    const mail = stepByKey(await detail(run.id), 'note')
    const sent = await as('manager').action<{ mailed: number }>('sendMail', { step: mail.id })
    expect(sent.mailed).toBe(1)
    expect(await hr.collection('steps').get(mail.id)).toMatchObject({ state: 'done', doneBy: people.manager.id })
    await hr.action('closeRun', { run: run.id, reason: 'Hire withdrawn after signing' })
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'closed', reason: 'Hire withdrawn after signing', closedBy: people.admin.id })
  })

  it('[S24] another template replaces the open steps of a run; finished steps stay', async () => {
    const { run, core } = await hired()
    const d = await detail(run.id)
    await hr.action('completeStep', { step: stepByKey(d, 'laptop').id, answers: { serial: 'X9' } })
    const other = await officeTemplate({ legalEntity: core.pl })
    const lunch = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Lunch')), items: [{ key: 'done', type: 'checkbox', label: all('Done'), required: true }] })).id
    const tpl = await hr.collection('templates').get(other.template)
    await hr.action('saveTemplate', { id: other.template, name: tpl!.name, rules: tpl!.rules, steps: [{ key: 'lunch', step: lunch, responsible: [{ role: 'manager' }], deadline: { anchor: 'start', offset: 0, unit: 'days' } }, ...(tpl!.steps as unknown[]).slice(0, 1)] })
    await expect(as('manager').action('changeTemplate', { run: run.id, template: other.template })).rejects.toMatchObject({ status: 403 })
    await hr.action('changeTemplate', { run: run.id, template: other.template })
    const after = await detail(run.id)
    expect(after.steps.map((s) => [s.key, s.state])).toEqual([['laptop', 'done'], ['lunch', 'open']])
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ template: other.template })
  })

  it('[S25] HR starts onboardings in bulk and closes them in bulk with one reason', async () => {
    const core = await hrCore([{ start: day(30) }, { start: day(31), account: null }])
    const t = await officeTemplate({ legalEntity: core.de })
    await expect(as('manager').action('startOnboardings', { employments: core.refs, template: t.template })).rejects.toMatchObject({ status: 403 })
    const started = await hr.action<{ started: string[]; skipped: string[] }>('startOnboardings', { employments: [...core.refs, 'employment@1:nope'], template: t.template })
    expect(started.started.sort()).toEqual([...core.refs].sort())
    expect(started.skipped).toEqual(['employment@1:nope'])
    const runs = await Promise.all(core.refs.map((r) => runOf(r)))
    const closed = await hr.action<{ closed: string[] }>('closeRuns', { runs: runs.map((r) => r!.id), reason: 'Moved to the new office template' })
    expect(closed.closed).toHaveLength(2)
    const second = await hr.collection('runs').get(runs[1]!.id)
    expect(second).toMatchObject({ state: 'closed' })
    expect(second?.person ?? null).toBeNull()
  })

  it('[S26] on the person tab HR sees the employments without a run and starts one there', async () => {
    const core = await hrCore([{ start: day(40), country: 'NL' }])
    const t = await officeTemplate({ legalEntity: core.nl })
    const before = await hr.action<{ items: Detail[]; startable: { ref: string }[] }>('runsOf', { employee: core.newHires[0]! })
    expect(before.startable.map((e) => e.ref)).toEqual([core.refs[0]])
    expect((await as('manager').action<{ startable: unknown[] }>('runsOf', { employee: core.newHires[0]! })).startable).toEqual([])
    await hr.action('startOnboarding', { employment: core.refs[0]!, template: t.template })
    const after = await hr.action<{ items: Detail[]; startable: unknown[] }>('runsOf', { employee: core.newHires[0]! })
    expect(after.items).toHaveLength(1)
    expect(after.startable).toEqual([])
  })
})

describe('the first working day (§13, §14)', () => {
  it('[S75] a start on a public holiday of the location makes the next working day the first work; deadlines in working days skip the holidays', async () => {
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    // A Monday three weeks ahead, a holiday where the person works; Wednesday is one too.
    let start = day(21)
    while (new Date(`${start}T00:00:00Z`).getUTCDay() !== 1) start = addDays(start, 1)
    const core = await hrCore([{ start, country: 'NL' }])
    const employment = core.refs[0]!
    const days = Array.from({ length: 10 }, (_, i) => {
      const date = addDays(start, i)
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
      if (i === 0 || i === 2) return { date, hours: 0, scheduled: 8, reason: 'holiday', holiday: 'Holiday' }
      return weekday === 0 || weekday === 6 ? { date, hours: 0, scheduled: 0, reason: 'day-off' } : { date, hours: 8, scheduled: 8, reason: 'working' }
    })
    await fakeHolder('working-time@1', { answers: { personDays: { result: { employment, from: start, to: addDays(start, 9), total: 48, days } } } })
    const step = async (name: string) => (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique(name)), items: [{ key: 'ok', type: 'checkbox', label: all('Done'), required: true }] })).id
    const [first, notice] = await Promise.all([step('On the first day of work'), step('Within two working days')])
    const t = await hr.action<{ id: string }>('saveTemplate', {
      name: all(unique('Holiday start')),
      steps: [
        { key: 'first', step: first, responsible: [{ role: 'hr' }], deadline: { anchor: 'firstWork', offset: 0, unit: 'days' } },
        { key: 'notice', step: notice, responsible: [{ role: 'hr' }], deadline: { anchor: 'start', offset: 2, unit: 'workingDays' } },
      ],
    })
    const { run } = await hr.action<{ run: string }>('startOnboarding', { employment, template: t.id })
    expect(await hr.collection('runs').get(run)).toMatchObject({ anchors: { start, firstWork: addDays(start, 1) } })
    const d = await detail(run)
    expect(stepByKey(d, 'first').due).toBe(addDays(start, 1))
    expect(stepByKey(d, 'notice').due).toBe(addDays(start, 3))
    await settle()
  })
})
