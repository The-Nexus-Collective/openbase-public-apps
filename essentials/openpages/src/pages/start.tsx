import { useEffect, useState } from 'react'
import { Banner, Page, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import { useCall } from '../call'
import type { EnterResult } from '../../server/index'
import { useStrings } from '../i18n'
import { QuickFind } from '../quick-find'
import { errorText } from '../shared'
import { localDay } from './page-header'

let entered: Promise<EnterResult> | null = null

export function enterOnce(run: () => Promise<EnterResult>): Promise<EnterResult> {
  entered ??= run().catch((err: unknown) => {
    entered = null
    throw err
  })
  return entered
}

export function StartPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const { locale } = useShellContext()
  const enter = useCall<EnterResult>('enter')
  const [failed, setFailed] = useState<unknown>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const { own, first } = await enterOnce(() => enter.run({ language: locale, today: localDay(new Date()) }))
        const to = first ?? own
        if (live && to) navigate(`/pages/${to}`, { replace: true })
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
