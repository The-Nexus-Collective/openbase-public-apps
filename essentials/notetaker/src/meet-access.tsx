import { useEffect, useRef } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { MeetAccess, Mode } from '../shared/notes'
import { useT } from './i18n'

const RECHECK_MS = 15_000

/** Asks once whether Meet lets Notetaker transcribe, and again while it does not, so the warning goes away soon after an admin allows it. */
export function useMeetAccessCheck(mode: Mode | undefined, access: MeetAccess | undefined, meeting?: string) {
  const check = useAction(app, 'checkMeetAccess')
  const run = useRef(() => {})
  run.current = () => void check.run(meeting ? { meeting } : {}).catch(() => {})
  const on = mode !== undefined && mode !== 'off'
  const denied = access === 'denied'
  useEffect(() => {
    if (on) run.current()
  }, [on, meeting])
  useEffect(() => {
    if (!on || !denied) return
    const timer = setInterval(() => run.current(), RECHECK_MS)
    return () => clearInterval(timer)
  }, [on, denied])
}

export function MeetAccessWarning() {
  const { t } = useT()
  return (
    <Banner tone="warning" title={t('meetDenied')}>
      <Text size="sm">{t('meetDeniedHint')}</Text>
    </Banner>
  )
}
