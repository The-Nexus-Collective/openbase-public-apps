import { afterEach, beforeEach, expect, jest, test } from "bun:test"
import { beginDictation, spaced } from "./dictation"

class Recorder {
  state = "inactive"
  ondataavailable?: (event: { data: Blob }) => void
  onstop?: () => void

  start() {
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
const recorder = Object.getOwnPropertyDescriptor(globalThis, "MediaRecorder")
const stopped = jest.fn()
const stream = { getTracks: () => [{ stop: stopped }] }
let access: PromiseWithResolvers<typeof stream>

beforeEach(() => {
  stopped.mockClear()
  access = Promise.withResolvers<typeof stream>()
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: Recorder })
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => access.promise } })
})

afterEach(() => {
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
  run.finish()
  run.finish()
  expect(stopped).toHaveBeenCalledTimes(1)
  await settle()
  expect(run.transcribe).toHaveBeenCalledTimes(1)
  expect(run.transcribe).toHaveBeenCalledWith("YWJj", expect.any(Number))
  expect(run.insert).toHaveBeenCalledWith("Zmień tytuł")
  expect(run.phase.mock.calls.flat()).toEqual(["starting", "recording", "transcribing", "idle"])
})

test("a workspace denial never opens the microphone prompt", async () => {
  const run = setup({ available: async () => false })
  await settle()
  expect(run.permission).not.toHaveBeenCalled()
  expect(run.fail).toHaveBeenCalledWith("unavailable")
})

test("refusing the microphone leaves the draft unchanged", async () => {
  const run = setup({ permission: async () => false })
  await settle()
  expect(run.fail).toHaveBeenCalledWith("microphone")
  expect(run.insert).not.toHaveBeenCalled()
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

for (const reason of ["silent", "failed"] as const) {
  test(`STT error ${reason} leaves the draft editable and unchanged`, async () => {
    const run = setup({
      transcribe: async () => {
        if (reason === "failed") throw new Error("offline")
        return { error: "silent" }
      },
    })
    access.resolve(stream)
    await settle()
    run.finish()
    await settle()
    expect(run.fail).toHaveBeenCalledWith(reason)
    expect(run.insert).not.toHaveBeenCalled()
    expect(run.phase).toHaveBeenLastCalledWith("idle")
  })
}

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
