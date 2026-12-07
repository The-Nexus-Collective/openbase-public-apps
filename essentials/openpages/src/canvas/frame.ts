import { useEffect, useRef } from 'react'

export function frameTask(task: () => void): { ask: () => void; stop: () => void } {
  let asked = 0
  return {
    ask: () => {
      if (asked) return
      asked = requestAnimationFrame(() => {
        asked = 0
        task()
      })
    },
    stop: () => {
      if (asked) cancelAnimationFrame(asked)
      asked = 0
    },
  }
}

export function useFrameTask(task: () => void): () => void {
  const latest = useRef(task)
  latest.current = task
  const frame = useRef<ReturnType<typeof frameTask> | null>(null)
  frame.current ??= frameTask(() => latest.current())
  useEffect(() => () => frame.current?.stop(), [])
  return frame.current.ask
}
