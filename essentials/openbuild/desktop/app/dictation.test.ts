import { afterEach, beforeEach, expect, jest, test } from "bun:test"
import { beginDictation, spaced } from "./dictation"

class Recorder {
  state = "inactive"
  onerror?: () => void
  ondataavailable?: (event: { data: Blob }) => void
  onstop?: () => void

  start() {
    active = this
    this.state = "recording"
  }

  stop() {
    this.state = "inactive"
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(["abc"]) })
      this.onstop?.()
    })
  }
}

const media = Object.getOwnPropertyDescriptor(navigator, "mediaDevices")
const now = Object.getOwnPropertyDescriptor(performance, "now")
let clock: number
let active: Recorder
const recorder = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder")
const stopped = jest.fn()
const stream = { getTracks: () => [{ stop: stopped }] }
let access: PromiseWithResolvers<typeof stream>

beforeEach(() => {
  clock = 1234
  Object.defineProperty(performance, "now", { configurable: true, value: () => clock })
  stopped.mockClear()
  access = Promise.withResolvers<typeof stream>()
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: Recorder })
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => access.promise } })
})

afterEach(() => {
  if (now) Object.defineProperty(performance, "now", now)
  else Reflect.deleteProperty(performance, "now")
  if (media) Object.defineProperty(navigator, "mediaDevices", media)
  else Reflect.deleteProperty(navigator, "mediaDevices")
  if (recorder) Object.defineProperty(globalThis, "MediaRecorder", recorder)
  else Reflect.deleteProperty(globalThis, "MediaRecorder")
})

function setup(overrides: Partial<Parameters<typeof beginDictation>[0]> = {}) {
  const options = {
    available: async () => true,
    permission: jest.fn(async () => true),
    insert: jest.fn(),
    transcribe: jest.fn(async () => ({ text: "Zmień tytuł" })),
    fail: jest.fn(),
    phase: jest.fn(),
  }
  return { ...options, ...beginDictation({ ...options, ...overrides }) }
}

const settle = () => new Promise<void>((done) => setImmediate(done))

test("stops the microphone before sending one recording and inserts the text once", async () => {
  const run = setup()
  access.resolve(stream)
  await settle()
  expect(run.transcribe).not.toHaveBeenCalled()
  clock += 2561
  run.finish()
  run.finish()
  expect(stopped).toHaveBeenCalledTimes(1)
  await settle()
  expect(run.transcribe).toHaveBeenCalledTimes(1)
  expect(run.transcribe).toHaveBeenCalledWith("YWJj", 2561)
  expect(run.insert).toHaveBeenCalledWith("Zmień tytuł")
  expect(run.phase.mock.calls.flat()).toEqual(["starting", "recording", "transcribing", "idle"])
})

test("a workspace denial never opens the microphone prompt", async () => {
  const run = setup({ available: async () => false })
  await settle()
  expect(run.permission).not.toHaveBeenCalled()
  expect(run.fail).toHaveBeenCalledWith("unavailable")
  expect(run.phase).toHaveBeenLastCalledWith("idle")
})

test("refusing the microphone leaves the draft unchanged", async () => {
  const run = setup({ permission: async () => false })
  await settle()
  expect(run.fail).toHaveBeenCalledWith("microphone")
  expect(run.insert).not.toHaveBeenCalled()
  expect(run.phase).toHaveBeenLastCalledWith("idle")
})

test("a recorder error releases the microphone and unlocks sending", async () => {
  const run = setup()
  access.resolve(stream)
  await settle()
  active.onerror?.()
  await settle()
  expect(stopped).toHaveBeenCalledTimes(1)
  expect(run.fail).toHaveBeenCalledWith("microphone")
  expect(run.phase).toHaveBeenLastCalledWith("idle")
  expect(run.transcribe).not.toHaveBeenCalled()
})

test("discard releases the stream even if stopping the recorder throws", async () => {
  const run = setup()
  access.resolve(stream)
  await settle()
  active.stop = () => {
    throw new Error("device lost")
  }
  run.cancel()
  expect(stopped).toHaveBeenCalledTimes(1)
  expect(run.phase).toHaveBeenLastCalledWith("idle")
})

test("device loss offers the partial recording without sending until confirmed", async () => {
  const run = setup()
  access.resolve(stream)
  await settle()
  clock += 4123
  active.stop()
  await settle()
  expect(stopped).toHaveBeenCalledTimes(1)
  expect(run.phase).toHaveBeenLastCalledWith("interrupted")
  expect(run.transcribe).not.toHaveBeenCalled()
  clock += 9876
  run.retry()
  expect(run.transcribe).toHaveBeenCalledWith("YWJj", 4123)
})

