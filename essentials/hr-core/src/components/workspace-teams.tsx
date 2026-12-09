import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Section, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { KeepingStatus } from '../../shared/kept-teams'
import { attempt } from '../hr'
import { useT, type Key } from '../i18n'
import { Help } from '../help'

type Last = { status: KeepingStatus; sentAt: string; teams: number; people: number; managers: number; message: string | null }
type Data = { last: Last | null; missing: { id: string; name: string; members: number }[] }

const STATUS: Record<KeepingStatus, Key> = {
  applied: 'keepingApplied',
  held: 'keepingHeld',
  proposed: 'keepingProposed',
  notChosen: 'keepingNotChosen',
  failed: 'keepingFailed',
}

/** Whether the workspace's departments follow HR Core (ADR 0045), and the buttons to send the teams now or take over the workspace's own. */
export function WorkspaceTeams() {
  const { t, locale } = useT()
  const { data } = useReadAction<Data>(app, 'workspaceTeams', {}, { collections: ['teamKeeping', 'teams'] })
  const send = useAction(app, 'sendTeamsToWorkspace')
  const take = useAction(app, 'importWorkspaceTeams')
  const last = data?.last ?? null
  const missing = data?.missing ?? []
  const when = last ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(last.sentAt)) : null
  return (
    <Section
      title={t('workspaceTeams')}
      description={t('workspaceTeamsHint')}
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          <Help area="workspaceTeams" />
          <Button icon="send" loading={send.loading} onPress={() => void attempt(() => send.run({}))}>
            {t('sendTeams')}
          </Button>
        </Stack>
      }
    >
      <Stack gap="sm">
        <Text tone={last?.status === 'failed' ? 'danger' : last?.status === 'applied' ? undefined : 'muted'}>
          {last ? t(STATUS[last.status], { message: last.message ?? '' }) : t('keepingNever')}
        </Text>
        {last && when ? <Text tone="muted">{t('keepingCounts', { teams: last.teams, people: last.people, managers: last.managers, date: when })}</Text> : null}
        {missing.length ? (
          <Stack gap="xs">
            <Text>{t('workspaceOnly', { names: missing.map((m) => m.name).join(', ') })}</Text>
            <Button icon="add" loading={take.loading} onPress={() => void attempt(() => take.run({}))}>
              {t('takeOverTeams')}
            </Button>
          </Stack>
        ) : null}
      </Stack>
    </Section>
  )
}
