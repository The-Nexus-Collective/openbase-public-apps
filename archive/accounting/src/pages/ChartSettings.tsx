import { useState } from 'react'
import { OpenBaseError } from '@openbase/app-sdk'
import { useAction } from '@openbase/app-sdk/react'
import { Button, Dialog, Select, Stack, Text, TextField, useStrings } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { accountName, groupPaths, type ChartVersion } from '../../shared/chart-preview'
import { strings } from '../../shared/strings'
import { failure } from './forms'

type Action = 'setAccountGroup' | 'changeAccount' | 'setJournalPrefix'
export type ChartEdit = { action: Action; chart: ChartVersion }
const titles = { setAccountGroup: 'accountGroups', changeAccount: 'accountSettings', setJournalPrefix: 'journalNumbers' } as const
type Props = ChartEdit & {
  book: string
  company: string
  month: string
  stale: boolean
  done: (revision?: number) => void
}

export function ChartSettings({ action, chart, book, company, month, stale, done }: Props) {
  const { t, locale } = useStrings(strings)
  const { run, loading } = useAction<{ revision: number }>(app, action)
  const [error, setError] = useState('')
  const [code, setCode] = useState(action === 'changeAccount' ? chart.accounts[0]?.code ?? '' : '')
  const [newCode, setNewCode] = useState('')
  const [prefix, setPrefix] = useState(chart.journalPrefix)
  const [draft, setDraft] = useState<{ name?: string; namePl?: string; parent?: string; active?: boolean }>({})
  const paths = groupPaths(chart.groups) ?? new Map<string, string>()
  const groups = [...paths].map(([value, name]) => ({ value, label: value + ' · ' + name }))
  const account = action === 'changeAccount' ? chart.accounts.find(a => a.code === code) : undefined
  const group = action === 'setAccountGroup' && code ? chart.groups[code] : undefined
  const name = draft.name ?? account?.name ?? group?.name ?? ''
  const namePl = draft.namePl ?? account?.namePl ?? ''
  const parent = draft.parent ?? account?.group ?? group?.parent ?? ''
  const active = draft.active ?? !account?.inactive
  const select = (value: string) => {
    setCode(value)
    setDraft({})
    setError('')
  }

  async function save() {
    if (loading || stale) return
    const base = { book, revision: chart.revision }
    setError('')
    try {
      const request = action === 'changeAccount' ? { ...base, code, name, namePl, group: parent, active }
        : action === 'setAccountGroup' ? { ...base, code: code || newCode, create: !code, name, parent }
          : { ...base, prefix }
      const result = await run(request)
      done(result.revision)
    } catch (e) {
      setError(e instanceof OpenBaseError && e.status === 409 ? t('chartUpdated') : failure(e, t))
    }
  }

  return (
    <Dialog open title={t(titles[action]) + ' · ' + company} onClose={() => { if (!loading) done() }}>
      <Stack>
        <Text tone="muted">{t('changeHelp')}</Text>
        {action === 'setAccountGroup' && (
          <>
            <Select searchable label={t('group')} value={code} onChange={select}
              options={[{ value: '', label: t('newGroup') }, ...groups]} />
            {!code && <TextField required label={t('groupCode')} description={t('groupHint')} value={newCode} onChange={setNewCode} />}
            <TextField required label={t('groupName')} value={name} onChange={name => setDraft({ ...draft, name })} />
            <Select searchable label={t('parentGroup')} value={parent} onChange={parent => setDraft({ ...draft, parent })}
              options={[{ value: '', label: t('topLevel') }, ...groups.filter(g => g.value !== code)]} />
          </>
        )}
        {account && (
          <>
            <Select searchable label={t('account')} value={code} onChange={select}
              options={chart.accounts.map(a => ({ value: a.code,
                label: accountName(a, locale) + (a.inactive ? ' · ' + t('inactiveAccount') : '') }))} />
            <Text tone="muted">{t('chartExternalId')} · {account.externalId}</Text>
            <TextField required label={t('accountName')} value={name} onChange={name => setDraft({ ...draft, name })} />
            <TextField label={t('accountNamePl')} value={namePl} onChange={namePl => setDraft({ ...draft, namePl })} />
            <Select searchable label={t('group')} value={parent} onChange={parent => setDraft({ ...draft, parent })}
              options={[{ value: '', label: t('noGroup') }, ...groups]} />
            <Select label={t('state')} value={active ? 'active' : 'inactive'}
              onChange={value => setDraft({ ...draft, active: value === 'active' })}
              options={[{ value: 'active', label: t('activeAccount') }, { value: 'inactive', label: t('inactiveAccount') }]} />
            {!active && <Text tone="warning">{t('inactiveHelp')}</Text>}
          </>
        )}
        {action === 'setJournalPrefix' && (
          <>
            <Text>{t('numberHelp')}</Text>
            <TextField required label={t('journalPrefix')} value={prefix} onChange={setPrefix} />
            {prefix.trim() && <Text>{t('numberExample')} · {prefix.trim()}/{month}/0001</Text>}
            <Text tone="warning">{t('numberedLimit')}</Text>
          </>
        )}
        {(stale || error) && <Text tone="danger">{stale ? t('chartUpdated') : error}</Text>}
        <Stack direction="horizontal" wrap justify="end">
          <Button variant="ghost" disabled={loading} onPress={() => done()}>{t('cancel')}</Button>
          <Button variant="primary" loading={loading} disabled={stale || loading} onPress={() => void save()}>{t(action)}</Button>
        </Stack>
      </Stack>
    </Dialog>
  )
}
