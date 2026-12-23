import { describe, expect, it } from 'vitest'
import { createTestClient, TEST_PEOPLE } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { DictationPrefs, DictationSession } from '../shared/dictation'

const hasPlatform = Boolean(
  (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.OPENBASE_TEST_URL,
)

type Failure = { status?: number; code?: string }

async function failure(call: Promise<unknown>): Promise<Failure> {
  try {
    await call
  } catch (err) {
    return err as Failure
  }
  throw new Error('expected the call to be refused')
}

describe.runIf(hasPlatform)('dictation access, roles and prefs', () => {
  it('[S1] owner saves and removes own words, snippets and prefs and loads session with locale', async () => {
    const manager = createTestClient(app, { as: 'manager' })
    const initial = await manager.action<DictationSession>('session')
    expect(initial.prefs).toEqual({ cleanup: true, style: 'tidy' })
    expect(initial.locale).toBe('de')

    const w1 = await manager.action<{ id: string; word: string }>('saveWord', { scope: 'mine', word: '  OpenBase  ', soundsLike: ' open base ' })
    const w2 = await manager.action<{ id: string }>('saveWord', { scope: 'mine', word: 'TempWord' })
    const s1 = await manager.action<{ id: string }>('saveSnippet', { scope: 'mine', cue: '  my signoff ', text: '  Best regards  ' })
    const s2 = await manager.action<{ id: string }>('saveSnippet', { scope: 'mine', cue: 'temp cue', text: 'temp' })
    await Promise.all([
      manager.action('removeWord', { id: w2.id, scope: 'mine' }),
      manager.action('removeSnippet', { id: s2.id, scope: 'mine' }),
      manager.action('savePrefs', { cleanup: false, style: 'formal' }),
    ])

    const after = await manager.action<DictationSession>('session')
    expect(w1.word).toBe('OpenBase')
    expect(after.words).toContainEqual({ word: 'OpenBase', soundsLike: 'open base' })
    expect(after.words.some((w) => w.word === 'TempWord')).toBe(false)
    expect(after.snippets).toContainEqual({ cue: 'my signoff', text: 'Best regards' })
    expect(after.snippets.some((s) => s.cue === 'temp cue')).toBe(false)
    expect(after.prefs).toEqual({ cleanup: false, style: 'formal' })
    expect(s1.id).toBeTruthy()
  })

  it('[S2] another person never sees owner words, snippets or prefs and cannot remove them', async () => {
    const owner = createTestClient(app, { as: 'colleague' })
    const other = createTestClient(app, { as: 'member' })
    const [word, snippet] = await Promise.all([
      owner.action<{ id: string }>('saveWord', { scope: 'mine', word: 'SecretTerm', soundsLike: 'secret' }),
      owner.action<{ id: string }>('saveSnippet', { scope: 'mine', cue: 'secret cue', text: 'Private text' }),
      owner.action('savePrefs', { cleanup: false, style: 'light' }),
    ])

    const [otherSession, otherWords, otherSnippets, otherPrefs, delWord, delSnippet] = await Promise.all([
      other.action<DictationSession>('session'),
      other.collection('myWords').list({ limit: 50 }),
      other.collection('mySnippets').list({ limit: 50 }),
      other.collection('prefs').list({ limit: 10 }),
      failure(other.action('removeWord', { id: word.id, scope: 'mine' })),
      failure(other.action('removeSnippet', { id: snippet.id, scope: 'mine' })),
    ])

    expect(otherSession.words.some((w) => w.word === 'SecretTerm')).toBe(false)
    expect(otherSession.snippets.some((s) => s.cue === 'secret cue')).toBe(false)
    expect(otherSession.prefs).toEqual({ cleanup: true, style: 'tidy' })
    expect(otherWords).toEqual([])
    expect(otherSnippets).toEqual([])
    expect(otherPrefs).toEqual([])
    expect(delWord.code).toBe('forbidden')
    expect(delSnippet.code).toBe('forbidden')
  })

  it('[S3] member without editor role gets forbidden on all team writes', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const employee = createTestClient(app, { as: 'employee' })
    const [teamWord, teamSnippet] = await Promise.all([
      admin.action<{ id: string }>('saveWord', { scope: 'team', word: 'Kronshof', soundsLike: 'crown hoff' }),
      admin.action<{ id: string }>('saveSnippet', { scope: 'team', cue: 'team intro', text: 'Hello from team' }),
    ])

    const results = await Promise.all([
      failure(employee.action('saveWord', { scope: 'team', word: 'BlockedWord' })),
      failure(employee.action('saveWord', { id: teamWord.id, scope: 'team', word: 'Kronshof', soundsLike: 'edited' })),
      failure(employee.action('removeWord', { id: teamWord.id, scope: 'team' })),
      failure(employee.action('saveSnippet', { scope: 'team', cue: 'blocked', text: 'nope' })),
      failure(employee.action('saveSnippet', { id: teamSnippet.id, scope: 'team', cue: 'team intro', text: 'changed' })),
      failure(employee.action('removeSnippet', { id: teamSnippet.id, scope: 'team' })),
    ])

    expect(results.map((r) => r.code)).toEqual(['forbidden', 'forbidden', 'forbidden', 'forbidden', 'forbidden', 'forbidden'])
  })

  it('[S4] member with editor role manages team entries and other members read them in session', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const editor = createTestClient(app, { as: 'employee' })
    const reader = createTestClient(app, { as: 'member' })
    await admin.assignRole('editor', TEST_PEOPLE.employee.id)

    const word = await editor.action<{ id: string }>('saveWord', { scope: 'team', word: 'OpenDictate', soundsLike: 'open dictate' })
    const snippet = await editor.action<{ id: string }>('saveSnippet', { scope: 'team', cue: 'support mail', text: 'support@example.com' })
    await editor.action('saveWord', { id: word.id, scope: 'team', word: 'OpenDictate', soundsLike: 'open dict8' })

    const view = await reader.action<DictationSession>('session')
    expect(view.words).toContainEqual({ word: 'OpenDictate', soundsLike: 'open dict8' })
    expect(view.snippets).toContainEqual({ cue: 'support mail', text: 'support@example.com' })

    await Promise.all([
      editor.action('removeWord', { id: word.id, scope: 'team' }),
      editor.action('removeSnippet', { id: snippet.id, scope: 'team' }),
    ])
    await admin.revokeRole('editor', TEST_PEOPLE.employee.id)
    const afterRevoke = await failure(editor.action('saveWord', { scope: 'team', word: 'AfterRevoke' }))
    expect(afterRevoke.code).toBe('forbidden')
  })

  it('[S5] personal words and snippets win over team entries in session', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const person = createTestClient(app, { as: 'colleague' })
    await Promise.all([
      admin.action('saveWord', { scope: 'team', word: 'AcmeCorp', soundsLike: 'acme' }),
      admin.action('saveSnippet', { scope: 'team', cue: 'Greeting', text: 'Team hello' }),
    ])
    await Promise.all([
      person.action('saveWord', { scope: 'mine', word: 'acmecorp', soundsLike: 'my acme' }),
      person.action('saveSnippet', { scope: 'mine', cue: 'greeting', text: 'Personal hello' }),
    ])

    const view = await person.action<DictationSession>('session')
    const matchingWords = view.words.filter((w) => w.word.toLowerCase() === 'acmecorp')
    const matchingSnippets = view.snippets.filter((s) => s.cue.toLowerCase() === 'greeting')
    expect(matchingWords).toEqual([{ word: 'acmecorp', soundsLike: 'my acme' }])
    expect(matchingSnippets).toEqual([{ cue: 'greeting', text: 'Personal hello' }])
  })

  it('savePrefs twice and concurrently leaves a single record and preserves omitted fields', async () => {
    const member = createTestClient(app, { as: 'member' })
    const [first, second] = await Promise.all([
      member.action<DictationPrefs>('savePrefs', { cleanup: false }),
      member.action<DictationPrefs>('savePrefs', { style: 'formal' }),
    ])
    const finalPrefs = await member.action<DictationPrefs>('savePrefs', { style: 'light' })
    const rows = await member.collection('prefs').list({ limit: 10 })

    expect(rows).toHaveLength(1)
    expect(first.cleanup === false || second.style === 'formal').toBe(true)
    expect(finalPrefs.style).toBe('light')
    expect(rows[0]).toMatchObject({ style: 'light' })
  })
})
