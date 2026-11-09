import { useEffect, useState } from 'react'
import { useClient } from '@openbase/app-sdk/react'
import { Banner, Canvas, Page } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { errorText } from '../strings'

/**
 * A PDF of the drive in the editor, by its id. The shell's document session
 * holds rights, the edit lock and versions; this page only asks for the grant
 * that opens the file here.
 */
export function EditPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const client = useClient(app)
  const id = params.file ?? ''
  const [grant, setGrant] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setGrant(null)
    setError(null)
    client.files.grant({ file: id }).then(
      (g) => live && setGrant(g),
      (err: unknown) => live && setError(errorText(err, t)),
    )
    return () => {
      live = false
    }
  }, [id])

  if (!grant) return <Page title={t.document}>{error ? <Banner tone="danger">{error}</Banner> : null}</Page>
  return (
    <Page width="full">
      <Canvas entry="editor" document={{ grant }} fill />
    </Page>
  )
}
