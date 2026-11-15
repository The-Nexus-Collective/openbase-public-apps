import { Canvas, Page } from '@openbase/app-sdk/ui'
import { useSaveAs, type SaveAs } from '../save'

/** A file of any app of the workspace, opened with MaterialCraft; `:file` is the shell's grant for it. */
export function OpenPage({ params }: { params: Record<string, string> }) {
  const saveAs = useSaveAs()
  return (
    <Page width="full" appearance="dark">
      <Canvas<unknown, SaveAs> entry="editor" document={{ grant: params.file ?? '' }} onMessage={saveAs} fill bare />
    </Page>
  )
}
