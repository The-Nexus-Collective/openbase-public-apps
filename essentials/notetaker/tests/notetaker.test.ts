import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { MeetingPanel, NoteSummary, NoteView, Settings, SettingsView, ShareOptions, TakeNotesResult } from '../shared/notes'
import { admin, as, failure, fakeMeet, makeOccurrence, people, settle, unique } from './helpers'

const host = as('manager')
const participant = as('employee')
const secondParticipant = as('colleague')
const outsider = as('member')

afterAll(async () => {
  await admin.fakeHolders.remove('meeting@1').catch(() => null)
})

describe('Notetaker settings and permissions', () => {
  it('[S1] workspace admin saves settings and members read them with isAdmin flag', async () => {
    const initial = await host.action<SettingsView>('settings')
    expect(initial).toEqual({ mode: 'off', limit: 'host', instruction: '', isAdmin: false, access: 'unknown' })

    const saved = await admin.action<Settings>('saveSettings', {
      mode: 'optIn',
      limit: 'participants',
      instruction: 'Keep summaries crisp.',
    })
    expect(saved).toEqual({ mode: 'optIn', limit: 'participants', instruction: 'Keep summaries crisp.' })
    await settle()

    const adminView = await admin.action<SettingsView>('settings')
    expect(adminView).toEqual({ mode: 'optIn', limit: 'participants', instruction: 'Keep summaries crisp.', isAdmin: true, access: 'unknown' })

    const memberView = await host.action<SettingsView>('settings')
    expect(memberView).toEqual({ mode: 'optIn', limit: 'participants', instruction: 'Keep summaries crisp.', isAdmin: false, access: 'unknown' })
  })

  it('[S2] non-admin workspace member cannot save settings', async () => {
    const err = await failure(host.action('saveSettings', { mode: 'always', limit: 'workspace', instruction: '' }))
    expect(err.code).toBe('forbidden')
  })
})

describe('Capture lifecycle: always-on, opt-out and opt-in', () => {
  it('[S3] always-on started triggers capture and respects host opt-out for that session', async () => {
    await admin.action('saveSettings', { mode: 'always', limit: 'host', instruction: '' })
    await settle()

    const sessionId = unique('sess')
    const captureId = unique('cap')
    const meet = await fakeMeet(
      [{ title: 'Weekly Sync', host: people.manager.id }],
      {
        capture: { result: { status: 'started', session: sessionId, capture: captureId } },
      },
    )
    const ref = meet.refs[0]!

    await meet.raise('started', ref)
    await settle()

    const callsAfterStart = await meet.calls()
    expect(callsAfterStart.some((c) => c.action === 'capture' && c.input.on === true)).toBe(true)

    const panelLive = await host.action<MeetingPanel>('panel', { meeting: ref })
    expect(panelLive.live).toBe(true)
    expect(panelLive.isHost).toBe(true)
    expect(panelLive.capturing).toBe(true)
    expect(panelLive.optedOut).toBe(false)
    expect(panelLive.notes.length).toBe(1)
    expect(panelLive.notes[0]!.status).toBe('waiting')

    // Host switches notes off for this session.
    const meetStop = await fakeMeet(
      [{ id: ref.slice(ref.lastIndexOf(':') + 1), title: 'Weekly Sync', host: people.manager.id }],
      {
        capture: { result: { status: 'stopped', session: sessionId, capture: captureId } },
      },
    )
    const stopped = await host.action<TakeNotesResult>('takeNotes', { meeting: ref, on: false })
    expect(stopped).toEqual({ status: 'stopped' })

    const panelOptOut = await host.action<MeetingPanel>('panel', { meeting: ref })
    expect(panelOptOut.capturing).toBe(false)
    expect(panelOptOut.optedOut).toBe(true)

    // Reconnect raises `started` again: opt-out must prevent a new capture call.
    await meetStop.raise('started', ref)
    await settle()

    const callsAfterReconnect = await meetStop.calls()
    expect(callsAfterReconnect.filter((c) => c.action === 'capture' && c.input.on === true)).toEqual([])
  })

  it('[S4] takeNotes is refused when workspace mode is off', async () => {
    await admin.action('saveSettings', { mode: 'off', limit: 'host', instruction: '' })
    await settle()

    const meet = await fakeMeet(
      [{ title: 'Disabled Call', host: people.manager.id }],
      { capture: { result: { status: 'started', session: unique('sess'), capture: unique('cap') } } },
    )
    const err = await failure(host.action('takeNotes', { meeting: meet.refs[0]!, on: true }))
    expect(err.code).toBe('forbidden')
  })

  it('[S5] optIn lets host call takeNotes as themselves and creates a host-owned waiting note', async () => {
    await admin.action('saveSettings', { mode: 'optIn', limit: 'host', instruction: '' })
    await settle()

    const sessionId = unique('sess')
    const captureId = unique('cap')
    const meet = await fakeMeet(
      [{ title: 'Opt-in Call', host: people.manager.id }],
      { capture: { result: { status: 'started', session: sessionId, capture: captureId } } },
    )
    const ref = meet.refs[0]!

    // In optIn mode, `started` must not start capture automatically.
    await meet.raise('started', ref)
    await settle()
    expect((await meet.calls()).filter((c) => c.action === 'capture')).toEqual([])

    // Host starts notes manually.
    const started = await host.action<TakeNotesResult>('takeNotes', { meeting: ref, on: true })
    expect(started).toEqual({ status: 'started' })

    const panelState = await host.action<MeetingPanel>('panel', { meeting: ref })
    expect(panelState.capturing).toBe(true)
    expect(panelState.notes.length).toBe(1)
    expect(panelState.notes[0]!.status).toBe('waiting')
    expect(panelState.notes[0]!.isHost).toBe(true)
  })
})

