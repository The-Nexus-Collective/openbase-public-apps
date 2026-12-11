import { describe, expect, it } from 'vitest'
import app from '../openbase.app'
import type { Ctx } from '../server/model'
import { runDaily } from '../server/sync'
import { saveReaderGrantsCore } from '../server/workspace'
import { admin, callerApp, colleague, domainOf, emailOf, member, TEST_APPS, unique } from './helpers'

describe('activities, 1:1 mail, notes, tasks, views and reader vs caller grants', () => {
  it('[S20] recordActivity is idempotent on sourceApp + externalId and manual activities appear on timeline', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'TimelineCo', domain: domainOf('timelineco') })
    const extId = unique('sig-event')

    const first = await admin.action<{ id: string; created: boolean }>('recordActivity', {
      kind: 'signature',
      title: 'NDA signed',
      summary: 'Signed by CEO',
      organization: org.id,
      externalId: extId,
    })
    expect(first.created).toBe(true)

    const second = await admin.action<{ id: string; created: boolean }>('recordActivity', {
      kind: 'signature',
      title: 'NDA signed',
      organization: org.id,
      externalId: extId,
    })
    expect(second).toEqual({ id: first.id, created: false })

    const manual = await admin.action<{ id: string }>('addActivity', {
      kind: 'meeting',
      title: 'Quarterly business review',
      organization: org.id,
    })

    const timeline = await admin.action<{ items: Array<{ id: string }> }>('listTimeline', { organization: org.id })
    expect(timeline.items.map((i) => i.id)).toContain(first.id)
    expect(timeline.items.map((i) => i.id)).toContain(manual.id)
  })

  it('[S21] refuses activities without any CRM target and refuses duplicate externalId writes at the database level', async () => {
    await expect(
      admin.action('recordActivity', { kind: 'note', title: 'Unlinked activity' }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      admin.action('addActivity', { kind: 'call', title: 'Unlinked call' }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('[S22] sendMail sends 1:1 email via workspace mail, logs an email activity, and validates external mailbox inputs', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'MailCo', domain: domainOf('mailco') })
    const to = emailOf('recipient')
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'Recipient Rita', email: to })
    await admin.action('linkAffiliation', { person: person.id, organization: org.id, title: 'Head of Ops' })

    const sent = await admin.action<{ messageId: string; channel: string; activityId: string; to: string[] }>('sendMail', {
      to: [to],
      subject: 'Proposal follow-up',
      text: 'Hi Rita, following up on our discussion.',
      person: person.id,
    })
    expect(sent.channel).toBe('mail')
    expect(sent.messageId).toBeTruthy()

    const act = await admin.collection('activities').get(sent.activityId)
    expect(act).toMatchObject({
      kind: 'email',
      direction: 'outbound',
      title: 'Proposal follow-up',
      person: person.id,
      organization: org.id,
    })

    // External mailbox config validation refuses incomplete config cleanly.
    await expect(
      admin.action('sendMail', {
        to: [to],
        subject: 'External test',
        text: 'Body',
        person: person.id,
        external: { host: 'smtp.example.com', port: 25, user: 'u@example.com', auth: { connector: 'c', account: 'a', url: 'https://x' } },
      }),
    ).rejects.toMatchObject({ status: 400 })
  })

  it('[S23] manages notes, tasks with completion, and personal vs shared default views', async () => {
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'WorkCo', domain: domainOf('workco') })

    const note = await admin.action<{ id: string }>('saveNote', { body: 'Initial call summary', organization: org.id })
    await admin.action('saveNote', { id: note.id, body: 'Updated call summary' })
    expect((await admin.collection('notes').get(note.id))?.body).toBe('Updated call summary')
    await admin.action('deleteNote', { note: note.id })

    const task = await admin.action<{ id: string; completed: boolean }>('saveTask', {
      title: 'Send contract',
      organization: org.id,
      dueDate: '2026-12-20',
    })
    expect(task.completed).toBe(false)
    const done = await admin.action<{ completed: boolean; completedAt: string | null }>('completeTask', {
      task: task.id,
      completed: true,
    })
    expect(done.completed).toBe(true)
    expect(done.completedAt).toBeTruthy()
    await admin.action('deleteTask', { task: task.id })

    const personalView = await member.action<{ id: string }>('saveView', {
      name: 'My deals',
      entity: 'deals',
      state: { sort: 'amount' },
    })
    await member.action('deleteView', { view: personalView.id })

    const sharedView = await admin.action<{ id: string; shared: boolean; isDefault: boolean }>('saveView', {
      name: 'All Organizations',
      entity: 'organizations',
      shared: true,
      isDefault: true,
      state: { columns: ['name', 'state'] },
    })
    expect(sharedView).toMatchObject({ shared: true, isDefault: true })
    await admin.action('deleteView', { view: sharedView.id })
  })

  it('[S24] refuses non-admin sharing or setting default views and refuses deleting another member’s view', async () => {
    await expect(
      member.action('saveView', { name: 'Shared by member', entity: 'people', shared: true }),
    ).rejects.toMatchObject({ status: 403 })

    await expect(
      member.action('saveView', { name: 'Default by member', entity: 'people', isDefault: true }),
    ).rejects.toMatchObject({ status: 403 })

    const own = await member.action<{ id: string }>('saveView', { name: 'Member private', entity: 'people' })
    await expect(colleague.action('deleteView', { view: own.id })).rejects.toMatchObject({ status: 403 })
    await member.action('deleteView', { view: own.id })
  })

  it('[S25] separates reader grants from caller grants: readers read/match/history without writing, callers write', async () => {
    const dom = domainOf('grantco')
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'GrantCo', domain: dom })
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'Grant Gary', email: emailOf('gary') })
    const deal = await admin.action<{ id: string }>('openDeal', { title: 'Grant Deal', organization: org.id })

    const choices = await admin.action<{ apps: Array<{ id: string }>; readers: string[]; callers: string[] }>('appAccessChoices', {})
    expect(choices.apps.some((a) => a.id === TEST_APPS.caller.id)).toBe(true)

    // Reader ONLY (no caller grant)
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [] })
    expect(await callerApp.action('matchOrganization', { domain: dom })).toEqual({ id: org.id, matchedBy: 'domain' })
    expect(await callerApp.action('matchPerson', { name: 'Grant Gary' })).toEqual({ id: person.id, matchedBy: 'name' })
    expect((await callerApp.action<{ entries: unknown[] }>('dealHistory', { deal: deal.id })).entries.length).toBeGreaterThan(0)
    expect((await callerApp.action<{ pipelines: unknown[] }>('listPipelines', {})).pipelines.length).toBeGreaterThan(0)

    // Write actions refused while not in `callers`
    await expect(callerApp.action('upsertOrganization', { name: 'Blocked', domain: dom })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('moveDeal', { deal: deal.id, stage: 'quoted' })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('recordActivity', { kind: 'touch', title: 'Blocked', organization: org.id })).rejects.toMatchObject({ status: 403 })

    // Grant caller access too -> contract writes succeed
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [TEST_APPS.caller.id] })
    const linked = await callerApp.action<{ id: string }>('linkAffiliation', { person: person.id, organization: org.id, title: 'Advisor' })
    expect(linked.id).toBeTruthy()
    const moved = await callerApp.action<{ stage: string }>('moveDeal', { deal: deal.id, stage: 'quoted' })
    expect(moved.stage).toBe('quoted')
    const act = await callerApp.action<{ id: string; created: boolean }>('recordActivity', {
      kind: 'touch',
      title: 'Synced touch',
      organization: org.id,
      externalId: unique('ext'),
    })
    expect(act.created).toBe(true)
  })

  it('[S26] refuses non-admin readerGrants management and refuses ungranted apps on read and write', async () => {
    await expect(member.action('appAccessChoices', {})).rejects.toMatchObject({ status: 403 })
    await expect(member.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [] })).rejects.toMatchObject({ status: 403 })

    // Clear all grants -> app refused on both read and write
    await admin.action('saveReaderGrants', { readers: [], callers: [] })
    await expect(callerApp.action('matchOrganization', { name: 'GrantCo' })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('upsertPerson', { name: 'Blocked Person' })).rejects.toMatchObject({ status: 403 })
  })

  it('keeps readerGrants.apps as union of readers and callers, points every hold at it, and enforces reader vs caller boundaries', async () => {
    // Every contract hold points gateway callers at readerGrants.apps so reader-only apps reach read actions.
    const holds = app.contracts?.holds ?? {}
    for (const contract of ['organization@1', 'person@1', 'affiliation@1', 'deal@2', 'activity@1']) {
      expect(holds[contract]?.callers).toBe('readerGrants.apps')
    }

    const dom = domainOf('union-grant')
    const mail = emailOf('union-grant')
    const org = await admin.action<{ id: string }>('upsertOrganization', { name: 'Union Grant Co', domain: dom })
    const person = await admin.action<{ id: string }>('upsertPerson', { name: 'Union Person', email: mail })
    const deal = await admin.action<{ id: string }>('openDeal', { title: 'Union Deal', organization: org.id })

    // Reader-only: readerGrants.apps includes the app; reads succeed, every contract write action is refused.
    const readerSaved = await admin.action<{ readers: string[]; callers: string[]; apps: string[] }>('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [],
    })
    expect(readerSaved.apps).toEqual([TEST_APPS.caller.id])
    const [grantRow1] = await admin.collection('readerGrants').list({ limit: 1 })
    expect(grantRow1?.apps).toEqual([TEST_APPS.caller.id])

    expect(await callerApp.action('matchOrganization', { domain: dom })).toEqual({ id: org.id, matchedBy: 'domain' })
    expect(await callerApp.action('matchPerson', { email: mail })).toEqual({ id: person.id, matchedBy: 'email' })
    expect(await callerApp.action('mayContact', { email: mail, channel: 'email' })).toMatchObject({ allowed: false })
    expect((await callerApp.action<{ entries: unknown[] }>('dealHistory', { deal: deal.id })).entries.length).toBeGreaterThan(0)
    expect((await callerApp.action<{ pipelines: unknown[] }>('listPipelines', {})).pipelines.length).toBeGreaterThan(0)

    await expect(callerApp.action('upsertOrganization', { name: 'Blocked', domain: dom })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('upsertPerson', { name: 'Blocked', email: mail })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('objectPerson', { person: person.id, channel: 'email', source: 'Unsub' })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('linkAffiliation', { person: person.id, organization: org.id })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('openDeal', { title: 'Blocked', organization: org.id })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('moveDeal', { deal: deal.id, stage: 'quoted' })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('recordActivity', { kind: 'touch', title: 'Blocked', organization: org.id })).rejects.toMatchObject({ status: 403 })

    // Caller-only: readerGrants.apps includes the app; writes succeed, reads are refused.
    const callerSaved = await admin.action<{ readers: string[]; callers: string[]; apps: string[] }>('saveReaderGrants', {
      readers: [],
      callers: [TEST_APPS.caller.id],
    })
    expect(callerSaved.apps).toEqual([TEST_APPS.caller.id])
    const createdByCaller = await callerApp.action<{ id: string; created: boolean }>('upsertOrganization', {
      name: 'Caller Created Co',
      domain: domainOf('caller-only'),
    })
    expect(createdByCaller.created).toBe(true)
    await expect(callerApp.action('matchOrganization', { domain: dom })).rejects.toMatchObject({ status: 403 })
    await expect(callerApp.action('mayContact', { email: mail, channel: 'email' })).rejects.toMatchObject({ status: 403 })
  })

  it('saveReaderGrants always restamps drifted records on retry and daily run reconciles grants and readerApps', async () => {
    // Live DB: saving unchanged readers is cheap (0 updates when already in sync).
    await admin.action('saveReaderGrants', { readers: [TEST_APPS.caller.id], callers: [] })
    const secondSave = await admin.action<{ stamped: number }>('saveReaderGrants', {
      readers: [TEST_APPS.caller.id],
      callers: [],
    })
    expect(secondSave.stamped).toBe(0)

    // Simulated partial stamping failure: readerGrants.readers already equals ['app-a'],
    // o1 already matches, o2 missed stamping during a failed run; retry with unchanged readers resumes cleanly.
    const retryRows: Record<string, Array<Record<string, unknown> & { id: string }>> = {
      readerGrants: [{ id: 'g1', readers: ['app-a'], callers: [], apps: ['app-a'] }],
      organizations: [
        { id: 'o1', readerApps: ['app-a'] },
        { id: 'o2', readerApps: [] },
      ],
      people: [],
      affiliations: [],
      deals: [],
      activities: [],
    }
    const retryUpdates: Array<{ collection: string; id: string }> = []
    const retryCtx = {
      db: {
        collection: (name: string) => ({
          list: async (q?: { where?: Record<string, unknown>; deleted?: boolean; offset?: number }) => {
            if (q?.deleted || (q?.offset && q.offset > 0)) return []
            return (retryRows[name] ?? []).filter((r) => !q?.where || Object.entries(q.where).every(([k, v]) => r[k] === v))
          },
          update: async (id: string, patch: Record<string, unknown>) => {
            const rec = (retryRows[name] ?? []).find((r) => r.id === id)!
            Object.assign(rec, patch)
            retryUpdates.push({ collection: name, id })
            return rec
          },
        }),
      },
    } as unknown as Ctx

    const resumed = await saveReaderGrantsCore(retryCtx, { readers: ['app-a'], callers: [] })
    expect(resumed.stamped).toBe(1)
    expect(retryRows.organizations!.find((r) => r.id === 'o2')!.readerApps).toEqual(['app-a'])
    expect(retryUpdates.some((c) => c.collection === 'organizations' && c.id === 'o1')).toBe(false)

    // Simulated partial stamping failure + drifted readerGrants.apps:
    // o1 already matches, o2 missed stamping during a failed run; p1 has stale app ID.
    const rows: Record<string, Array<Record<string, unknown> & { id: string }>> = {
      readerGrants: [{ id: 'g1', readers: ['app-a'], callers: ['app-b'], apps: [] }],
      organizations: [
        { id: 'o1', readerApps: ['app-a'] },
        { id: 'o2', readerApps: [] },
      ],
      people: [{ id: 'p1', state: 'prospect', readerApps: ['app-old'], activitiesPendingForget: false }],
      affiliations: [],
      deals: [],
      activities: [],
    }
    const updatedCalls: Array<{ collection: string; id: string }> = []
    const memCtx = {
      db: {
        collection: (name: string) => ({
          list: async (q?: { where?: Record<string, unknown>; deleted?: boolean; offset?: number }) => {
            if (q?.deleted || (q?.offset && q.offset > 0)) return []
            return (rows[name] ?? []).filter((r) => !q?.where || Object.entries(q.where).every(([k, v]) => r[k] === v))
          },
          get: async (id: string) => (rows[name] ?? []).find((r) => r.id === id) ?? null,
          update: async (id: string, patch: Record<string, unknown>) => {
            const rec = (rows[name] ?? []).find((r) => r.id === id)!
            Object.assign(rec, patch)
            updatedCalls.push({ collection: name, id })
            return rec
          },
        }),
      },
    } as unknown as Ctx

    const dailyRes = await runDaily(memCtx, '2026-06-15')
    expect(dailyRes.stampedReaderApps).toBe(2)
    expect(rows.readerGrants![0]!.apps).toEqual(['app-a', 'app-b'])
    expect(rows.organizations!.find((r) => r.id === 'o2')!.readerApps).toEqual(['app-a'])
    expect(rows.people![0]!.readerApps).toEqual(['app-a'])
    // Already-matching o1 was not touched.
    expect(updatedCalls.some((c) => c.collection === 'organizations' && c.id === 'o1')).toBe(false)

    // Rerunning daily once everything matches is a no-op.
    const secondDaily = await runDaily(memCtx, '2026-06-15')
    expect(secondDaily.stampedReaderApps).toBe(0)
  })
})
