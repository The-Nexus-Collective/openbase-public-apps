import { definePptxPlugin, type PptxAsyncEditorApi, type PptxPluginSelection } from '@betteroffice/pptx-react'
import type { CanvasTool } from '@openbase/app-sdk/canvas'
import { resultText, type SlideAgent } from './agent/tools'
import type { SharedReplica } from './agent/replica'

/** A change of the presentation is counted again once it paused this long. */
const COUNT_MS = 500

/**
 * What the assistant needs of the open editor beside Donna's tools: through a
 * plugin, the slide they are on, and the slide she changed to show them.
 */
export class SlideAssist {
  private selection: PptxPluginSelection = null
  private slides = 0
  private counting: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly api: () => PptxAsyncEditorApi | null,
    private readonly agent: SlideAgent,
    private readonly shared: () => SharedReplica | null,
  ) {}

  readonly plugin = definePptxPlugin<null>({
    id: 'openbase-assistant',
    createState: () => null,
    initialize: (context) => {
      this.selection = context.snapshot.selection
      context.onCleanup(() => {
        if (this.counting) clearTimeout(this.counting)
      })
    },
    onEvent: (_context, event) => {
      if (event.type === 'selection-change') this.selection = event.selection
      if (event.type === 'document-change' || event.type === 'load') this.count()
    },
  })

  state(): string {
    return [this.slides ? `${this.slides} slides.` : '', this.selection ? `They are on slide ${this.selection.slide}.` : ''].filter(Boolean).join(' ')
  }

  /** The slide they are on, and whether nothing on it is selected. */
  current(): { slide: number; idle: boolean } | null {
    return this.selection ? { slide: this.selection.slide, idle: this.selection.target.kind === 'slide' } : null
  }

  async refresh(): Promise<void> {
    const read = await this.api()?.readContent()
    if (read?.ok) this.slides = read.slides.length
  }

  tools(writable: boolean): CanvasTool[] {
    return this.agent.tools(writable).map((tool) =>
      tool.name === 'pptx_edit'
        ? {
            ...tool,
            run: async (args) => {
              const result = await tool.run(args)
              const said = resultText(result)
              if (!said.startsWith('Refused')) void this.show(said)
              return result
            },
          }
        : tool,
    )
  }

  private count(): void {
    if (this.counting) clearTimeout(this.counting)
    this.counting = setTimeout(() => {
      this.counting = null
      void this.refresh()
    }, COUNT_MS)
  }

  /** Goes to the first slide Donna changed, once her change is in the editor. */
  private async show(said: string): Promise<void> {
    let slideId: string | undefined
    try {
      const out = JSON.parse(said.split('\n')[0]!) as { results?: Array<{ slideId?: unknown }> }
      slideId = out.results?.map((r) => r.slideId).find((id): id is string => typeof id === 'string')
    } catch {
      return
    }
    const handle = this.agent.handle
    const api = this.api()
    if (!slideId || !handle || !api) return
    const at = handle.snapshot().slides.findIndex((s) => s.id === slideId)
    if (at < 0) return
    await this.shared()?.settled()
    await api.goToSlide(at + 1)
  }
}