test("oversized recordings never cross the bridge", async () => {
  const run = setup()
  access.resolve(stream)
  await settle()
  active.ondataavailable?.({ data: new Blob([new Uint8Array(8 * 1024 * 1024)]) })
  run.finish()
  await settle()
  expect(run.fail).toHaveBeenCalledWith("tooLarge")
  expect(run.phase).toHaveBeenLastCalledWith("idle")
  expect(run.transcribe).not.toHaveBeenCalled()
})

test("a permission granted after cancellation immediately releases the stream", async () => {
  const run = setup()
  await settle()
  run.cancel()
  access.resolve(stream)
  await settle()
  expect(stopped).toHaveBeenCalledTimes(1)
  expect(run.transcribe).not.toHaveBeenCalled()
})

test("discard stops capture without uploading the last chunk", async () => {
  const run = setup()
  access.resolve(stream)
  await settle()
  run.cancel()
  await settle()
  expect(stopped).toHaveBeenCalledTimes(1)
  expect(run.transcribe).not.toHaveBeenCalled()
})

for (const reason of ["silent", "failed", "unavailable"] as const) {
  test(`STT error ${reason} leaves the draft editable and unchanged`, async () => {
    const run = setup({
      transcribe: async () => ({ error: reason }),
    })
    access.resolve(stream)
    await settle()
    run.finish()
    await settle()
    expect(run.fail).toHaveBeenCalledWith(reason)
    expect(run.insert).not.toHaveBeenCalled()
    expect(run.phase).toHaveBeenLastCalledWith("idle")
    run.retry()
    expect(run.phase).toHaveBeenLastCalledWith("idle")
  })
}

test("a failed availability check reports unavailability before recording", async () => {
  const run = setup({
    available: async () => {
      throw new Error("offline")
    },
  })
  await settle()
  expect(run.fail).toHaveBeenCalledWith("unavailable")
  expect(run.permission).not.toHaveBeenCalled()
  expect(run.transcribe).not.toHaveBeenCalled()
})

test("only an explicit retry resends the same recording and duration, once", async () => {
  const failed = Promise.withResolvers<void>()
  const transcribe = jest.fn(async (_audio: string, _ms: number) => {
    if (transcribe.mock.calls.length === 1) return { error: "retryable" as const }
    return { text: "Zmień tytuł" }
  })
  const run = setup({ transcribe, fail: () => failed.resolve() })
  access.resolve(stream)
  await settle()
  run.finish()
  await failed.promise
  expect(run.phase).toHaveBeenLastCalledWith("retry")
  expect(transcribe).toHaveBeenCalledTimes(1)
  run.retry()
  run.retry()
  await settle()
  run.retry()
  expect(transcribe).toHaveBeenCalledTimes(2)
  expect(transcribe.mock.calls[1]).toEqual(transcribe.mock.calls[0])
  expect(run.permission).toHaveBeenCalledTimes(1)
  expect(run.insert).toHaveBeenCalledWith("Zmień tytuł")
  expect(run.phase).toHaveBeenLastCalledWith("idle")
})

test("discarding a failed upload drops the retry when the connection returns", async () => {
  const transcribe = jest.fn(async () => {
    throw new Error("offline")
  })
  const run = setup({ transcribe })
  access.resolve(stream)
  await settle()
  run.finish()
  await settle()
  expect(run.fail).toHaveBeenCalledWith("retryable")
  run.cancel()
  run.retry()
  expect(transcribe).toHaveBeenCalledTimes(1)
  expect(run.phase).toHaveBeenLastCalledWith("idle")
})

test("switching drafts while waiting for STT drops the late response", async () => {
  const requested = Promise.withResolvers<void>()
  const reply = Promise.withResolvers<{ text: string }>()
  const run = setup({
    transcribe() {
      requested.resolve()
      return reply.promise
    },
  })
  access.resolve(stream)
  await settle()
  run.finish()
  await requested.promise
  run.cancel()
  expect(run.phase).toHaveBeenLastCalledWith("idle")
  reply.resolve({ text: "old draft" })
  await settle()
  expect(run.insert).not.toHaveBeenCalled()
  expect(run.fail).not.toHaveBeenCalled()
})

test("dictation leaves spaces around words but none before punctuation", () => {
  expect(spaced("tekst", "Dodaj", 5)).toBe(" tekst")
  expect(spaced("tekst", "Dodaj .", 6)).toBe("tekst")
  expect(spaced("tekst", "Dodaj [co] tutaj", 6, 10)).toBe("tekst")
  expect(spaced("Dodaj", "tekst", 0)).toBe("Dodaj ")
})
