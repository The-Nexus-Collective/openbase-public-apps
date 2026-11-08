import { useEffect, useRef, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Page, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { errorText, useStrings } from '../i18n'

type Created = { status: 'saved'; file: string } | { status: 'approval_required'; reason: string }

/** "New" in the Files view: a blank document in the folder the person is in (`mine`: their own files), opened at once. */
export function NewPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const navigate = useNavigate()
  const create = useAction<Created>(app, 'createDocument')
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const folder = params.folder && params.folder !== 'mine' ? params.folder : undefined
    create.run({ title: t.untitled, titleLine: false, ...(folder ? { folder } : {}) }).then(
      (made) => (made.status === 'saved' ? navigate(`/edit/${made.file}`, { replace: true }) : setError(made.reason)),
      (err: unknown) => setError(errorText(err, t)),
    )
  }, [])

  return <Page title={t.newDocument}>{error ? <Banner tone="danger">{error}</Banner> : null}</Page>
}
