import { useMemo, useState } from 'react'
import { useAction, useCollection, useMe } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Page, Select, Stack, Table, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { FormatId, Locale } from '../../shared/catalog'
import { CAMPAIGNS_QUERY, CARDS_QUERY, errorText } from '../data'
import { useFormat, useLang, useStrings } from '../i18n'
import { formatOptions, LANGUAGE_OPTIONS } from '../options'

const TONES = { draft: 'neutral', released: 'info', sending: 'warning', paused: 'warning', done: 'success', stopped: 'danger' } as const

function NewCampaign({ onClose }: { onClose: () => void }) {
  const t = useStrings()
  const lang = useLang()
  const navigate = useNavigate()
  const create = useAction<{ campaign: string; card: string }>(app, 'createCampaign')
  const [name, setName] = useState('')
  const [format, setFormat] = useState<FormatId>('din_lang_landscape')
  const [language, setLanguage] = useState<Locale>(lang)
  return (
    <Dialog
      open
      title={t.campaigns.new}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>{t.common.cancel}</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            loading={create.loading}
            onPress={() =>
              void create
                .run({ name: name.trim(), format, language })
                .then((r) => navigate(`/campaigns/${r.campaign}`))
                .catch((err: unknown) => void notify(errorText(t, err)))
            }
          >
            {t.common.create}
          </Button>
        </>
      }
    >
      <Stack gap="md">
        <TextField label={t.campaigns.name} placeholder={t.campaigns.namePlaceholder} value={name} autoFocus onChange={setName} />
        <Select label={t.create.format} value={format} options={formatOptions(lang)} onChange={(v) => setFormat(v as FormatId)} />
        <Select label={t.back.language} value={language} options={LANGUAGE_OPTIONS} onChange={(v) => setLanguage(v as Locale)} />
      </Stack>
    </Dialog>
  )
}

/** All campaigns of the company, newest first, with their state and size. */
export function CampaignsPage() {
  const t = useStrings()
  const fmt = useFormat()
  const me = useMe(app)
  const navigate = useNavigate()
  const { items: campaigns, loading } = useCollection(app, 'campaigns', CAMPAIGNS_QUERY)
  const { items: cards } = useCollection(app, 'cards', CARDS_QUERY)
  const { items: sends } = useCollection(app, 'sends', { limit: 20000 })
  const [creating, setCreating] = useState(false)
  const sizes = useMemo(() => {
    const cardOf = new Map(cards.filter((c) => c.campaign).map((c) => [c.id, c.campaign!]))
    const m = new Map<string, { total: number; sent: number }>()
    for (const s of sends) {
      const campaign = cardOf.get(s.card)
      if (!campaign) continue
      const v = m.get(campaign) ?? { total: 0, sent: 0 }
      m.set(campaign, { total: v.total + 1, sent: v.sent + (s.status === 'sent' ? 1 : 0) })
    }
    return m
  }, [cards, sends])

  if (me.access && !me.access.roles.includes('campaigns')) {
    return (
      <Page title={t.titles.campaigns} icon="megaphone">
        <EmptyState icon="lock" title={t.contacts.noRole} />
      </Page>
    )
  }
  return (
    <Page title={t.titles.campaigns} icon="megaphone" width="wide" actions={<Button variant="primary" icon="plus" onPress={() => setCreating(true)}>{t.campaigns.new}</Button>}>
      {!loading && !campaigns.length ? (
        <Stack gap="md" align="center">
          <EmptyState icon="megaphone" title={t.campaigns.empty} description={t.campaigns.emptyText} />
          <Button variant="primary" icon="plus" onPress={() => setCreating(true)}>{t.campaigns.new}</Button>
        </Stack>
      ) : (
        <Table
          onRowPress={(id) => navigate(`/campaigns/${id}`)}
          columns={[
            { key: 'name', label: t.campaigns.name },
            { key: 'status', label: t.campaigns.status, type: 'badge', tones: Object.fromEntries(Object.entries(TONES).map(([k, v]) => [t.campaigns.states[k] ?? k, v])) },
            { key: 'recipients', label: t.campaigns.recipients, type: 'number' },
            { key: 'sent', label: t.send.states.sent ?? '', type: 'number' },
            { key: 'created', label: t.campaigns.created },
          ]}
          rows={campaigns.map((c) => ({
            id: c.id,
            name: c.name,
            status: t.campaigns.states[c.status] ?? c.status,
            recipients: sizes.get(c.id)?.total ?? 0,
            sent: sizes.get(c.id)?.sent ?? 0,
            created: fmt.day(c.createdAt),
          }))}
        />
      )}
      {creating ? <NewCampaign onClose={() => setCreating(false)} /> : null}
    </Page>
  )
}
