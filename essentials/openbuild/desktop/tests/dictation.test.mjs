import { test } from 'node:test'
import { expect, plugin } from './expect.mjs'

const { createDictation, createDictations, spaced } = plugin('./dictation')

/** A microphone, a platform and a clock that do what the test says. `answers` are the platform's, in order. */
function setup({ answers = [{ text: 'hello' }], available = true, microphone = true } = {}) {
  const log = { inserted: [], failed: [], sent: [], dropped: [], time: 0, recording: true, look: undefined, canceled: 0 }
  const capture = { Recording: () => log.recording, StopAsync: async () => new Uint8Array(4), Cancel: () => void log.canceled++ }
  const dictation = createDictation({
    available: async () => available,
    record: async () => (microphone ? capture : null),
    keep: async () => 'a.wav',
    drop: (kept) => log.dropped.push(kept),
    transcribe: async (kept, ms) => (log.sent.push([kept, ms]), answers.shift()),
    insert: (text) => log.inserted.push(text),
    fail: (reason) => log.failed.push(reason),
    changed: () => {},
    later: (_seconds, run) => ((log.look = run), () => {}),
    now: () => log.time,
  })
  return { dictation, log }
}
const settle = () => new Promise((done) => setImmediate(done))

test('what is said is inserted, with its length for the bill, and the recording is deleted', async () => {
  const { dictation, log } = setup()
  await dictation.start()
  log.time = 2500
  expect(dictation.seconds()).toBe(2)
  await dictation.finish()
  expect(log.sent).toEqual([['a.wav', 2500]])
  expect(log.inserted).toEqual(['hello'])
  expect(log.dropped).toEqual(['a.wav'])
  expect(dictation.phase()).toBe('idle')
})

test('a failed transfer is sent again only when the person says so', async () => {
  const { dictation, log } = setup({ answers: [{ error: 'retryable' }, { text: 'again' }] })
  await dictation.start()
  await dictation.finish()
  expect(dictation.phase()).toBe('retry')
  expect(log.dropped).toEqual([])
  await dictation.resend()
  expect(log.inserted).toEqual(['again'])
})

test('a microphone that goes away leaves the choice to send what there is', async () => {
  const { dictation, log } = setup()
  await dictation.start()
  Object.assign(log, { recording: false, time: 3000 })
  log.look()
  await settle()
  expect(dictation.phase()).toBe('interrupted')
  expect(log.sent).toEqual([])
})

test('leaving the message field stops the microphone and keeps what was said', async () => {
  const { dictation, log } = setup()
  await dictation.start()
  dictation.leave(true)
  await settle()
  expect(dictation.phase()).toBe('interrupted')
  expect([log.failed, log.sent, log.dropped]).toEqual([[], [], []])
  dictation.leave(false)
  await dictation.resend()
  expect(log.inserted).toEqual(['hello'])
})

test('words that arrive while no message field is open wait for the next one', async () => {
  const { dictation, log } = setup()
  await dictation.start()
  const finished = dictation.finish()
  dictation.leave(true)
  await finished
  expect(log.inserted).toEqual([])
  dictation.leave(false)
  expect(log.inserted).toEqual(['hello'])
})

test('what was said in one workspace waits there while another is open', async () => {
  const logs = {}
  const all = createDictations((tenant) => {
    const { dictation, log } = setup({ answers: [{ text: tenant }] })
    logs[tenant] = log
    return dictation
  })
  await all.of('a').start()
  all.open('b')
  await settle()
  expect([all.of('a').phase(), all.of('b').phase()]).toEqual(['interrupted', 'idle'])
  await all.of('b').start()
  await all.of('b').finish()
  all.open('a')
  await all.of('a').resend()
  expect([logs.a.inserted, logs.b.inserted]).toEqual([['a'], ['b']])
})

test('the longest recording is sent on its own', async () => {
  const { dictation, log } = setup()
  await dictation.start()
  Object.assign(log, { recording: false, time: 300_000 })
  log.look()
  await settle()
  expect(log.inserted).toEqual(['hello'])
})

test('discarding while it is transcribed inserts nothing', async () => {
  const { dictation, log } = setup()
  await dictation.start()
  const finished = dictation.finish()
  dictation.cancel()
  await finished
  expect(log.inserted).toEqual([])
  expect(dictation.phase()).toBe('idle')
})

test('no microphone and no credit are told apart', async () => {
  const without = setup({ microphone: false })
  await without.dictation.start()
  expect(without.log.failed).toEqual(['microphone'])
  const denied = setup({ available: false })
  await denied.dictation.start()
  expect(denied.log.failed).toEqual(['unavailable'])
})

test('dictated words stand apart from the words around the caret', () => {
  const at = (start, stop = start) => ({ start, stop })
  expect(spaced('new', 'a b', at(1))).toBe(' new')
  expect(spaced('new', 'ab', at(1))).toBe(' new ')
  expect(spaced('new', '', at(0))).toBe('new')
  expect(spaced('new', 'a.', at(1))).toBe(' new')
  expect(spaced('new', 'ä b', at(3))).toBe('new ')
  expect(spaced('new', 'a old.', at(2, 5))).toBe('new')
})
