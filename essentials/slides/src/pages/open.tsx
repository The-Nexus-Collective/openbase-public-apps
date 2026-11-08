import { Canvas, Page } from '@openbase/app-sdk/ui'

/** A presentation opened with Slides from the Files view or another app: the shell runs the session. */
export function OpenPage({ params }: { params: Record<string, string> }) {
  return (
    <Page width="full">
      <Canvas entry="editor" document={{ grant: params.file ?? '' }} fill />
    </Page>
  )
}
