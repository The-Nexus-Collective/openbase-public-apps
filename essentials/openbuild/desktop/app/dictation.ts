// Match apps/workspace-portal/src/lib/dictation.ts. The bridge also caps the actual encoded size.
const MAX_RECORDING_MS = 5 * 60_000
const MAX_BYTES = 8 * 1024 * 1024

export type Phase = "idle" | "starting" | "recording" | "transcribing" | "retry" | "interrupted"
type Failure = "silent" | "unavailable" | "failed" | "retryable"

type Options = {
  available(): Promise<boolean>
  permission(): Promise<boolean>
  transcribe(audio: string, durationMs: number): Promise<{ text: string } | { error: Failure }>
  insert(text: string): void
  fail(reason: Failure | "microphone" | "interrupted" | "tooLarge"): void
  phase(value: Phase): void
}

export function spaced(text: string, value: string, start: number, end = start) {
  const before = /\S$/.test(value.slice(0, start)) ? " " : ""
  const after = /^[^\s.,!?;:]/.test(value.slice(end)) ? " " : ""
  return before + text + after
}

// Each click starts a separate attempt. A late permission grant or result belongs only to that attempt.
export function beginDictation(options: Options) {
  let closed = false
  let recorder: MediaRecorder | undefined
  let stream: MediaStream | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let started = 0
  let durationMs = 0
  let audio: string | undefined
  let awaitingChoice = false
  const chunks: Blob[] = []

  function release() {
    clearTimeout(timer)
    stream?.getTracks().forEach((track) => track.stop())
    stream = undefined
  }

  function stopRecorder() {
    try {
      if (recorder?.state === "recording") recorder.stop()
      return true
    } catch {
      return false
    } finally {
      release()
    }
  }

  function cancel() {
    if (closed) return
    closed = true
    stopRecorder()
    chunks.length = 0
    audio = undefined
    awaitingChoice = false
    recorder = undefined
    options.phase("idle")
  }

  function fail(reason: Failure | "microphone" | "tooLarge") {
    if (closed) return
    cancel()
    options.fail(reason)
  }

  const elapsed = () => Math.max(1, Math.round(performance.now() - started))

  function finish() {
    if (closed || recorder?.state !== "recording") return
    durationMs = elapsed()
    if (!stopRecorder()) return fail("microphone")
    options.phase("transcribing")
  }

  async function prepare() {
    if (closed) return
    // A disconnected device can end the stream without an explicit Stop. Keep the
    // available audio, but let the person decide whether to send a partial recording.
    const interrupted = !durationMs
    if (interrupted) {
      durationMs = elapsed()
      release()
    }
    const blob = new Blob(chunks)
    chunks.length = 0
    recorder = undefined
    if (!blob.size) return fail("silent")
    if (blob.size > MAX_BYTES) return fail("tooLarge")
    const bytes = new Uint8Array(await blob.arrayBuffer())
    if (closed) return
    audio = bytes.toBase64()
    if (interrupted) {
      awaitingChoice = true
      options.phase("interrupted")
      options.fail("interrupted")
      return
    }
    return upload()
  }

  async function upload() {
    if (closed || !audio) return
    let result: Awaited<ReturnType<Options["transcribe"]>>
    try {
      result = await options.transcribe(audio, durationMs)
    } catch {
      result = { error: "retryable" }
    }
    if (closed) return
    if ("error" in result && result.error === "retryable") {
      awaitingChoice = true
      options.phase("retry")
      options.fail("retryable")
      return
    }
    if ("error" in result) return fail(result.error)
    audio = undefined
    options.insert(result.text)
    cancel()
  }

  function retry() {
    if (closed || !awaitingChoice) return
    awaitingChoice = false
    options.phase("transcribing")
    void upload().catch(() => fail("failed"))
  }

  async function start() {
    options.phase("starting")
    if (!(await options.available())) return fail("unavailable")
    if (closed) return
    try {
      if (!(await options.permission())) return fail("microphone")
      if (closed) return
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (closed) return release()
      recorder = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 64000 })
      recorder.ondataavailable = (event) => {
        if (!closed) chunks.push(event.data)
      }
      recorder.onerror = () => fail("microphone")
      recorder.onstop = () => void prepare().catch(() => fail("failed"))
      recorder.start()
      started = performance.now()
      timer = setTimeout(finish, MAX_RECORDING_MS)
      options.phase("recording")
    } catch {
      fail("microphone")
    }
  }

  void start().catch(() => fail("unavailable"))
  return { finish, cancel, retry }
}
