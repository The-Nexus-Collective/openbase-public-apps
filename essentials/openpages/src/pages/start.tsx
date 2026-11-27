import { useEffect, useState } from 'react'
import { useAction, useClient } from '@openbase/app-sdk/react'
import { Banner, Page, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { EnterResult, PagesResult } from '../../server/index'
import { useStrings } from '../i18n'
import { QuickFind } from '../quick-find'
import { errorText } from '../shared'
import { localDay } from './page-header'

export function StartPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const { locale } = useShellContext()
  const enter = useAction<EnterResult>(app, 'enter')
  const client = useClient(app)
  const [failed, setFailed] = useState<unknown>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const { own } = await enter.run({ language: locale, today: localDay(new Date()) })
        const { pages } = await client.action<PagesResult>('recent', {})
        const first = pages[0]?.id ?? own
        if (live && first) navigate(`/pages/${first}`, { replace: true })
      } catch (err) {
        if (live) setFailed(err)
      }
    })()
    return () => {
      live = false
    }
  }, [])

  return (
    <Page title={t.startTitle}>
      <QuickFind />
      {failed ? <Banner tone="danger">{errorText(failed, t)}</Banner> : null}
    </Page>
  )
}
