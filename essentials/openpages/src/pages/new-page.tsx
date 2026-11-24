import { Page } from '@openbase/app-sdk/ui'
import { useEffect } from 'react'
import { useStrings } from '../i18n'
import { addInside } from '../navigation'

const asked = new Set<string>()

export function NewPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const parent = params.parent ?? ''
  const once = `${parent}/${params.n ?? ''}`
  useEffect(() => {
    if (!parent || asked.has(once)) return
    asked.add(once)
    void addInside(parent, true).then((ok) => ok || asked.delete(once))
  }, [parent, once])
  return <Page title={t.newPage} />
}