describe('Participant starts', () => {
  it('[S16] a participant starts notes for the host without gaining access', async () => {
    await admin.action('saveSettings', { mode: 'participants', limit: 'host', instruction: '' })
    const session = unique('sess')
    const meet = await fakeMeet([{ title: 'Participant start', host: people.manager.id }], {
      participantSession: { result: { status: 'ready', session } },
      capture: { result: { status: 'started', session, capture: unique('cap') } },
    })
    const meeting = meet.refs[0]!
    await meet.raise('started', meeting)
    await settle()
    expect((await meet.calls()).filter((c) => c.action === 'capture')).toEqual([])
    expect(await participant.action('takeNotes', { meeting, on: true })).toEqual({ status: 'pending' })
    await settle()
    const calls = await meet.calls()
    expect(calls.find((c) => c.action === 'capture')?.input).toMatchObject({ on: true, session, participant: people.employee.id })
    const owner = await host.action<MeetingPanel>('panel', { meeting })
    expect(owner.capturing).toBe(true)
    expect(owner.notes).toMatchObject([{ isHost: true, status: 'waiting' }])
    const viewer = await participant.action<MeetingPanel>('panel', { meeting })
    expect(viewer.capturing).toBe(true)
    expect(viewer.notes).toEqual([])
  })

  it('does not queue capture when Meet refuses participation', async () => {
    await admin.action('saveSettings', { mode: 'participants', limit: 'host', instruction: '' })
    await settle()
    const meet = await fakeMeet([{ title: 'Absent', host: people.manager.id }], {
      participantSession: { result: { status: 'refused', session: null } },
    })
    expect(await participant.action('takeNotes', { meeting: meet.refs[0]!, on: true })).toEqual({ status: 'refused' })
    await settle()
    expect((await meet.calls()).map((c) => c.action)).toEqual(['participantSession'])
  })

  it('does not fall back to unguarded capture with an older meeting app', async () => {
    await admin.action('saveSettings', { mode: 'participants', limit: 'host', instruction: '' })
    const meet = await fakeMeet([{ title: 'No presence check', host: people.manager.id }])
    expect(await participant.action('takeNotes', { meeting: meet.refs[0]!, on: true })).toEqual({ status: 'refused' })
    await settle()
    expect((await meet.calls()).filter((call) => call.action === 'capture')).toEqual([])
  })

  it('refuses participant stops without asking Meet to stop', async () => {
    await admin.action('saveSettings', { mode: 'participants', limit: 'host', instruction: '' })
    await settle()
    const meet = await fakeMeet([{ title: 'Host control', host: people.manager.id }])
    expect(await participant.action('takeNotes', { meeting: meet.refs[0]!, on: false })).toEqual({ status: 'refused' })
    expect(await meet.calls()).toEqual([])
  })
})

