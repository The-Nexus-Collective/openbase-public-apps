import { Page } from '@openbase/app-sdk/ui'
import { useEffect } from 'react'
import { useStrings } from '../i18n'
import { addInside } from '../navigation'

const asked = new Set<string>()

export function NewPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const parent = params.parent ?? ''
  useEffect(() => {
    if (!parent || asked.has(parent)) return
    asked.add(parent)
    void addInside(parent, true).finally(() => asked.delete(parent))
  }, [parent])
  return <Page title={t.newPage} />
}
