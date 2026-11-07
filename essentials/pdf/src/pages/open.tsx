import { Canvas, Page } from '@openbase/app-sdk/ui'

/** A PDF of any app of the workspace, opened with PdfCraft; `:file` is the shell's grant for it. */
export function OpenPage({ params }: { params: Record<string, string> }) {
  return (
    <Page width="full">
      <Canvas entry="editor" document={{ grant: params.file ?? '' }} fill />
    </Page>
  )
}
