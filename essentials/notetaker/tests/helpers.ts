import { createTestClient, fakeHolder, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import type { FakeHolder, MeetingOccurrence } from '@openbase/app-sdk'
import app from '../openbase.app'

export const people = TEST_PEOPLE
export const admin = createTestClient(app, { as: 'admin' })
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })

let seq = 0
export const unique = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++seq}`

export type Failure = { status?: number; code?: string; message?: string }

export async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

export async function settle(): Promise<void> {
  let open = 0
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await admin.triggers.settle()
    if (res.settled) return
    open = res.open
  }
  throw new Error(`${open} trigger run(s) still open`)
}

export type FakeMeetingRecord = {
  id?: string
  title: string
  host: string
  readable?: boolean
}

export async function fakeMeet(records: FakeMeetingRecord[], answers: FakeHolder['answers'] = {}) {
  return fakeHolder('meeting@1', { name: 'Fake Meet', records, answers }, admin)
}

export function makeOccurrence(overrides: Partial<MeetingOccurrence> & { session: string; capture: string | null }): MeetingOccurrence {
  const startedAt = overrides.startedAt ?? '2026-12-10T10:00:00.000Z'
  const endedAt = overrides.endedAt === undefined ? '2026-12-10T10:30:00.000Z' : overrides.endedAt
  return {
    session: overrides.session,
    capture: overrides.capture,
    status: overrides.status ?? 'ended',
    startedAt,
    endedAt,
    participants: overrides.participants ?? [
      { identity: `member:${people.manager.id}`, kind: 'member', id: people.manager.id, name: people.manager.name },
      { identity: `member:${people.employee.id}`, kind: 'member', id: people.employee.id, name: people.employee.name },
      { identity: 'guest:g-1', kind: 'guest', id: null, name: 'External Guest' },
    ],
    transcript: overrides.transcript ?? { status: 'done', partial: false },
    passages: overrides.passages ?? [
      {
        start: 5,
        end: 14,
        speaker: { identity: `member:${people.manager.id}`, kind: 'member', id: people.manager.id, name: people.manager.name },
        source: 'microphone',
        text: 'We decided to launch the beta on Friday.',
      },
      {
        start: 16,
        end: 28,
        speaker: { identity: `member:${people.employee.id}`, kind: 'member', id: people.employee.id, name: people.employee.name },
        source: 'microphone',
        text: 'I will prepare the release checklist by 2026-12-15.',
      },
      {
        start: 30,
        end: 40,
        speaker: { identity: 'guest:g-1', kind: 'guest', id: null, name: 'External Guest' },
        source: 'microphone',
        text: 'I will share our feedback after testing.',
      },
      {
        start: 45,
        end: 55,
        speaker: { identity: 'media:slides', kind: 'media', id: null, name: 'Demo video' },
        source: 'screen_share_audio',
        text: 'Product walkthrough audio clip.',
      },
    ],
    next: overrides.next ?? null,
  }
}
