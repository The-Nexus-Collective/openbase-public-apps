import { useEffect, useState } from 'react'
import { useAction, useCollection, useMe } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  List,
  ListItem,
  Page,
  Properties,
  Property,
  Section,
  Select,
  Stack,
  Switch,
  Text,
  TextField,
  reviewOutgoingRequests,
  useNavigate,
  useShellContext,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { NETWORKS, SPECS, validSlots, type Channel, type ChannelOptions, type Network } from '../../shared/openpost'
import { useT } from '../i18n'
import { attempt, channelLine, localZone, usePublisher } from '../ui'

function AddChannel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const publisher = usePublisher()
  const shell = useShellContext()
  const find = useAction<ChannelOptions>(app, 'findChannels')
  const add = useAction<Channel>(app, 'addChannel')
  const [network, setNetwork] = useState<Network | ''>('')
  const [options, setOptions] = useState<ChannelOptions | null>(null)
  const [approval, setApproval] = useState(false)

  const load = (n: Network | '') => {
    setOptions(null)
    if (!n) return
    void attempt(find.run({ network: n }), t).then((found) => found && setOptions(found))
  }
  useEffect(() => load(network), [network])

  const waiting = options?.origins.filter((o) => o.status !== 'approved') ?? []
  const canApprove = shell.user?.role === 'admin' && shell.outgoingRequests === true
  const approveNow = () =>
    void reviewOutgoingRequests({ origins: waiting.map((o) => o.origin) }).then((result) => {
      if (result === 'approved') load(network)
    })
  const pick = (account: string, identity: string) =>
    void attempt(add.run({ network, account, identity, approval, timezone: localZone() }), t).then((made) => {
      if (!made) return
      onClose()
      navigate(`/channels/${made.id}`)
    })

  return (
    <Dialog open={open} title={t('addChannel')} size="lg" onClose={onClose} actions={<Button onPress={onClose}>{t('close')}</Button>}>
      <Stack gap="md">
        <Select label={t('network')} value={network} placeholder={t('chooseNetwork')} options={NETWORKS.map((n) => ({ value: n, label: SPECS[n].name }))} onChange={(v) => setNetwork(v as Network)} />
        {find.loading ? <Text tone="muted">{t('loading')}</Text> : null}
        {waiting.length ? (
          <Banner tone={waiting.some((o) => o.status === 'rejected') ? 'danger' : 'warning'} title={t('waitingForAdmin')}>
            {t('waitingForAdminText', { origins: waiting.map((o) => o.origin).join(', ') })}
          </Banner>
        ) : null}
        {waiting.length && canApprove ? (
          <Button variant="primary" icon="check" onPress={approveNow}>
            {t('approveNow')}
          </Button>
        ) : null}
        {options && !options.accounts.length ? <Banner tone="info" title={t('noAccounts')}>{t('noAccountsText', { network: SPECS[options.network].name })}</Banner> : null}
        {options?.accounts.some((a) => a.scope === 'workspace') && publisher ? <Switch label={t('needsApproval')} description={t('needsApprovalHelp')} checked={approval} onChange={setApproval} /> : null}
        {options?.accounts.map((a) => (
          <Section key={a.id} title={a.label} actions={<Badge tone={a.scope === 'workspace' ? 'info' : 'neutral'}>{t(a.scope === 'workspace' ? 'workspaceAccount' : 'ownAccount')}</Badge>}>
            {a.error ? <Banner tone="danger">{a.error}</Banner> : null}
            {a.scope === 'workspace' && !publisher ? <Text tone="muted" size="sm">{t('onlyPublishersAdd')}</Text> : null}
            <List>
              {(a.identities ?? []).map((i) => (
                <ListItem
                  key={i.id}
                  title={i.name}
                  subtitle={i.handle ?? undefined}
                  icon="globe"
                  actions={
                    <Button size="sm" variant="primary" disabled={a.scope === 'workspace' && !publisher} loading={add.loading} onPress={() => pick(a.id, i.id)}>
                      {t('add')}
                    </Button>
                  }
                />
              ))}
            </List>
          </Section>
        ))}
      </Stack>
    </Dialog>
  )
}

