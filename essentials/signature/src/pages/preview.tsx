import { useMemo } from 'react'
import type { FileRef } from '@openbase/app-sdk'
import { Canvas, Dialog, FileLink, useShellContext } from '@openbase/app-sdk/ui'
import { useStrings } from '../i18n'
import type { FillMessage, FillProps } from '../canvas/types'

/**
 * A PDF of a document, shown in the app's own viewer. The shell shows no file content and would
 * only download it; the viewer that signers see draws it here, without fields.
 */
export function PreviewDialog({ file, title, onClose }: { file: FileRef | null; title: string; onClose: () => void }) {
  const t = useStrings()
  const { locale } = useShellContext()
  const props = useMemo<FillProps | null>(
    () => (file ? { source: { file }, fields: [], locale, prefill: { name: '', email: '' }, mode: 'view', downloads: [] } : null),
    [file, locale],
  )
  return (
    <Dialog open={file !== null} title={title} size="xl" onClose={onClose} actions={file ? <FileLink file={file} label={t.doc.download} /> : undefined}>
      {file && props ? <Canvas<FillProps, FillMessage> entry="fill" height={640} label={title} files={[file]} props={props} /> : null}
    </Dialog>
  )
}
