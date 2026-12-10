import { describe, expect, it } from 'vitest'
import { csvFormat, toCsv } from '../shared/table-csv'
import { all, as, day, exitTemplate, hr, hrCore, people, settle, unique } from './helpers'

type StepView = { id: string; key: string; state: string; status: string; due: string | null; people: string[]; legal: string | null; blocks: boolean; answers: Record<string, unknown>; own: boolean }
type RunView = { id: string; name: string; state: string; total: number; finished: number; late: number; exit: string | null; lastWorkingDay: string | null; noticeOn: string | null; supervisor: string | null; released: boolean; withdrawn: boolean; reason: string | null }
type Detail = { run: RunView; steps: StepView[]; blocking: string[]; legal: string[]; dismissalReady: boolean }

const runOf = async (employment: string, persona: Parameters<typeof as>[0] = 'admin') => {
  const [run] = await as(persona).collection('runs').list({ where: { employment }, limit: 1 })
  return run
}
const detail = (run: string, persona: Parameters<typeof as>[0] = 'admin') => as(persona).action<Detail>('getRun', { run })
const stepByKey = (d: Detail, key: string) => d.steps.find((s) => s.key === key)!
const titles = async (persona: Parameters<typeof as>[0]) => (await as(persona).notifications.list()).items.map((n) => (n as { title: string }).title)

async function leaving(opts: { exit?: string; lastWorkingDay?: string | null; account?: string | null; workEmail?: string | null } = {}) {
  const core = await hrCore([{ exit: opts.exit ?? day(30), lastWorkingDay: opts.lastWorkingDay, account: opts.account, workEmail: opts.workEmail }])
  const t = await exitTemplate({ legalEntity: core.de })
  await core.employments.raise('leaving', core.refs[0]!)
  await settle()
  const run = await runOf(core.refs[0]!)
  return { core, t, run: run! }
}

