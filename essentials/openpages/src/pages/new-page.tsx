import { Page } from '@openbase/app-sdk/ui'
import { useEffect } from 'react'
import { useStrings } from '../i18n'
import { addDatabase, addInside } from '../navigation'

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

export function NewDatabasePage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const parent = params.parent ?? ''
  const once = `database:${parent}/${params.n ?? ''}`
  useEffect(() => {
    if (!parent || asked.has(once)) return
    asked.add(once)
    void addDatabase(parent).then((ok) => ok || asked.delete(once))
  }, [parent, once])
  return <Page title={t.newDatabase} />
}