describe('Polling, generation, access isolation, editing, regeneration and sharing', () => {
  let sharedNoteId = ''
  let sharedMeetingRef = ''
  let participantActionId = ''
  let hostActionId = ''

  beforeAll(async () => {
    await admin.action('saveSettings', { mode: 'always', limit: 'participants', instruction: '' })
    const sessionId = unique('sess')
    const captureId = unique('cap')
    const meet = await fakeMeet(
      [{ title: 'Product Review', host: people.manager.id }],
      {
        capture: { result: { status: 'started', session: sessionId, capture: captureId } },
        occurrence: {
          result: makeOccurrence({
            session: sessionId,
            capture: captureId,
            participants: [
              { identity: `member:${people.manager.id}`, kind: 'member', id: people.manager.id, name: people.manager.name },
              { identity: `member:${people.employee.id}`, kind: 'member', id: people.employee.id, name: people.employee.name },
              { identity: `member:${people.colleague.id}`, kind: 'member', id: people.colleague.id, name: people.colleague.name },
            ],
          }),
        },
      },
    )
    sharedMeetingRef = meet.refs[0]!
    await meet.raise('started', sharedMeetingRef)
    await settle()
    sharedNoteId = (await host.action<MeetingPanel>('panel', { meeting: sharedMeetingRef })).notes[0]!.id

    await admin.ai.script(
      [
        {
          json: {
            language: 'en',
            summary: 'Agreed to launch the beta on Friday and prepare the checklist.',
            decisions: ['Launch beta on Friday'],
            questions: [],
            actions: [
              { text: 'Prepare the release checklist', owner: people.employee.name, due: '2026-12-15' },
              { text: 'Confirm launch announcement', owner: people.manager.name, due: null },
            ],
          },
        },
      ],
      { reset: true },
    )
    await admin.triggers.fire('poll', sharedNoteId)
    await settle()

    const ready = await host.action<NoteView>('note', { id: sharedNoteId })
    participantActionId = ready.actions.find((a) => a.text === 'Prepare the release checklist')!.id
    hostActionId = ready.actions.find((a) => a.text === 'Confirm launch announcement')!.id
  })

  it('[S6] ended polls processing (reschedules) and then generates notes once occurrence is done', async () => {
    await admin.action('saveSettings', { mode: 'always', limit: 'participants', instruction: 'Include concrete owners.' })
    await settle()

    const sessionId = unique('sess')
    const captureId = unique('cap')
    const roomId = crypto.randomUUID()

    const meetProcessing = await fakeMeet(
      [{ id: roomId, title: 'Product Review', host: people.manager.id }],
      {
        capture: { result: { status: 'started', session: sessionId, capture: captureId } },
        occurrence: {
          result: makeOccurrence({
            session: sessionId,
            capture: captureId,
            transcript: { status: 'processing', partial: false },
            passages: [],
          }),
        },
      },
    )
    const ref = meetProcessing.refs[0]!

    await meetProcessing.raise('started', ref)
    await settle()

    const waitingPanel = await host.action<MeetingPanel>('panel', { meeting: ref })
    expect(waitingPanel.notes.length).toBe(1)
    const noteId = waitingPanel.notes[0]!.id

    // Meeting ends → schedules poll timer (~2 min).
    await meetProcessing.raise('ended', ref)
    await settle()

    // First poll: transcript is still `processing` → reschedules another pending poll timer.
    await admin.triggers.fire('poll', noteId)
    await settle()

    const stillWaiting = await host.action<NoteView>('note', { id: noteId })
    expect(stillWaiting.status).toBe('waiting')
    const pollRuns = await admin.triggers.runs({ trigger: 'poll' })
    expect(pollRuns.some((r) => r.status === 'pending' && r.runAt !== null)).toBe(true)

    // Occurrence now finishes with `done` and speaker-labelled passages.
    await fakeMeet(
      [{ id: roomId, title: 'Product Review', host: people.manager.id }],
      {
        occurrence: {
          result: makeOccurrence({
            session: sessionId,
            capture: captureId,
            participants: [
              { identity: `member:${people.manager.id}`, kind: 'member', id: people.manager.id, name: people.manager.name },
              { identity: `member:${people.employee.id}`, kind: 'member', id: people.employee.id, name: people.employee.name },
              { identity: `member:${people.colleague.id}`, kind: 'member', id: people.colleague.id, name: people.colleague.name },
              { identity: 'guest:g-1', kind: 'guest', id: null, name: 'External Guest' },
            ],
          }),
        },
      },
    )

    await admin.ai.script(
      [
        {
          json: {
            language: 'en',
            summary: 'Agreed to launch the beta on Friday and prepare the checklist.',
            decisions: ['Launch beta on Friday'],
            questions: ['Do we need a migration banner?'],
            actions: [
              { text: 'Prepare the release checklist', owner: people.employee.name, due: '2026-12-15' },
              { text: 'Confirm launch announcement', owner: people.manager.name, due: null },
              { text: 'Share feedback after testing', owner: 'External Guest', due: null },
            ],
          },
        },
      ],
      { reset: true },
    )

    await admin.triggers.fire('poll', noteId)
    await settle()

    const ready = await host.action<NoteView>('note', { id: noteId })
    expect(ready.status).toBe('ready')
    expect(ready.language).toBe('en')
    expect(ready.summary).toBe('Agreed to launch the beta on Friday and prepare the checklist.')
    expect(ready.decisions).toEqual(['Launch beta on Friday'])
    expect(ready.questions).toEqual(['Do we need a migration banner?'])
    expect(ready.transcript).not.toBeNull()
    expect(ready.canEdit).toBe(true)
    expect(ready.actions.length).toBe(3)

    const empItem = ready.actions.find((a) => a.text === 'Prepare the release checklist')!
    expect(empItem.owner).toEqual({ id: people.employee.id, name: people.employee.name })
    expect(empItem.due).toBe('2026-12-15')
    expect(empItem.canTick).toBe(true)

    const hostItem = ready.actions.find((a) => a.text === 'Confirm launch announcement')!
    expect(hostItem.owner).toEqual({ id: people.manager.id, name: people.manager.name })

    const guestItem = ready.actions.find((a) => a.text === 'Share feedback after testing')!
    expect(guestItem.owner).toEqual({ id: null, name: 'External Guest' })

    // Stored transcript contains formatted [HH:MM:SS] lines including media speaker labelled from its name.
    const transcriptBlob = await host.files.download(ready.transcript!.id)
    const transcriptText = await transcriptBlob.text()
    expect(transcriptText).toContain(`[00:00:05] ${people.manager.name}: We decided to launch the beta on Friday.`)
    expect(transcriptText).toContain('[00:00:45] Demo video: Product walkthrough audio clip.')

    // Host sees the note in myNotes and received notifications (ready + own action item).
    const myList = await host.action<NoteSummary[]>('myNotes')
    expect(myList.some((n) => n.id === noteId)).toBe(true)

    const hostNotifs = await host.notifications.list()
    expect(hostNotifs.items.length).toBeGreaterThanOrEqual(2)

    // Participant has NOT been shared with yet, so must NOT receive any notification.
    const participantNotifsBefore = await participant.notifications.list()
    expect(participantNotifsBefore.items.filter((n) => n.path === `/n/${noteId}`)).toEqual([])
  })

  it('[S7] notes and action items are never readable via meeting room access alone', async () => {
    await fakeMeet([{ id: sharedMeetingRef.slice(sharedMeetingRef.lastIndexOf(':') + 1), title: 'Product Review', host: people.manager.id }])
    // Participant can read the meeting in Meet (fakeHolder readable=true), yet cannot see the unshared note.
    const panelForOther = await participant.action<MeetingPanel>('panel', { meeting: sharedMeetingRef })
    expect(panelForOther.notes).toEqual([])

    const listForOther = await participant.action<NoteSummary[]>('myNotes')
    expect(listForOther.some((n) => n.id === sharedNoteId)).toBe(false)

    const noteErr = await failure(participant.action('note', { id: sharedNoteId }))
    expect(noteErr.code).toBe('not_found')

    // Direct collection reads are blocked by RLS too (both notes and inherited noteActions).
    expect(await participant.collection('notes').get(sharedNoteId)).toBeNull()
    expect(await participant.collection('noteActions').get(participantActionId)).toBeNull()

    // Even workspace admins cannot read another host's unshared note.
    expect(await admin.collection('notes').get(sharedNoteId)).toBeNull()
  })

  it('[S8] poll marks skipped/budget and 403/not_allowed accurately', async () => {
    await admin.action('saveSettings', { mode: 'always', limit: 'participants', instruction: '' })
    await settle()

    // Case 1: skipped due to budget
    const sBudget = unique('sess')
    const cBudget = unique('cap')
    const rBudget = crypto.randomUUID()
    const meetBudget = await fakeMeet(
      [{ id: rBudget, title: 'Budget Call', host: people.manager.id }],
      {
        capture: { result: { status: 'started', session: sBudget, capture: cBudget } },
        occurrence: {
          result: makeOccurrence({
            session: sBudget,
            capture: cBudget,
            transcript: { status: 'skipped', reason: 'budget', partial: false },
            passages: [],
          }),
        },
      },
    )
    await meetBudget.raise('started', meetBudget.refs[0]!)
    await settle()
    const budgetNoteId = (await host.action<MeetingPanel>('panel', { meeting: meetBudget.refs[0]! })).notes[0]!.id
    await meetBudget.raise('ended', meetBudget.refs[0]!)
    await settle()
    await admin.triggers.fire('poll', budgetNoteId)
    await settle()

    const budgetNote = await host.action<NoteView>('note', { id: budgetNoteId })
    expect(budgetNote.status).toBe('skipped')
    expect(budgetNote.reason).toBe('budget')

    // Case 2: occurrence returns 403 forbidden → failed / not_allowed
    const sForbid = unique('sess')
    const cForbid = unique('cap')
    const rForbid = crypto.randomUUID()
    const meetForbid = await fakeMeet(
      [{ id: rForbid, title: 'Revoked Call', host: people.manager.id }],
      {
        capture: { result: { status: 'started', session: sForbid, capture: cForbid } },
        occurrence: { error: { status: 403, message: 'App not allowed to read this capture' } },
      },
    )
    await meetForbid.raise('started', meetForbid.refs[0]!)
    await settle()
    const forbidNoteId = (await host.action<MeetingPanel>('panel', { meeting: meetForbid.refs[0]! })).notes[0]!.id
    await meetForbid.raise('ended', meetForbid.refs[0]!)
    await settle()
    await admin.triggers.fire('poll', forbidNoteId)
    await settle()

    const forbidNote = await host.action<NoteView>('note', { id: forbidNoteId })
    expect(forbidNote.status).toBe('failed')
    expect(forbidNote.reason).toBe('not_allowed')
  })

  it('[S13] sharing within limit notifies and mails once per person, and tightening limit removes viewers', async () => {
    await admin.action('saveSettings', { mode: 'always', limit: 'participants', instruction: '' })
    await settle()

    const options = await host.action<ShareOptions>('shareOptions', { id: sharedNoteId })
    expect(options.limit).toBe('participants')
    expect(options.candidates.map((c) => c.id).sort()).toEqual([people.colleague.id, people.employee.id].sort())

    // Share with both participants.
    const shared = await host.action<NoteView>('share', {
      id: sharedNoteId,
      people: [people.employee.id, people.colleague.id],
    })
    expect(shared.viewers.map((v) => v.id).sort()).toEqual([people.colleague.id, people.employee.id].sort())

    // Employee can now read the note and received both the shared notice (in pl!) and their action-item notice.
    const empNote = await participant.action<NoteView>('note', { id: sharedNoteId })
    expect(empNote.canEdit).toBe(false)
    expect(empNote.actions.find((a) => a.id === participantActionId)?.canTick).toBe(true)
    expect(empNote.actions.find((a) => a.id === hostActionId)?.canTick).toBe(false)

    const empNotifs = await participant.notifications.list()
    const noteNotifs = empNotifs.items.filter((n) => n.path === `/n/${sharedNoteId}`)
    expect(noteNotifs.length).toBe(2)
    // Test Employee speaks Polish (`pl`).
    expect(noteNotifs.some((n) => n.title.includes('Udostępniono notatki'))).toBe(true)
    expect(noteNotifs.some((n) => n.title.includes('1 nowe zadanie'))).toBe(true)

    // Recap sent tracking includes host + both viewers once each.
    const rawNote = (await host.collection('notes').get(sharedNoteId)) as unknown as { recapSent?: string[] }
    expect((rawNote.recapSent ?? []).sort()).toEqual([people.colleague.id, people.employee.id, people.manager.id].sort())

    // Unsharing and re-sharing does not duplicate recapSent.
    await host.action<NoteView>('share', { id: sharedNoteId, people: [people.colleague.id] })
    await host.action<NoteView>('share', { id: sharedNoteId, people: [people.employee.id, people.colleague.id] })
    const rawNoteAgain = (await host.collection('notes').get(sharedNoteId)) as unknown as { recapSent?: string[] }
    expect(rawNoteAgain.recapSent?.length).toBe(3)
  })

  it('[S14] sharing beyond the workspace limit is refused', async () => {
    await admin.action('saveSettings', { mode: 'always', limit: 'participants', instruction: '' })
    await settle()

    // `member` was not in the call participants.
    const err = await failure(host.action('share', { id: sharedNoteId, people: [people.member.id] }))
    expect(err.code).toBe('forbidden')
    expect(await outsider.collection('notes').get(sharedNoteId)).toBeNull()
  })

  it('[S10] non-host viewer cannot edit, regenerate, read shareOptions or share', async () => {
    await host.action('share', { id: sharedNoteId, people: [people.employee.id, people.colleague.id] })
    expect((await failure(participant.action('editNote', { id: sharedNoteId, summary: 'Hijack' }))).code).toBe('forbidden')
    expect((await failure(participant.action('regenerate', { id: sharedNoteId, instruction: 'Shorter' }))).code).toBe('forbidden')
    expect((await failure(participant.action('shareOptions', { id: sharedNoteId }))).code).toBe('forbidden')
    expect((await failure(participant.action('share', { id: sharedNoteId, people: [] }))).code).toBe('forbidden')
  })

  it('[S11] action item owner can tick their own action item', async () => {
    await host.action('share', { id: sharedNoteId, people: [people.employee.id, people.colleague.id] })
    const ticked = await participant.action<{ id: string; done: boolean }>('tickAction', { id: participantActionId, done: true })
    expect(ticked).toEqual({ id: participantActionId, done: true })

    const updated = await participant.action<NoteView>('note', { id: sharedNoteId })
    expect(updated.actions.find((a) => a.id === participantActionId)?.done).toBe(true)
  })

  it('[S12] viewer who is neither host nor action owner cannot tick an action item', async () => {
    await host.action('share', { id: sharedNoteId, people: [people.employee.id, people.colleague.id] })
    const err = await failure(secondParticipant.action('tickAction', { id: participantActionId, done: false }))
    expect(err.code).toBe('forbidden')
  })

  it('[S9] host edits note and regenerates from stored transcript while preserving done state on matching items', async () => {
    const edited = await host.action<NoteView>('editNote', {
      id: sharedNoteId,
      summary: 'Edited summary by host.',
      decisions: ['Launch beta on Friday', 'Publish changelog'],
      questions: ['Who writes the tweet?'],
      actions: [
        { id: participantActionId, text: 'Prepare the release checklist', owner: { id: people.employee.id, name: people.employee.name }, due: '2026-12-15', done: true },
        { text: 'Draft changelog', owner: null, due: null },
      ],
    })
    expect(edited.summary).toBe('Edited summary by host.')
    expect(edited.editedAt).not.toBeNull()
    expect(edited.actions.length).toBe(2)
    expect(edited.actions[0]!.id).toBe(participantActionId)
    expect(edited.actions[0]!.done).toBe(true)

    // Remove the fake holder completely to prove regenerate uses ONLY the stored transcript, never Meet or audio.
    await admin.fakeHolders.remove('meeting@1')

    await admin.ai.script(
      [
        {
          json: {
            language: 'en',
            summary: 'Regenerated executive summary.',
            decisions: ['Launch beta on Friday'],
            questions: [],
            actions: [
              { text: 'Prepare the release checklist', owner: people.employee.name, due: '2026-12-15' },
              { text: 'New follow-up item', owner: people.manager.name, due: null },
            ],
          },
        },
      ],
      { reset: true },
    )

    const writing = await host.action<NoteView>('regenerate', { id: sharedNoteId, instruction: 'Make it executive' })
    expect(writing.status).toBe('writing')
    await settle()

    const regenerated = await host.action<NoteView>('note', { id: sharedNoteId })
    expect(regenerated.status).toBe('ready')
    expect(regenerated.summary).toBe('Regenerated executive summary.')
    // Matching action item text preserved `done: true`!
    expect(regenerated.actions.find((a) => a.text === 'Prepare the release checklist')?.done).toBe(true)
    expect(regenerated.actions.find((a) => a.text === 'New follow-up item')?.done).toBe(false)

    // Tightening workspace limit to `host` removes existing viewers.
    await host.action('share', { id: sharedNoteId, people: [people.employee.id, people.colleague.id] })
    await admin.action('saveSettings', { mode: 'always', limit: 'host', instruction: '' })
    await settle()
    const afterTighten = await host.action<NoteView>('note', { id: sharedNoteId })
    expect(afterTighten.viewers).toEqual([])
    expect(await participant.collection('notes').get(sharedNoteId)).toBeNull()
    expect((await failure(participant.action('note', { id: sharedNoteId }))).code).toBe('not_found')
  })
})

