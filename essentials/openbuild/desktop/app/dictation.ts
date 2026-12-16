export type Phase = "idle" | "starting" | "recording" | "transcribing"
type Failure = "microphone" | "silent" | "unavailable" | "failed"

type Options = {
  available(): Promise<boolean>
  permission(): Promise<boolean>
  transcribe(audio: string, durationMs: number): Promise<{ text: string } | { error: Exclude<Failure, "microphone"> }>
  insert(text: string): void
  fail(reason: Failure): void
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
  const chunks: Blob[] = []

  function release() {
    clearTimeout(timer)
    stream?.getTracks().forEach((track) => track.stop())
    stream = undefined
  }

  function cancel() {
    if (closed) return
    closed = true
    if (recorder?.state === "recording") recorder.stop()
    release()
    chunks.length = 0
    recorder = undefined
    options.phase("idle")
  }

  function fail(reason: Failure) {
    if (closed) return
    cancel()
    options.fail(reason)
  }

  function finish() {
    if (closed || recorder?.state !== "recording") return
    durationMs = Math.max(1, Math.round(performance.now() - started))
    recorder.stop()
    release()
    options.phase("transcribing")
  }

  async function upload() {
    if (closed) return
    if (!durationMs) return fail("microphone")
    const blob = new Blob(chunks)
    if (!blob.size) return fail("silent")
    const bytes = new Uint8Array(await blob.arrayBuffer())
    if (closed) return
    const result = await options.transcribe(bytes.toBase64(), durationMs)
    if (closed) return
    if ("error" in result) return fail(result.error)
    options.insert(result.text)
    cancel()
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
      recorder.onstop = () => void upload().catch(() => fail("failed"))
      recorder.start()
      started = performance.now()
      timer = setTimeout(finish, 5 * 60_000)
      options.phase("recording")
    } catch {
      fail("microphone")
    }
  }

  void start().catch(() => fail("failed"))
  return { finish, cancel }
}
