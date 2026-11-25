type Mermaid = (typeof import('mermaid'))['default']

export const DIAGRAM_LANGUAGE = 'mermaid'

let loading: Promise<Mermaid> | null = null
let queue: Promise<unknown> = Promise.resolve()
let made = 0

export const isDiagram = (language: unknown): boolean => typeof language === 'string' && language.trim().toLowerCase() === DIAGRAM_LANGUAGE

function load(): Promise<Mermaid> {
  loading ??= import('mermaid').then(
    (module) => module.default,
    (error: unknown) => {
      loading = null
      throw error
    },
  )
  return loading
}

export function renderDiagram(source: string, dark: boolean): Promise<string> {
  const run = queue.then(async () => {
    const mermaid = await load()
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme: dark ? 'dark' : 'default' })
    made += 1
    const { svg } = await mermaid.render(`page-diagram-${made}`, source)
    return svg
  })
  queue = run.catch(() => null)
  return run
}
