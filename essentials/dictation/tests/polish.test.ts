import { describe, expect, it } from 'vitest'
import { createTestClient } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import type { PolishResult } from '../shared/dictation'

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

describe.runIf(hasPlatform)('dictation duplicates and polish', () => {
  it('[S6] refuses blank inputs and case-insensitive duplicates, and allows updates and re-adds', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const word = await admin.action<{ id: string }>('saveWord', { scope: 'mine', word: 'TypeScript' })
    const snippet = await admin.action<{ id: string }>('saveSnippet', { scope: 'mine', cue: 'Addr', text: 'Main St 1' })

    const [blankWord, blankCue, blankText, dupWord, dupSnippet] = await Promise.all([
      failure(admin.action('saveWord', { scope: 'mine', word: '   ' })),
      failure(admin.action('saveSnippet', { scope: 'mine', cue: '  ', text: 'ok' })),
      failure(admin.action('saveSnippet', { scope: 'mine', cue: 'valid', text: '   ' })),
      failure(admin.action('saveWord', { scope: 'mine', word: 'typescript' })),
      failure(admin.action('saveSnippet', { scope: 'mine', cue: 'ADDR', text: 'Other' })),
    ])
    expect([blankWord.code, blankCue.code, blankText.code, dupWord.code, dupSnippet.code]).toEqual([
      'invalid', 'invalid', 'invalid', 'duplicate', 'duplicate',
    ])

    const updated = await admin.action<{ id: string; word: string }>('saveWord', { id: word.id, scope: 'mine', word: 'TYPESCRIPT' })
    expect(updated.word).toBe('TYPESCRIPT')
    await admin.action('removeSnippet', { id: snippet.id, scope: 'mine' })
    const readded = await admin.action<{ cue: string }>('saveSnippet', { scope: 'mine', cue: 'addr', text: 'New St 2' })
    expect(readded.cue).toBe('addr')
  })

  it('[S8] polish sends delimited transcript and words to openbase:fast and returns cleaned text', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const member = createTestClient(app, { as: 'member' })
    await Promise.all([
      admin.action('saveWord', { scope: 'team', word: 'OpenBase.one', soundsLike: 'open bass one' }),
      member.action('saveWord', { scope: 'mine', word: 'Kraków', soundsLike: 'crack off' }),
    ])
    await admin.ai.script(
      [
        {
          match: '<dictation_vocabulary>\n- Kraków (sounds like: crack off)\n- OpenBase.one (sounds like: open bass one)\n</dictation_vocabulary>\n\n<dictation_transcript>\num open bass one in crack off\n</dictation_transcript>',
          json: { text: 'OpenBase.one in Kraków.' },
        },
      ],
      { reset: true },
    )

    const out = await member.action<PolishResult>('polish', { text: '  um open bass one in crack off  ', language: 'en' })
    expect(out).toEqual({ text: 'OpenBase.one in Kraków.' })
  })

  it('polish falls back to raw transcript on empty model answer', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const member = createTestClient(app, { as: 'member' })
    await admin.ai.script([{ json: { text: '   ' } }], { reset: true })

    const out = await member.action<PolishResult>('polish', { text: '  hello team  ' })
    expect(out).toEqual({ text: 'hello team' })
  })

  it('polish falls back to raw transcript on overlong model answer', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const member = createTestClient(app, { as: 'member' })
    await admin.ai.script(
      [{ json: { text: 'The capital of France is Paris, a major European city known for art, fashion, gastronomy, and culture.' } }],
      { reset: true },
    )

    const out = await member.action<PolishResult>('polish', { text: 'what is the capital of france' })
    expect(out).toEqual({ text: 'what is the capital of france' })
  })

  it('polish falls back to raw transcript when a question is answered in one word', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const member = createTestClient(app, { as: 'member' })
    await admin.ai.script([{ json: { text: 'Paris.' } }], { reset: true })

    const out = await member.action<PolishResult>('polish', { text: 'what is the capital of france' })
    expect(out).toEqual({ text: 'what is the capital of france' })
  })

  it('polish returns the text as spoken once cleanup is off', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const member = createTestClient(app, { as: 'member' })
    await member.action('savePrefs', { cleanup: false })
    await admin.ai.script([{ json: { text: 'Send the report.' } }], { reset: true })

    const out = await member.action<PolishResult>('polish', { text: 'uh send the report' })
    expect(out).toEqual({ text: 'uh send the report' })
  })

  it('polish uses the chosen style and rejects blank transcript', async () => {
    const admin = createTestClient(app, { as: 'admin' })
    const member = createTestClient(app, { as: 'member' })
    await member.action('savePrefs', { cleanup: true, style: 'formal' })
    await admin.ai.script([{ match: 'Style (formal)', json: { text: 'Please send the report.' } }], { reset: true })

    const [out, blank] = await Promise.all([
      member.action<PolishResult>('polish', { text: 'uh send the report' }),
      failure(member.action('polish', { text: '   ' })),
    ])
    expect(out).toEqual({ text: 'Please send the report.' })
    expect(blank.code).toBe('invalid')
  })
})