export function ChannelsPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const channels = useCollection(app, 'channels', { where: { archived: null }, orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const [adding, setAdding] = useState(false)
  const items = channels.items as unknown as Channel[]
  const visible = items.filter((c) => c.scope === 'workspace' || c.addedBy === me)
  return (
    <Page title={t('channels')} onRefresh={channels.refresh} actions={<Button variant="primary" icon="add" onPress={() => setAdding(true)}>{t('addChannel')}</Button>}>
      {!channels.loading && !visible.length ? <EmptyState icon="globe" title={t('noChannels')} description={t('noChannelsText')} /> : null}
      <List>
        {visible.map((c) => (
          <ListItem
            key={c.id}
            title={c.name}
            subtitle={channelLine(c)}
            icon="globe"
            marker={c.scope === 'personal' ? 'user' : c.approval ? 'lock' : undefined}
            markerLabel={c.scope === 'personal' ? t('ownAccount') : c.approval ? t('needsApproval') : undefined}
            onPress={() => navigate(`/channels/${c.id}`)}
          />
        ))}
      </List>
      {adding ? <AddChannel open={adding} onClose={() => setAdding(false)} /> : null}
    </Page>
  )
}

const DAYS = [1, 2, 3, 4, 5, 6, 0]

export function ChannelPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const me = useMe(app).user?.id
  const publisher = usePublisher()
  const found = useCollection(app, 'channels', { where: { archived: null }, limit: 500 })
  const channel = (found.items as unknown as Channel[]).find((c) => c.id === params.id)
  const update = useAction(app, 'updateChannel')
  const remove = useAction(app, 'removeChannel')
  const [days, setDays] = useState<number[] | null>(null)
  const [times, setTimes] = useState<string | null>(null)
  const [zone, setZone] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)

  if (!channel) {
    return <Page title={t('channel')}>{found.loading ? null : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}</Page>
  }
  const slots = validSlots(channel.slots)
  const manage = channel.scope === 'personal' ? channel.addedBy === me : publisher
  const shownDays = days ?? slots?.days ?? [1, 2, 3, 4, 5]
  const shownTimes = times ?? (slots?.times ?? []).join(', ')
  const shownZone = zone ?? channel.timezone
  const changed = days !== null || times !== null || zone !== null
  const dayName = (d: number) => new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(Date.UTC(2024, 0, 7 + d)))
  const saveTimes = () => {
    const list = shownTimes.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean).map((x) => (/^\d:\d{2}$/.test(x) ? `0${x}` : x))
    void attempt(update.run({ id: channel.id, slots: list.length ? { days: [...shownDays].sort(), times: list } : null, timezone: shownZone }), t).then((ok) => {
      if (!ok) return
      setDays(null)
      setTimes(null)
      setZone(null)
    })
  }
  return (
    <Page
      title={channel.name}
      subtitle={channelLine(channel)}
      actions={
        <>
          {channel.profileUrl ? <Button variant="ghost" icon="external" href={channel.profileUrl}>{t('profile')}</Button> : null}
          {manage ? <Button variant="danger" icon="trash" onPress={() => setRemoving(true)}>{t('removeChannel')}</Button> : null}
        </>
      }
    >
      <Stack gap="lg">
        <Properties>
          <Property label={t('name')} value={channel.name} readOnly={!manage} onChange={(v) => String(v).trim() && void attempt(update.run({ id: channel.id, name: String(v) }), t)} />
          <Property label={t('network')} value={SPECS[channel.network].name} readOnly />
          <Property label={t('account')} value={t(channel.scope === 'workspace' ? 'workspaceAccount' : 'ownAccount')} readOnly />
          <Property label={t('addedBy')} type="person" value={channel.addedBy} readOnly />
        </Properties>
        {channel.scope === 'workspace' ? (
          <Switch label={t('needsApproval')} description={t('needsApprovalHelp')} checked={!!channel.approval} disabled={!manage} onChange={(on) => void attempt(update.run({ id: channel.id, approval: on }), t)} />
        ) : (
          <Text tone="muted">{t('ownChannelText')}</Text>
        )}
        <Section title={t('postingTimes')} description={t('postingTimesHelp')}>
          <Stack direction="horizontal" gap="md" wrap>
            {DAYS.map((d) => (
              <Checkbox key={d} label={dayName(d)} checked={shownDays.includes(d)} disabled={!manage} onChange={(on) => setDays(on ? [...shownDays, d] : shownDays.filter((x) => x !== d))} />
            ))}
          </Stack>
          <Stack direction="horizontal" gap="md" wrap align="end">
            <TextField label={t('times')} description={t('timesHelp')} value={shownTimes} disabled={!manage} onChange={setTimes} />
            <TextField label={t('timezone')} value={shownZone} disabled={!manage} onChange={setZone} />
            {manage ? <Button variant="primary" disabled={!changed} loading={update.loading} onPress={saveTimes}>{t('save')}</Button> : null}
          </Stack>
        </Section>
      </Stack>
      <Dialog
        open={removing}
        title={t('removeChannel')}
        description={t('removeChannelText')}
        onClose={() => setRemoving(false)}
        actions={
          <>
            <Button onPress={() => setRemoving(false)}>{t('cancel')}</Button>
            <Button variant="danger" loading={remove.loading} onPress={() => void attempt(remove.run({ id: channel.id }), t).then((ok) => ok && navigate('/channels'))}>
              {t('removeChannel')}
            </Button>
          </>
        }
      />
    </Page>
  )
}
