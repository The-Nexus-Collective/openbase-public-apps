import type { DocxEditorRef } from '@betteroffice/docx-react'
import type { YrsSession } from '@betteroffice/docx/yrs'
import type { CanvasTool } from '@openbase/app-sdk/canvas'
import type { DocAgent } from './agent/tools'
import type { SharedReplica } from './agent/replica'
import { resultText } from './agent/tools'

const WRITES = new Set(['docx_edit', 'docx_replace'])

/** What the person sees of the document, for the assistant's state, and the way to show them what Donna changed. */
export class DocAssist {
  constructor(
    private readonly editor: () => DocxEditorRef | null,
    private readonly agent: DocAgent,
    private readonly shared: () => SharedReplica | null,
  ) {}

  state(): string {
    const ref = this.editor()
    if (!ref) return ''
    try {
      const pages = ref.getTotalPages()
      return pages ? `${pages} page${pages === 1 ? '' : 's'}. They are on page ${ref.getCurrentPage()}.` : ''
    } catch {
      return ''
    }
  }

  /** Donna's tools; after a change the editor goes to the first paragraph she changed. */
  tools(writable: boolean): CanvasTool[] {
    return this.agent.tools(writable).map((tool) =>
      WRITES.has(tool.name)
        ? {
            ...tool,
            run: async (args) => {
              const before = body(this.agent.handle)
              const out = await tool.run(args)
              if (!resultText(out).startsWith('Refused')) void this.show(before)
              return out
            },
          }
        : tool,
    )
  }

  private async show(before: Map<string, string> | null): Promise<void> {
    await this.shared()?.settled()
    const after = body(this.agent.handle)
    if (!after || !before) return
    const changed = [...after].find(([paraId, text]) => before.get(paraId) !== text)?.[0]
    if (changed) await this.editor()?.scrollToParagraph(changed).catch(() => false)
  }
}

function body(session: YrsSession | null): Map<string, string> | null {
  if (!session) return null
  try {
    return new Map(session.paragraphs('body').map((p) => [p.paraId, p.text]))
  } catch {
    return null
  }
}
