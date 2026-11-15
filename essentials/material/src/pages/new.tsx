import { Canvas, Page } from '@openbase/app-sdk/ui'
import { useSaveAs, type SaveAs } from '../save'

/**
 * "New" from the home page or the Files view: MaterialCraft on an empty file; its first save
 * goes into the folder the person is in (`mine`: their own files) and opens there again.
 */
export function NewPage({ params }: { params: Record<string, string> }) {
  const saveAs = useSaveAs(params.folder && params.folder !== 'mine' ? params.folder : null)
  return (
    <Page width="full" appearance="dark">
      <Canvas<unknown, SaveAs> entry="editor" onMessage={saveAs} fill bare />
    </Page>
  )
}
