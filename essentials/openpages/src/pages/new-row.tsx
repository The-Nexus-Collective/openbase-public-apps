import { useEffect } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { notify, Page, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { rowAdded } from '../navigation'
import { errorText } from '../shared'

const asked = new Set<string>()

function localDay(): string {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
}

export function NewRowPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const navigate = useNavigate()
  const addRow = useAction<{ id: string }>(app, 'addRow')
  const database = params.database ?? ''
  const template = params.template ?? ''
  const once = `${database}/${template}/${params.n ?? ''}`
  useEffect(() => {
    if (!database || !template || asked.has(once)) return
    asked.add(once)
    addRow.run({ database, template, today: localDay() }).then(
      (made) => {
        rowAdded()
        navigate(`/pages/${made.id}`, { replace: true })
      },
      (err: unknown) => {
        asked.delete(once)
        void notify(errorText(err, t))
      },
    )
  }, [once])
  return <Page title={t.newPage} />
}