describe('Meet permission probe', () => {
  it('[S17] records allowed when Meet answers 404 for the probe capture', async () => {
    await admin.fakeHolders.remove('meeting@1')
    await admin.action('saveSettings', { mode: 'optIn', limit: 'host', instruction: '' })
    const meet = await fakeMeet([{ title: 'Probe Allowed', host: people.manager.id }], {
      occurrence: { error: { status: 404, message: 'Capture not found' } },
    })
    expect(await host.action('checkMeetAccess', { meeting: meet.refs[0]! })).toEqual({ status: 'checking' })
    await settle()

    expect((await host.action<SettingsView>('settings')).access).toBe('allowed')
    expect((await host.action<MeetingPanel>('panel', { meeting: meet.refs[0]! })).access).toBe('allowed')
  })

  it('[S18] records denied when Meet refuses the app probe with 403', async () => {
    await admin.fakeHolders.remove('meeting@1')
    await admin.action('saveSettings', { mode: 'optIn', limit: 'host', instruction: '' })
    const meet = await fakeMeet([{ title: 'Probe Denied', host: people.manager.id }], {
      occurrence: { error: { status: 403, message: 'App not allowed' } },
    })
    expect(await host.action('checkMeetAccess')).toEqual({ status: 'checking' })
    await settle()

    expect((await host.action<SettingsView>('settings')).access).toBe('denied')
    expect((await host.action<MeetingPanel>('panel', { meeting: meet.refs[0]! })).access).toBe('denied')
  })

  it('flips a denied value to allowed after a re-check', async () => {
    await fakeMeet([{ title: 'Flip Access', host: people.manager.id }], {
      occurrence: { error: { status: 403, message: 'App not allowed' } },
    })
    await admin.action('saveSettings', { mode: 'optIn', limit: 'host', instruction: '' })
    await settle()
    expect((await host.action<SettingsView>('settings')).access).toBe('denied')

    const meet = await fakeMeet([{ title: 'Flip Access', host: people.manager.id }], {
      occurrence: { error: { status: 404, message: 'Capture not found' } },
    })
    expect(await host.action('checkMeetAccess', { meeting: meet.refs[0]! })).toEqual({ status: 'checking' })
    await settle()
    expect((await host.action<SettingsView>('settings')).access).toBe('allowed')
  })

  it('keeps the stored access value when the probe receives another error', async () => {
    await fakeMeet([{ title: 'Keep Access', host: people.manager.id }], {
      occurrence: { error: { status: 403, message: 'App not allowed' } },
    })
    await admin.action('saveSettings', { mode: 'optIn', limit: 'host', instruction: '' })
    await settle()
    expect((await host.action<SettingsView>('settings')).access).toBe('denied')

    const meet = await fakeMeet([{ title: 'Keep Access', host: people.manager.id }], {
      occurrence: { error: { status: 409, message: 'Temporary conflict' } },
    })
    expect(await host.action('checkMeetAccess', { meeting: meet.refs[0]! })).toEqual({ status: 'checking' })
    await settle()
    expect((await host.action<SettingsView>('settings')).access).toBe('denied')
  })

  it('refuses to probe a meeting the caller cannot read', async () => {
    const meet = await fakeMeet([{ title: 'Readable', host: people.manager.id }], {
      occurrence: { error: { status: 404, message: 'Capture not found' } },
    })
    await admin.action('saveSettings', { mode: 'optIn', limit: 'host', instruction: '' })
    await settle()
    const before = (await meet.calls()).length
    await expect(host.action('checkMeetAccess', { meeting: `${meet.refs[0]!.slice(0, -4)}0000` })).rejects.toThrow()
    await settle()
    expect((await meet.calls()).length).toBe(before)
  })

  it('returns unknown when no meeting is available to probe', async () => {
    const meet = await fakeMeet([])
    await admin.action('saveSettings', { mode: 'optIn', limit: 'host', instruction: '' })
    expect(await host.action('checkMeetAccess')).toEqual({ status: 'unknown' })
    await settle()
    expect(await meet.calls()).toEqual([])
  })

  it('queues nothing when mode is off', async () => {
    const meet = await fakeMeet([{ title: 'Off Mode', host: people.manager.id }], {
      occurrence: { error: { status: 404, message: 'Capture not found' } },
    })
    await admin.action('saveSettings', { mode: 'off', limit: 'host', instruction: '' })
    await settle()
    expect(await meet.calls()).toEqual([])

    expect(await host.action('checkMeetAccess', { meeting: meet.refs[0]! })).toEqual({ status: 'unknown' })
    await settle()
    expect(await meet.calls()).toEqual([])
  })
})
