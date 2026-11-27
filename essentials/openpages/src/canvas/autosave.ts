export { digestOf } from '../../shared/digest'

export type Snapshot = { digest: string; bytes: Uint8Array }

export type AutosaveOptions = {
  snapshot: () => Snapshot
  leads: () => boolean
  store: (bytes: Uint8Array) => Promise<boolean>
  stored: (digest: string) => void
  saved: string
  idleMs?: number
  maxMs?: number
  retryMs?: number
  pollMs?: number
}

const RETRY_CAP_MS = 60_000

export function createAutosave(options: AutosaveOptions) {
  const idleMs = options.idleMs ?? 5_000
  const maxMs = options.maxMs ?? 30_000
  const retryMs = options.retryMs ?? 2_000
  const pollMs = options.pollMs ?? 10_000
  let saved = options.saved
  let timer: ReturnType<typeof setTimeout> | null = null
  let due = 0
  let first = 0
  let wait = retryMs
  let running: Promise<void> | null = null
  let stopped = false

  const clear = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  const arm = (ms: number, sooner = false) => {
    const at = Date.now() + ms
    if (stopped || (sooner && timer && due <= at)) return
    clear()
    due = at
    timer = setTimeout(() => void run(), ms)
  }

  async function attempt(): Promise<void> {
    first = 0
    const now = options.snapshot()
    if (now.digest === saved) return
    if (!options.leads()) return arm(pollMs)
    const ok = await options.store(now.bytes).catch(() => false)
    if (ok) {
      saved = now.digest
      wait = retryMs
      options.stored(now.digest)
      if (options.snapshot().digest !== saved) arm(idleMs)
    } else {
      arm(wait)
      wait = Math.min(wait * 2, RETRY_CAP_MS)
    }
  }

  function run(): Promise<void> {
    clear()
    running ??= attempt().finally(() => {
      running = null
    })
    return running
  }

  return {
    touched(): void {
      if (stopped) return
      const now = Date.now()
      first ||= now
      arm(Math.max(0, Math.min(idleMs, first + maxMs - now)))
    },
    learned(digest: string): boolean {
      if (digest === saved) return true
      if (digest !== options.snapshot().digest) return false
      saved = digest
      return true
    },
    recheck(): void {
      if (!running) arm(idleMs, true)
    },
    async flush(): Promise<void> {
      if (running) await running
      await run()
    },
    stop(): void {
      stopped = true
      clear()
    },
  }
}
