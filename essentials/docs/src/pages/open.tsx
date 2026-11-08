import { Canvas, Page } from '@openbase/app-sdk/ui'

/** A Word file opened with Docs from the Files view or another app: the shell runs the session. */
export function OpenPage({ params }: { params: Record<string, string> }) {
  return (
    <Page width="full">
      <Canvas entry="editor" document={{ grant: params.file ?? '' }} fill />
    </Page>
  )
}