describe('runs (O7, O8, O9, O19)', () => {
  it('[S9] an exit in HR Core starts a hidden run with the first matching template; the leaver’s own steps sit with HR until it is shown', async () => {
    const exit = day(30)
    const { run } = await leaving({ exit, lastWorkingDay: day(20) })
    expect(run).toMatchObject({ state: 'open', name: 'Leaver0 Person', person: people.employee.id, supervisor: people.manager.id, released: false, readers: [], total: 3, finished: 0 })
    const d = await detail(run.id)
    expect(stepByKey(d, 'laptop')).toMatchObject({ due: day(20), people: expect.arrayContaining([people.admin.id]), state: 'open' })
    expect(stepByKey(d, 'handover')).toMatchObject({ due: day(27), people: [people.manager.id], blocks: true })
    expect(d.blocking).toEqual(['handover'])
    expect(d.dismissalReady).toBe(false)
    expect(d.run).toMatchObject({ exit, lastWorkingDay: day(20), released: false })
  })

  it('[S10] without a matching template no run starts; HR starts one by hand, once per employment, and never for an employment without an exit', async () => {
    const core = await hrCore([{ exit: day(40), country: 'NL' }, { exit: null }])
    const { template } = await exitTemplate({ legalEntity: core.de })
    await core.employments.raise('leaving', core.refs[0]!)
    await settle()
    expect(await runOf(core.refs[0]!)).toBeUndefined()
    const started = await hr.action<{ run: string }>('startOffboarding', { employment: core.refs[0]!, template })
    const again = await hr.action<{ run: string }>('startOffboarding', { employment: core.refs[0]!, template })
    expect(again.run).toBe(started.run)
    await expect(hr.action('startOffboarding', { employment: core.refs[1]!, template })).rejects.toMatchObject({ status: 400 })
    await expect(as('employee').action('startOffboarding', { employment: core.refs[0]!, template })).rejects.toMatchObject({ status: 403 })
  })

  it('[S11] the responsible manager completes their step with its answers; before the release the leaver sees nothing, and an uninvolved colleague never does', async () => {
    const { run } = await leaving()
    const handover = stepByKey(await detail(run.id), 'handover')
    await expect(as('manager').action('completeStep', { step: handover.id })).rejects.toMatchObject({ status: 400, issues: ['on'] })
    await expect(as('colleague').action('completeStep', { step: handover.id, answers: { on: day(0) } })).rejects.toMatchObject({ status: 404 })
    await as('manager').action('completeStep', { step: handover.id, answers: { on: day(0) } })
    await settle()
    expect((await detail(run.id)).dismissalReady).toBe(true)
    expect(await runOf(run.employment, 'employee')).toBeUndefined()
    expect(await runOf(run.employment, 'manager')).toBeUndefined()
    await expect(as('employee').action('getRun', { run: run.id })).rejects.toMatchObject({ status: 404 })
    await expect(as('manager').action('saveAnswers', { step: handover.id, answers: { on: day(1) } })).rejects.toMatchObject({ status: 409 })
  })

  it('[S12] a moved exit moves open deadlines only, and a new manager takes over the manager’s steps', async () => {
    const { core, run } = await leaving({ exit: day(30), lastWorkingDay: day(20) })
    const laptop = stepByKey(await detail(run.id), 'laptop')
    await hr.action('completeStep', { step: laptop.id, answers: { serial: 'X1' } })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const employments = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, exitDate: day(37), lastWorkingDay: day(27), manager: core.employees.refs[1] }] })
    expect(employments.refs[0]).toBe(core.refs[0])
    await employments.raise('changed', employments.refs[0]!)
    await settle()
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ supervisor: people.colleague.id, withdrawn: false })
    const d = await detail(run.id)
    expect(stepByKey(d, 'laptop')).toMatchObject({ state: 'done', due: day(20) })
    expect(stepByKey(d, 'handover')).toMatchObject({ due: day(34), people: [people.colleague.id] })
    expect(d.run).toMatchObject({ exit: day(37), lastWorkingDay: day(27) })
  })

  it('[S13] HR skips a step only with a reason; a run closes by itself when every step is finished; closed runs never reopen', async () => {
    const { run } = await leaving()
    const d = await detail(run.id)
    await expect(as('manager').action('skipStep', { step: stepByKey(d, 'handover').id, reason: 'x' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('skipStep', { step: stepByKey(d, 'handover').id, reason: '  ' })).rejects.toMatchObject({ status: 400 })
    await hr.action('skipStep', { step: stepByKey(d, 'handover').id, reason: 'Nothing to hand over' })
    await hr.action('skipStep', { step: stepByKey(d, 'farewell').id, reason: 'Said in person' })
    await hr.action('reopenStep', { step: stepByKey(d, 'farewell').id })
    await hr.action('skipStep', { step: stepByKey(d, 'farewell').id, reason: 'Said in person' })
    await hr.action('completeStep', { step: stepByKey(d, 'laptop').id, answers: { serial: 'X2' } })
    await settle()
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'closed', finished: 3 })
    await expect(hr.action('reopenStep', { step: stepByKey(d, 'laptop').id })).rejects.toMatchObject({ status: 409 })
  })

  it('[S14] applying a newer template version reaches open steps only; done steps and steps changed for one person stay', async () => {
    const { run, t } = await leaving({ exit: day(30), lastWorkingDay: day(30) })
    const d = await detail(run.id)
    await hr.action('completeStep', { step: stepByKey(d, 'laptop').id, answers: { serial: 'X3' } })
    await hr.action('editRunStep', { step: stepByKey(d, 'handover').id, deadline: { anchor: 'exit', offset: -10, unit: 'days' } })
    const tpl = await hr.collection('templates').get(t.template)
    const steps = (tpl!.steps as { key: string; deadline: unknown }[]).map((s) => ({ ...s, deadline: { anchor: 'exit', offset: -1, unit: 'days' } }))
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...steps, { key: 'extra', step: t.laptop, responsible: [{ role: 'hr' }], deadline: { anchor: 'exit', offset: 1, unit: 'days' } }] })
    const dry = await hr.action<{ runs: number; added: number; updated: number }>('applyTemplate', { template: t.template, dryRun: true })
    expect(dry).toMatchObject({ runs: 1, added: 1, updated: 1 })
    expect((await detail(run.id)).steps).toHaveLength(3)
    await hr.action('applyTemplate', { template: t.template })
    const after = await detail(run.id)
    expect(after.steps.map((s) => s.key)).toEqual(['laptop', 'handover', 'farewell', 'extra'])
    expect(stepByKey(after, 'laptop')).toMatchObject({ state: 'done', due: day(30) })
    expect(stepByKey(after, 'handover')).toMatchObject({ own: true, due: day(20) })
    expect(stepByKey(after, 'farewell')).toMatchObject({ due: day(29) })
  })

  it('[S15] a mail to the leaver waits while the run is hidden and HR is told; once HR shows the run, it goes out and the manager is notified in their language', async () => {
    const { run } = await leaving({ exit: day(3) })
    await settle()
    const farewell = stepByKey(await detail(run.id), 'farewell')
    expect(farewell.state).toBe('open')
    expect((await titles('admin')).some((t) => t.includes('Farewell') && t.includes('Leaver0 Person'))).toBe(true)
    expect((await titles('manager')).some((t) => t.startsWith('Goodbye'))).toBe(false)
    await hr.action('releaseRun', { run: run.id })
    await settle()
    expect(await hr.collection('steps').get(farewell.id)).toMatchObject({ state: 'done' })
    expect(await titles('manager')).toContain('Goodbye Leaver0 (de)')
  })

  it('[S16] the morning reminder tells responsible people of steps due within a week, and the Monday digest lists them', async () => {
    const { run } = await leaving({ exit: day(5) })
    await hr.triggers.fire('daily')
    await settle()
    // The manager's steps of the day come as one message: the leaver is named in it (OPEN-237).
    expect((await as('manager').notifications.list({ limit: 100 })).items.some((n) => `${n.title}\n${n.body ?? ''}`.includes('Leaver0 Person'))).toBe(true)
    await hr.triggers.fire('digest')
    await settle()
    expect((await titles('manager')).some((t) => /Offboarding/.test(t))).toBe(true)
    expect((await hr.collection('steps').list({ where: { run: run.id, key: 'handover' }, limit: 1 }))[0]).toMatchObject({ remindedOn: day(0) })
  })

  it('[S17] an exit withdrawn in HR Core marks the run and tells HR; only HR cancels it, with a reason, and done steps stay', async () => {
    const { core, run } = await leaving()
    await hr.action('completeStep', { step: stepByKey(await detail(run.id), 'laptop').id, answers: { serial: 'X4' } })
    const { fakeHolder } = await import('@openbase/app-sdk/testing')
    const employments = await fakeHolder('employment@1', { records: [{ ...core.records[0]!, exitDate: null, lastWorkingDay: null, exitType: null }] })
    await employments.raise('changed', employments.refs[0]!)
    await settle()
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'open', withdrawn: true })
    expect((await titles('admin')).some((t) => t.includes('Leaver0 Person') && /withdrawn/.test(t))).toBe(true)
    await expect(as('manager').action('cancelRun', { run: run.id, reason: 'x' })).rejects.toMatchObject({ status: 403 })
    await expect(hr.action('cancelRun', { run: run.id, reason: ' ' })).rejects.toMatchObject({ status: 400 })
    await hr.action('cancelRun', { run: run.id, reason: 'The person stays' })
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'cancelled', reason: 'The person stays', closedBy: people.admin.id })
    expect(stepByKey(await detail(run.id), 'laptop')).toMatchObject({ state: 'done' })
  })

  it('[S18] only HR shows a run to the leaver; then they see it and their own steps, and it cannot be hidden again', async () => {
    const { run } = await leaving()
    const keys = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Keys back')), items: [{ key: 'done', type: 'checkbox', label: all('Returned'), required: true }] })).id
    await expect(as('manager').action('addRunStep', { run: run.id, step: keys, responsible: [{ role: 'person' }], deadline: { anchor: 'lastWorkingDay', offset: 0, unit: 'days' } })).rejects.toMatchObject({ status: 403 })
    const added = await hr.action<{ id: string }>('addRunStep', { run: run.id, step: keys, responsible: [{ role: 'person' }], deadline: { anchor: 'lastWorkingDay', offset: 0, unit: 'days' } })
    expect(await hr.collection('steps').get(added.id)).toMatchObject({ own: true, people: expect.not.arrayContaining([people.employee.id]) })
    await expect(as('manager').action('releaseRun', { run: run.id })).rejects.toMatchObject({ status: 403 })
    await expect(as('employee').action('releaseRun', { run: run.id })).rejects.toMatchObject({ status: 403 })
    await hr.action('releaseRun', { run: run.id })
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ released: true, readers: [people.employee.id] })
    const seen = await detail(run.id, 'employee')
    expect(seen.run.id).toBe(run.id)
    const own = seen.steps.find((x) => x.id === added.id)!
    expect(own.people).toEqual([people.employee.id])
    await as('employee').action('completeStep', { step: own.id, answers: { done: true } })
    expect(await hr.collection('steps').get(own.id)).toMatchObject({ state: 'done', doneBy: people.employee.id })
    await expect(as('employee').action('getStep', { step: stepByKey(await detail(run.id), 'laptop').id })).rejects.toMatchObject({ status: 404 })
    expect(stepByKey(seen, 'laptop')).toBeUndefined()
    expect(await hr.action('releaseRun', { run: run.id })).toMatchObject({ released: true })
  })

  it('[S19] lists, the person-page tab, my tasks and the export show only what the caller may see', async () => {
    const { run } = await leaving()
    expect((await hr.action<{ items: RunView[] }>('listRuns', { state: 'open' })).items.map((r) => r.id)).toContain(run.id)
    for (const persona of ['manager', 'colleague', 'employee'] as const) {
      expect((await as(persona).action<{ items: RunView[] }>('listRuns', {})).items.map((r) => r.id)).not.toContain(run.id)
      expect((await as(persona).action<{ items: Detail[] }>('runsOf', { employee: run.employee })).items).toEqual([])
    }
    const tasks = await as('manager').action<{ steps: StepView[] }>('myTasks', {})
    expect(tasks.steps.map((s) => s.key)).toContain('handover')
    expect((await as('employee').action<{ own: RunView[] }>('myTasks', {})).own.map((r) => r.id)).not.toContain(run.id)
    await hr.action('releaseRun', { run: run.id })
    expect((await as('employee').action<{ own: RunView[] }>('myTasks', {})).own.map((r) => r.id)).toContain(run.id)
    expect((await as('employee').action<{ items: Detail[] }>('runsOf', { employee: run.employee })).items.map((i) => i.run.id)).toEqual([run.id])
    const csv = await hr.action<{ file: { id: string } }>('exportRuns', { state: 'open' })
    expect(await (await hr.files.download(csv.file.id)).text()).toContain('Leaver0 Person')
  })

  it('[S51] [S52] [S72] an export is a file with every run the caller may see, in their language, read only by the person who asked, kept a day', async () => {
    const core = await hrCore(Array.from({ length: 3 }, (_, i) => ({ exit: day(30 + i) })))
    const t = await exitTemplate({ legalEntity: core.de })
    await hr.action('startOffboardings', { employments: core.refs, template: t.template })
    await settle()
    const out = await hr.action<{ id: string; file: { id: string; name: string; contentType: string }; rows: number }>('exportRuns', { state: 'open' })
    expect(out.file.name).toMatch(/^Offboardings, .+\.csv$/)
    expect(out.file.contentType).toMatch(/^text\/csv/)
    const open = await hr.collection('runs').list({ where: { state: 'open' }, limit: 500 })
    expect(out.rows).toBeGreaterThanOrEqual(Math.min(open.length, 500))
    const text = (await (await hr.files.download(out.file.id)).text()).replace(/^\uFEFF/, '')
    expect(text.split('\r\n')[0]).toBe('Person,Exit,Last working day,State,Steps,Done or skipped,Late')
    expect(text.trim().split('\n')).toHaveLength(out.rows + 1)
    for (const i of [0, 1, 2]) expect(text).toContain(`Leaver${i} Person`)
    // With the list's filter "Only with late steps", the export holds what the list shows.
    const late = await hr.action<{ rows: number }>('exportRuns', { state: 'open', late: true })
    expect(late.rows).toBe((await hr.action<{ items: unknown[] }>('listRuns', { state: 'open', late: true })).items.length)
    expect(await hr.collection('exports').get(out.id)).toMatchObject({ requestedBy: people.admin.id, rows: out.rows })
    expect(await as('manager').collection('exports').get(out.id).catch(() => null)).toBeNull()
    const theirs = await as('manager').action<{ file: { id: string } }>('exportRuns', { state: 'open' })
    expect(await (await as('manager').files.download(theirs.file.id)).text()).not.toContain('Leaver0 Person')
    await hr.triggers.fire('daily')
    await settle()
    expect(await hr.collection('exports').get(out.id)).not.toBeNull()
  })

  it('the export writes every row, and a cell a spreadsheet would run stays text', () => {
    const rows = [['name', 'exit'], ...Array.from({ length: 5000 }, (_, i) => [`Person ${i}`, { day: '2027-01-31' }])]
    const csv = toCsv(rows, csvFormat('en'))
    expect(csv.length).toBeGreaterThan(100_000)
    expect(csv.trim().split('\r\n')).toHaveLength(5001)
    expect(toCsv([['=SUM(A1)', 'a,b']], csvFormat('en'))).toBe(`\uFEFF'=SUM(A1),"a,b"\r\n`)
  })

  it('[S20] answers are saved before completing, uploads land only in an upload item, and a step is read by its responsible people', async () => {
    const { run } = await leaving()
    const d = await detail(run.id)
    const laptop = stepByKey(d, 'laptop')
    await hr.action('saveAnswers', { step: laptop.id, answers: { serial: 'S-1' } })
    await expect(hr.action('saveAnswers', { step: laptop.id, answers: { nope: 'x' } })).rejects.toMatchObject({ status: 400, issues: ['nope'] })
    const got = await as('manager').action<{ step: StepView }>('getStep', { step: stepByKey(d, 'handover').id })
    expect(got.step.key).toBe('handover')
    await expect(hr.action('attachUpload', { step: laptop.id, item: 'serial', file: { id: 'x', name: 'a.pdf', size: 1, contentType: 'application/pdf' } })).rejects.toMatchObject({ status: 400 })
    await hr.action('completeStep', { step: laptop.id })
    expect(await hr.collection('steps').get(laptop.id)).toMatchObject({ state: 'done', answers: { serial: 'S-1' } })
  })

  it('[S21] the responsible manager uploads into their step and reads the step and the file, but not the run', async () => {
    const core = await hrCore([{ exit: day(30) }])
    const t = await exitTemplate({ legalEntity: core.de })
    const proof = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Hand-over notes')), items: [{ key: 'scan', type: 'upload', label: all('Notes'), required: true }] })).id
    const tpl = await hr.collection('templates').get(t.template)
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'proof', step: proof, responsible: [{ role: 'manager' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } }] })
    await core.employments.raise('leaving', core.refs[0]!)
    await settle()
    const run = (await runOf(core.refs[0]!))!
    const step = stepByKey(await detail(run.id), 'proof')
    const manager = as('manager')
    const file = await manager.files.upload(new Blob(['%PDF-1.4 notes'], { type: 'application/pdf' }), { collection: 'uploads', field: 'file', name: 'notes.pdf' })
    await manager.action('attachUpload', { step: step.id, item: 'scan', file })
    const got = await manager.action<{ step: StepView; uploads: { item: string }[] }>('getStep', { step: step.id })
    expect(got.uploads.map((u) => u.item)).toEqual(['scan'])
    await expect(manager.action('getRun', { run: run.id })).rejects.toMatchObject({ status: 404 })
    await manager.action('completeStep', { step: step.id })
  })

  it('[S22] a colleague who is not involved finds neither the run, nor its steps, nor their uploads', async () => {
    const { run } = await leaving()
    const step = stepByKey(await detail(run.id), 'laptop')
    await expect(as('colleague').action('getRun', { run: run.id })).rejects.toMatchObject({ status: 404 })
    await expect(as('colleague').action('getStep', { step: step.id })).rejects.toMatchObject({ status: 404 })
    expect(await as('colleague').collection('uploads').list({ limit: 5 })).toEqual([])
    expect(await as('colleague').collection('steps').list({ where: { run: run.id }, limit: 5 })).toEqual([])
  })

  it('[S23] only HR closes or cancels a run; a manual mail to the leaver waits for the release, then its responsible person sends it', async () => {
    const core = await hrCore([{ exit: day(30) }])
    const t = await exitTemplate({ legalEntity: core.de })
    const note = (await hr.action<{ id: string }>('saveStep', { kind: 'mail', name: all(unique('Last day')), mail: { mode: 'manual', subject: all('Your last day'), body: all('Please bring your badge'), to: [{ role: 'person' }] } })).id
    const tpl = await hr.collection('templates').get(t.template)
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'note', step: note, responsible: [{ role: 'manager' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } }] })
    await core.employments.raise('leaving', core.refs[0]!)
    await settle()
    const run = (await runOf(core.refs[0]!))!
    await expect(as('manager').collection('runs').transition(run.id, 'close', { data: { reason: 'x' } })).rejects.toMatchObject({ status: 403 })
    await expect(as('manager').collection('runs').transition(run.id, 'cancel', { data: { reason: 'x' } })).rejects.toMatchObject({ status: 403 })
    const mail = stepByKey(await detail(run.id), 'note')
    expect(await as('manager').action('sendMail', { step: mail.id })).toMatchObject({ mailed: 0, problem: 'not-released' })
    expect(await hr.collection('steps').get(mail.id)).toMatchObject({ state: 'open' })
    await hr.action('releaseRun', { run: run.id })
    expect(await as('manager').action<{ mailed: number }>('sendMail', { step: mail.id })).toMatchObject({ mailed: 1 })
    expect(await hr.collection('steps').get(mail.id)).toMatchObject({ state: 'done', doneBy: people.manager.id })
    await hr.action('closeRun', { run: run.id, reason: 'Handled in person' })
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'closed', reason: 'Handled in person', closedBy: people.admin.id })
  })

  it('[S24] [S50] another template replaces the open steps of a run; finished steps stay, and the run never looks finished in between', async () => {
    const { run, core } = await leaving()
    const d = await detail(run.id)
    await hr.action('completeStep', { step: stepByKey(d, 'laptop').id, answers: { serial: 'X9' } })
    const other = await exitTemplate({ legalEntity: core.pl })
    const party = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Farewell party')), items: [{ key: 'done', type: 'checkbox', label: all('Done'), required: true }] })).id
    const tpl = await hr.collection('templates').get(other.template)
    await hr.action('saveTemplate', { id: other.template, name: tpl!.name, rules: tpl!.rules, steps: [{ key: 'party', step: party, responsible: [{ role: 'manager' }], deadline: { anchor: 'exit', offset: 0, unit: 'days' } }, ...(tpl!.steps as unknown[]).slice(0, 1)] })
    await expect(as('manager').action('changeTemplate', { run: run.id, template: other.template })).rejects.toMatchObject({ status: 403 })
    await hr.action('changeTemplate', { run: run.id, template: other.template })
    const after = await detail(run.id)
    expect(after.steps.map((s) => [s.key, s.state])).toEqual([['laptop', 'done'], ['party', 'open']])
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ template: other.template })
  })

  it('[S25] HR starts offboardings in bulk and closes them in bulk with one reason', async () => {
    const core = await hrCore([{ exit: day(30) }, { exit: day(31), account: null }])
    const t = await exitTemplate({ legalEntity: core.de })
    await expect(as('manager').action('startOffboardings', { employments: core.refs, template: t.template })).rejects.toMatchObject({ status: 403 })
    const started = await hr.action<{ started: string[]; skipped: string[] }>('startOffboardings', { employments: [...core.refs, 'employment@1:nope'], template: t.template })
    expect(started.started.sort()).toEqual([...core.refs].sort())
    expect(started.skipped).toEqual(['employment@1:nope'])
    const runs = await Promise.all(core.refs.map((r) => runOf(r)))
    const closed = await hr.action<{ closed: string[] }>('closeRuns', { runs: runs.map((r) => r!.id), reason: 'Moved to the new exit template' })
    expect(closed.closed).toHaveLength(2)
    const second = await hr.collection('runs').get(runs[1]!.id)
    expect(second).toMatchObject({ state: 'closed' })
    expect(second?.person ?? null).toBeNull()
  })

  it('[S26] on the person tab HR sees the employments with an exit and no run, and starts one there', async () => {
    const core = await hrCore([{ exit: day(40), country: 'NL' }])
    const t = await exitTemplate({ legalEntity: core.nl })
    const before = await hr.action<{ items: Detail[]; startable: { ref: string; exitDate: string }[] }>('runsOf', { employee: core.leavers[0]! })
    expect(before.startable).toEqual([{ ref: core.refs[0], exitDate: day(40) }])
    expect((await as('manager').action<{ startable: unknown[] }>('runsOf', { employee: core.leavers[0]! })).startable).toEqual([])
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.template })
    const after = await hr.action<{ items: Detail[]; startable: unknown[] }>('runsOf', { employee: core.leavers[0]! })
    expect(after.items).toHaveLength(1)
    expect(after.startable).toEqual([])
  })

  it('[S27] only HR records the day of the notice; steps counted from it get their due day, and lose it when it is removed', async () => {
    const core = await hrCore([{ exit: day(60) }])
    const t = await exitTemplate({ legalEntity: core.de })
    const sue = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Three weeks passed')), items: [{ key: 'checked', type: 'checkbox', label: all('No claim filed'), required: true }] })).id
    const tpl = await hr.collection('templates').get(t.template)
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'sue', step: sue, responsible: [{ role: 'hr' }], deadline: { anchor: 'notice', offset: 3, unit: 'weeks' } }] })
    await core.employments.raise('leaving', core.refs[0]!)
    await settle()
    const run = (await runOf(core.refs[0]!))!
    expect(stepByKey(await detail(run.id), 'sue').due).toBeNull()
    await expect(as('manager').action('setNotice', { run: run.id, on: day(-1) })).rejects.toMatchObject({ status: 403 })
    await hr.action('setNotice', { run: run.id, on: day(-1) })
    const d = await detail(run.id)
    expect(d.run.noticeOn).toBe(day(-1))
    expect(stepByKey(d, 'sue').due).toBe(day(20))
    await hr.action('setNotice', { run: run.id, on: null })
    expect(stepByKey(await detail(run.id), 'sue').due).toBeNull()
  })

  it('[S28] after the exit the leaver’s open steps go back to HR, and the run goes on', async () => {
    const core = await hrCore([{ exit: day(-1) }])
    const t = await exitTemplate({ legalEntity: core.de })
    const keys = (await hr.action<{ id: string }>('saveStep', { kind: 'general', name: all(unique('Address for the papers')), items: [{ key: 'done', type: 'checkbox', label: all('Given'), required: true }] })).id
    const tpl = await hr.collection('templates').get(t.template)
    await hr.action('saveTemplate', { id: t.template, name: tpl!.name, rules: tpl!.rules, steps: [...(tpl!.steps as unknown[]), { key: 'address', step: keys, responsible: [{ role: 'person' }], deadline: { anchor: 'exit', offset: 7, unit: 'days' } }] })
    await hr.action('startOffboarding', { employment: core.refs[0]!, template: t.template })
    const run = (await runOf(core.refs[0]!))!
    await hr.action('releaseRun', { run: run.id })
    await core.employments.raise('left', core.refs[0]!)
    await settle()
    const step = stepByKey(await detail(run.id), 'address')
    expect(step.people).not.toContain(people.employee.id)
    expect(step.people).toContain(people.admin.id)
    expect(await hr.collection('runs').get(run.id)).toMatchObject({ state: 'open' })
  })
})
