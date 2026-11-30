import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Button,
  Card,
  Chart,
  Dialog,
  EmptyState,
  Form,
  Grid,
  Link,
  notify,
  Page,
  Progress,
  Section,
  SegmentedControl,
  Select,
  Stack,
  Stat,
  StateActions,
  Switch,
  Table,
  Text,
  TextField,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../openbase.app'

type EngineRow = { engine: string; label: string; route: string; state: 'on' | 'needs_setup' | 'off' | 'unavailable'; note: string }
type Sov = {
  answers: number
  mentions: number
  citations: number
  mentionRatePct: number
  citationRatePct: number
  shareOfVoicePct: number
  competitors: Array<{ name: string; count: number; sharePct: number }>
}
type QuestionRow = {
  id: string
  query: string
  market: string
  language: string
  status: 'active' | 'paused' | 'archived'
  position: number | null
  change: number | null
  positionSource: string | null
  mentioned: boolean | null
  cited: boolean | null
  engines: string
  competitors: string
  lastCheckedAt: string | null
}
type MarketOption = { value: string; label: string; countryCode: string | null; languageCode: string | null; supported: boolean }
type Insights = {
  settings: {
    brandDomain: string
    brandName: string
    brandAliases: string
    competitors: string
    rankProvider: 'dataforseo' | 'web_search'
    rankSource: string
    hasSearchAccount: boolean
    approval: 'approved' | 'pending' | 'rejected' | 'not_requested'
    rankDepth: number
    askApps: boolean
    monthlyBudgetUsd: number
    spentUsd: number
    budgetReachedAt: string | null
    weeklySummary: string | null
    weeklySummaryAt: string | null
  }
  engines: EngineRow[]
  lastWeek: Sov
  competitors: Sov['competitors']
  positions: { tracked: number; top3: number; top10: number; top20: number }
  trend: Array<{ week: string; answers: number; mentionRatePct: number | null; citationRatePct: number | null; shareOfVoicePct: number | null; averagePosition: number | null }>
  rows: QuestionRow[]
  run: { id: string; kind: string; status: string; totalPrompts: number; processedPrompts: number; waitingAnswers: number; budgetReached: boolean; summary: string | null } | null
  markets: MarketOption[]
  countries: Array<{ value: string; label: string }>
}
type Answer = {
  id: string
  engine: string
  engineLabel: string
  checkedAt: string
  mentioned: boolean
  cited: boolean
  competitors: string[]
  sources: string[]
  sourcesFrom: 'engine' | 'answer_text' | null
  answer: string
  missing: string | null
}
type History = {
  prompt: { id: string; query: string; market: string; targetDomain: string; status: string }
  positions: Array<{ checkedAt: string; position: number; depth: number; source: string; url: string | null; topDomains: string; note: string | null }>
  latest: Answer[]
  weeks: Array<{ week: string; byEngine: Record<string, { mentioned: boolean; cited: boolean } | undefined> }>
  answers: Answer[]
}

const WATCHED = ['visibilityPrompts', 'citationLogs', 'rankChecks', 'visibilityRuns', 'answerTasks', 'integrations'] as const
const ENGINE_TONE = { on: 'success', needs_setup: 'warning', off: 'neutral', unavailable: 'danger' } as const
const ENGINE_STATE = { on: 'On', needs_setup: 'Needs setup', off: 'Off', unavailable: 'Not available' } as const
const APPROVAL = { approved: 'approved', pending: 'waiting for an admin to approve api.dataforseo.com', rejected: 'rejected by an admin', not_requested: 'not requested yet' } as const

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

function positionText(row: { position: number | null; lastCheckedAt?: string | null }): string {
  if (row.position === null || row.position === undefined) return 'Not checked'
  return row.position > 0 ? `#${row.position}` : 'Not found'
}

function changeText(change: number | null): string {
  if (change === null || change === 0) return ''
  return change > 0 ? `▲ ${change > 80 ? 'new' : change}` : `▼ ${change < -80 ? 'lost' : Math.abs(change)}`
}

function yesNo(value: boolean | null): string {
  return value === null ? '–' : value ? 'Yes' : 'No'
}

export function VisibilityPage() {
  const navigate = useNavigate()
  const me = useMe(app)
  const isAdmin = me.user?.role === 'admin'
  const [country, setCountry] = useState('')
  const insights = useReadAction<Insights>(app, 'visibilityInsights', country ? { countryCode: country } : {}, { collections: WATCHED })
  const sweep = useAction(app, 'startVisibilitySweep')
  const stop = useAction(app, 'stopVisibilityRun')
  const summary = useAction(app, 'writeWeeklySummary')
  const [adding, setAdding] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [openQuestion, setOpenQuestion] = useState<string | null>(null)
  const prompts = useCollection(app, 'visibilityPrompts', { where: { status: { in: ['active', 'paused'] } }, limit: 200 })
  const openRecord = prompts.items.find((p) => p.id === openQuestion) ?? null

  const d = insights.data
  const run = d?.run
  const busy = run && (run.status === 'running' || run.status === 'collecting')

  return (
    <Page
      title="Visibility"
      subtitle="What AI answer engines and Google show your buyers, market by market"
      icon="chart"
      width="wide"
      onRefresh={() => insights.refresh()}
      actions={
        <Stack direction="horizontal">
          {isAdmin ? (
            <Button variant="ghost" icon="settings" onPress={() => setSettingsOpen(true)}>
              Settings
            </Button>
          ) : null}
          <Button variant="secondary" icon="file" onPress={() => navigate('/pages')}>
            Answer pages
          </Button>
          <Button
            variant="secondary"
            icon="refresh"
            disabled={Boolean(busy) || !d?.rows.length}
            loading={sweep.loading}
            onPress={() => {
              void sweep.run(country ? { countryCode: country } : {}).then(() => notify('Checking all questions now'))
            }}
          >
            Check all now
          </Button>
          <Button variant="primary" icon="add" onPress={() => setAdding(true)}>
            Add question
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        {d && !d.settings.brandDomain ? (
          <Banner tone="warning" title="Tell the app which brand to look for">
            {isAdmin ? 'Open Settings and enter your website, brand name and competitors.' : 'An admin enters your website, brand name and competitors in the settings.'}
          </Banner>
        ) : null}

        {busy && run ? (
          <Card>
            <Stack direction="horizontal" justify="between" align="center">
              <Stack>
                <Text weight="semibold">
                  {run.status === 'running'
                    ? `Checking ${run.processedPrompts} of ${run.totalPrompts} ${run.totalPrompts === 1 ? 'question' : 'questions'}…`
                    : `Waiting for ${run.waitingAnswers} ChatGPT and Gemini ${run.waitingAnswers === 1 ? 'answer' : 'answers'}`}
                </Text>
                <Text tone="muted" size="sm">
                  {run.status === 'running' ? 'A few questions at a time, so no service is asked too often.' : 'These apps answer within about 45 minutes; results appear as they arrive.'}
                </Text>
              </Stack>
              <Button variant="ghost" loading={stop.loading} onPress={() => void stop.run({ runId: run.id })}>
                Stop
              </Button>
            </Stack>
            {run.status === 'running' ? <Progress value={run.processedPrompts} max={Math.max(1, run.totalPrompts)} /> : null}
          </Card>
        ) : null}

        <Grid columns={4}>
          <Stat label="Named in AI answers" value={`${d?.lastWeek.mentionRatePct ?? 0}%`} hint={`${d?.lastWeek.mentions ?? 0} of ${d?.lastWeek.answers ?? 0} answers, last 7 days`} />
          <Stat label="Linked as a source" value={`${d?.lastWeek.citationRatePct ?? 0}%`} hint={`${d?.lastWeek.citations ?? 0} answers link your website`} />
          <Stat label="Share of voice" value={`${d?.lastWeek.shareOfVoicePct ?? 0}%`} hint="You among all brands the answers name" />
          <Stat label="Google top 10" value={`${d?.positions.top10 ?? 0} of ${d?.positions.tracked ?? 0}`} hint={d?.settings.rankSource ?? ''} />
        </Grid>

        {d?.settings.weeklySummary ? (
          <Card>
            <Section
              title="This week"
              description={d.settings.weeklySummaryAt ? `Written ${shortDate(d.settings.weeklySummaryAt)}` : undefined}
              actions={
                <Button variant="ghost" size="sm" icon="refresh" loading={summary.loading} onPress={() => void summary.run({})}>
                  Write again
                </Button>
              }
            >
              <Stack gap="sm">
                {d.settings.weeklySummary.split('\n').map((line) => (
                  <Text key={line}>{line}</Text>
                ))}
              </Stack>
            </Section>
          </Card>
        ) : null}

        <Section title="Questions and keywords" actions={<Select value={country} onChange={setCountry} placeholder="All markets" options={[{ value: '', label: 'All markets' }, ...(d?.countries ?? [])]} />}>
          {d && d.rows.length === 0 ? (
            <EmptyState
              icon="search"
              title="No questions tracked yet"
              description="Add the questions your buyers ask an AI assistant or type into Google, for each market you sell in. Every week the app asks the AI engines and checks Google, and shows whether your brand is named, linked and where it ranks."
            />
          ) : (
            <Table
              columns={[
                { key: 'query', label: 'Question or keyword', width: 'lg' },
                { key: 'market', label: 'Market', width: 'sm' },
                { key: 'position', label: 'Google', width: 'sm' },
                { key: 'change', label: 'Change', width: 'sm' },
                { key: 'mentioned', label: 'Named by AI', type: 'badge', tones: { Yes: 'success', No: 'warning', '–': 'neutral' } },
                { key: 'cited', label: 'Linked by AI', type: 'badge', tones: { Yes: 'success', No: 'neutral', '–': 'neutral' } },
                { key: 'competitors', label: 'Named instead', width: 'md' },
                { key: 'lastCheckedAt', label: 'Checked', type: 'relative' },
              ]}
              rows={(d?.rows ?? []).map((r) => ({
                id: r.id,
                query: r.status === 'paused' ? `${r.query} (paused)` : r.query,
                market: r.market || 'Pick a market',
                position: positionText(r),
                change: changeText(r.change),
                mentioned: yesNo(r.mentioned),
                cited: yesNo(r.cited),
                competitors: r.competitors,
                lastCheckedAt: r.lastCheckedAt,
              }))}
              onRowPress={setOpenQuestion}
              openRowLabel="Show results"
            />
          )}
        </Section>

        {d && d.trend.length > 0 ? (
          <Grid columns={2}>
            <Card>
              <Section title="AI answers over time" description="Share of answers that name you, link you, and your share of voice, per week">
                <Chart
                  type="line"
                  height={220}
                  unit="%"
                  x={d.trend.map((t) => shortDate(t.week))}
                  series={[
                    { name: 'Named', values: d.trend.map((t) => t.mentionRatePct) },
                    { name: 'Linked', values: d.trend.map((t) => t.citationRatePct) },
                    { name: 'Share of voice', values: d.trend.map((t) => t.shareOfVoicePct) },
                  ]}
                />
              </Section>
            </Card>
            <Card>
              <Section title="Average Google position" description="Of the keywords found; lower is better">
                <Chart type="line" height={220} x={d.trend.map((t) => shortDate(t.week))} series={[{ name: 'Average position', values: d.trend.map((t) => t.averagePosition) }]} />
              </Section>
            </Card>
          </Grid>
        ) : null}

        {d && d.competitors.length > 0 ? (
          <Card>
            <Section title="Who AI answers name, last 4 weeks" description="Share of all brand mentions in the answers">
              <Chart
                type="bar"
                height={200}
                unit="%"
                x={[d.settings.brandName || 'You', ...d.competitors.map((c) => c.name)]}
                series={[{ name: 'Share of mentions', values: [d.lastWeek.shareOfVoicePct, ...d.competitors.map((c) => c.sharePct)], colors: ['#16a34a', ...d.competitors.map(() => null)] }]}
              />
            </Section>
          </Card>
        ) : null}

        {d ? (
          <Card>
            <Section title="Where the answers come from">
              <Table
                columns={[
                  { key: 'label', label: 'Engine', width: 'sm' },
                  { key: 'route', label: 'How it is asked', width: 'lg' },
                  { key: 'state', label: 'Status', type: 'badge', tones: { On: 'success', 'Needs setup': 'warning', Off: 'neutral', 'Not available': 'danger' } },
                  { key: 'note', label: '', width: 'md' },
                ]}
                rows={[
                  ...d.engines.map((e) => ({ id: e.engine, label: e.label, route: e.route, state: ENGINE_STATE[e.state], note: e.note })),
                  {
                    id: 'positions',
                    label: 'Google positions',
                    route: d.settings.rankProvider === 'dataforseo' ? `Top ${d.settings.rankDepth} on Google in each market, through DataForSEO.` : 'The built-in web search, as a fallback: close to Google, not the same.',
                    state: 'On',
                    note: d.settings.rankSource,
                  },
                ]}
              />
              {d.engines.some((e) => e.state === 'needs_setup') ? (
                <Text tone="muted" size="sm">
                  {isAdmin ? 'Add a DataForSEO account in Settings for Google positions per market, the AI Overview and the ChatGPT and Gemini apps.' : 'An admin can add a DataForSEO account for Google positions per market, the AI Overview and the ChatGPT and Gemini apps.'}
                </Text>
              ) : null}
            </Section>
          </Card>
        ) : null}
      </Stack>

      <AddQuestionDialog open={adding} markets={d?.markets ?? []} onClose={() => setAdding(false)} />
      {isAdmin && d ? <SettingsDialog open={settingsOpen} settings={d.settings} onClose={() => setSettingsOpen(false)} /> : null}
      <QuestionDialog id={openQuestion} record={openRecord} markets={d?.markets ?? []} busy={Boolean(busy)} onClose={() => setOpenQuestion(null)} />
    </Page>
  )
}

function marketInput(value: string): { market?: string; countryCode?: string } {
  if (value.startsWith('market:')) return { market: value.slice('market:'.length) }
  if (value.startsWith('country:')) return { countryCode: value.slice('country:'.length) }
  return {}
}

function marketChoices(markets: MarketOption[]) {
  return markets
    .filter((m) => m.supported)
    .map((m) => ({ value: m.value, label: m.label, description: m.value.startsWith('market:') ? 'Playbooks market' : undefined }))
}

function AddQuestionDialog({ open, markets, onClose }: { open: boolean; markets: MarketOption[]; onClose: () => void }) {
  const create = useAction(app, 'createVisibilityPrompt')
  const [query, setQuery] = useState('')
  const [market, setMarket] = useState('')
  const [website, setWebsite] = useState('')
  const unsupported = markets.filter((m) => !m.supported)
  return (
    <Dialog
      open={open}
      title="Add a question or keyword"
      description="Write it the way a buyer would ask an AI assistant or type it into Google, in the language of the market."
      onClose={onClose}
      actions={
        <Button type="submit" variant="primary" loading={create.loading} disabled={!query.trim() || !market}>
          Add
        </Button>
      }
    >
      <Form
        onSubmit={() => {
          void create.run({ query, ...marketInput(market), ...(website.trim() ? { targetDomain: website.trim() } : {}) }).then(() => {
            setQuery('')
            setWebsite('')
            onClose()
            void notify('Added. It is checked every Monday, or now with Check.')
          })
        }}
      >
        <Stack>
          <TextField label="Question or keyword" value={query} onChange={setQuery} placeholder="Which CRM is best for a 20-person agency?" required autoFocus />
          <Select label="Market" value={market} onChange={setMarket} options={marketChoices(markets)} placeholder="Pick a market or country" searchable />
          {unsupported.length > 0 ? <Text tone="muted" size="sm">{`Not available yet: ${unsupported.map((m) => m.label).join(', ')}.`}</Text> : null}
          <TextField label="Website to measure" value={website} onChange={setWebsite} placeholder="Your website, unless this market has its own" />
        </Stack>
      </Form>
    </Dialog>
  )
}

type PromptRecord = ReturnType<typeof useCollection<(typeof app)['collections'], 'visibilityPrompts'>>['items'][number]

function QuestionDialog({ id, record, markets, busy, onClose }: { id: string | null; record: PromptRecord | null; markets: MarketOption[]; busy: boolean; onClose: () => void }) {
  const history = useReadAction<History>(app, 'promptHistory', id ? { promptId: id } : null, { collections: WATCHED })
  const check = useAction(app, 'checkPromptVisibility')
  const move = useAction(app, 'setPromptMarket')
  const [market, setMarket] = useState('')
  const h = history.data

  return (
    <Dialog
      open={id !== null}
      title={h?.prompt.query ?? 'Results'}
      description={h ? `${h.prompt.market || 'No market yet'} · measured for ${h.prompt.targetDomain}` : undefined}
      side="right"
      size="xl"
      onClose={onClose}
      header={
        record ? (
          <Stack direction="horizontal">
            {h?.prompt.status === 'active' ? (
              <Button
                variant="primary"
                size="sm"
                icon="refresh"
                disabled={busy}
                loading={check.loading}
                onPress={() => void check.run({ promptId: record.id }).then(() => notify('Checking now'))}
              >
                Check now
              </Button>
            ) : null}
            <StateActions app={app} collection="visibilityPrompts" record={record} />
          </Stack>
        ) : undefined
      }
    >
      {h ? (
        <Stack gap="lg">
          {!h.prompt.market ? (
            <Banner tone="warning" title="Pick the market for this question">
              <Stack direction="horizontal" align="end">
                <Select value={market} onChange={setMarket} options={marketChoices(markets)} placeholder="Market or country" searchable />
                <Button variant="secondary" disabled={!market} loading={move.loading} onPress={() => void move.run({ promptId: h.prompt.id, ...marketInput(market) })}>
                  Save
                </Button>
              </Stack>
            </Banner>
          ) : null}

          <Section title="Google position">
            {h.positions.length === 0 ? (
              <Text tone="muted">Not checked yet.</Text>
            ) : (
              <Stack>
                <Chart
                  type="line"
                  height={180}
                  label="Google position per check; lower is better, 0 means not found"
                  x={h.positions.map((p) => shortDate(p.checkedAt))}
                  series={[{ name: 'Position', values: h.positions.map((p) => (p.position > 0 ? p.position : null)) }]}
                />
                {(() => {
                  const last = h.positions[h.positions.length - 1]
                  if (!last) return null
                  return (
                    <Text size="sm" tone="muted">
                      {`${last.position > 0 ? `#${last.position}` : `Not in the top ${last.depth}`} on ${shortDate(last.checkedAt)} · ${last.source}${last.topDomains ? ` · top results: ${last.topDomains}` : ''}${last.note ? ` · ${last.note}` : ''}`}
                    </Text>
                  )
                })()}
              </Stack>
            )}
          </Section>

          {h.weeks.length > 0 ? (
            <Section title="Named and linked, week by week">
              <Table
                columns={[{ key: 'week', label: 'Week of', width: 'sm' }, ...h.latest.map((a) => ({ key: a.engine, label: a.engineLabel, type: 'badge' as const, tones: { Linked: 'success' as const, Named: 'info' as const, 'Not named': 'warning' as const } }))]}
                rows={h.weeks.map((w) => ({
                  id: w.week,
                  week: shortDate(w.week),
                  ...Object.fromEntries(h.latest.map((a) => {
                    const v = w.byEngine[a.engine]
                    return [a.engine, v ? (v.cited ? 'Linked' : v.mentioned ? 'Named' : 'Not named') : '']
                  })),
                }))}
              />
            </Section>
          ) : null}

          <Section title="Latest answers">
            {h.latest.length === 0 ? <Text tone="muted">No AI answers yet.</Text> : null}
            <Stack>
              {h.latest.map((a) => (
                <Card key={a.id}>
                  <Stack gap="sm">
                    <Stack direction="horizontal" justify="between" align="center">
                      <Text weight="semibold">{a.engineLabel}</Text>
                      <Text tone="muted" size="sm">{shortDate(a.checkedAt)}</Text>
                    </Stack>
                    {a.missing ? (
                      <Text tone="muted">{a.missing}</Text>
                    ) : (
                      <>
                        <Stack direction="horizontal">
                          <Badge tone={a.mentioned ? 'success' : 'warning'}>{a.mentioned ? 'Names you' : 'Does not name you'}</Badge>
                          <Badge tone={a.cited ? 'success' : 'neutral'}>{a.cited ? 'Links your website' : 'No link to you'}</Badge>
                          {a.competitors.length ? <Badge tone="info">{`Also names ${a.competitors.join(', ')}`}</Badge> : null}
                        </Stack>
                        <Text size="sm">{a.answer.length > 1_500 ? `${a.answer.slice(0, 1_500)}…` : a.answer}</Text>
                        {a.sources.length ? (
                          <Stack gap="sm">
                            <Text size="sm" weight="semibold">{a.sourcesFrom === 'answer_text' ? 'Pages it listed as sources' : 'Sources it cited'}</Text>
                            {a.sources.slice(0, 10).map((url) => (
                              <Link key={url} href={url}>
                                {url}
                              </Link>
                            ))}
                          </Stack>
                        ) : null}
                      </>
                    )}
                  </Stack>
                </Card>
              ))}
            </Stack>
          </Section>
        </Stack>
      ) : null}
    </Dialog>
  )
}

function SettingsDialog({ open, settings, onClose }: { open: boolean; settings: Insights['settings']; onClose: () => void }) {
  const brand = useAction(app, 'configureRankings')
  const search = useAction(app, 'configureSearchData')
  const [domain, setDomain] = useState(settings.brandDomain)
  const [name, setName] = useState(settings.brandName)
  const [aliases, setAliases] = useState(settings.brandAliases)
  const [competitors, setCompetitors] = useState(settings.competitors)
  const [provider, setProvider] = useState<'dataforseo' | 'web_search'>(settings.rankProvider)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [depth, setDepth] = useState(String(settings.rankDepth))
  const [budget, setBudget] = useState(String(settings.monthlyBudgetUsd))
  const [askApps, setAskApps] = useState(settings.askApps)

  return (
    <Dialog open={open} title="Settings" side="right" size="lg" onClose={onClose}>
      <Stack gap="lg">
        <Form
          onSubmit={() => {
            void brand.run({ brandDomain: domain, brandName: name, brandAliases: aliases, competitors, allowAiCrawlersOnDomain: true }).then(() => notify('Brand saved'))
          }}
        >
          <Section title="Your brand" description="What the answers and search results are checked for.">
            <Stack>
              <TextField label="Website" value={domain} onChange={setDomain} placeholder="example.com" required />
              <TextField label="Brand or product name" value={name} onChange={setName} placeholder="Example" />
              <TextField label="Other names or websites" value={aliases} onChange={setAliases} placeholder="Example App, example.de" />
              <TextField label="Competitors" multiline value={competitors} onChange={setCompetitors} placeholder="One per line or comma separated: names or websites" />
              <Text tone="muted" size="sm">Saving also lets AI crawlers (GPTBot, ClaudeBot, PerplexityBot) read your answer pages on this domain.</Text>
              <Button type="submit" variant="primary" loading={brand.loading}>
                Save brand
              </Button>
            </Stack>
          </Section>
        </Form>

        <Form
          onSubmit={() => {
            void search
              .run({
                rankProvider: provider,
                ...(login.trim() ? { login: login.trim() } : {}),
                ...(password ? { password } : {}),
                rankDepth: Number(depth),
                monthlyBudgetUsd: Number(budget) || 0,
                askApps,
              })
              .then((res) => {
                setPassword('')
                const approval = (res as { approval?: keyof typeof APPROVAL }).approval
                void notify(provider === 'dataforseo' && approval !== 'approved' ? 'Saved. An admin approves api.dataforseo.com under Admin, Outgoing requests.' : 'Search data saved')
              })
          }}
        >
          <Section title="Google positions and AI apps" description="Perplexity is always asked. A DataForSEO account adds Google positions per market, the Google AI Overview and the ChatGPT and Gemini apps.">
            <Stack>
              <SegmentedControl
                value={provider}
                onChange={(v) => setProvider(v === 'dataforseo' ? 'dataforseo' : 'web_search')}
                options={[
                  { value: 'dataforseo', label: 'DataForSEO account' },
                  { value: 'web_search', label: 'Built-in web search only' },
                ]}
              />
              {provider === 'dataforseo' ? (
                <>
                  <TextField label="API login" value={login} onChange={setLogin} placeholder={settings.hasSearchAccount ? 'Saved; enter a new one to change it' : 'From dataforseo.com, API access'} />
                  <TextField label="API password" type="password" value={password} onChange={setPassword} placeholder={settings.hasSearchAccount ? 'Saved' : ''} />
                  <Select
                    label="Positions checked"
                    value={depth}
                    onChange={setDepth}
                    options={[
                      { value: '20', label: 'Top 20' },
                      { value: '50', label: 'Top 50' },
                      { value: '100', label: 'Top 100' },
                    ]}
                  />
                  <TextField label="Monthly limit" type="number" prefix="$" value={budget} onChange={setBudget} description={`Spent this month: $${settings.spentUsd.toFixed(2)}. Checks use the built-in web search once the limit is reached.`} />
                  <Switch label="Also ask the ChatGPT and Gemini apps" checked={askApps} onChange={setAskApps} description="About $0.0012 per question and app" />
                  <Text tone="muted" size="sm">{`Access to api.dataforseo.com: ${APPROVAL[settings.approval]}.`}</Text>
                  {settings.budgetReachedAt ? <Banner tone="warning" title="Monthly limit reached">{`Reached on ${shortDate(settings.budgetReachedAt)}. Raise the limit to use DataForSEO again this month.`}</Banner> : null}
                </>
              ) : null}
              <Button type="submit" variant="primary" loading={search.loading}>
                Save
              </Button>
            </Stack>
          </Section>
        </Form>
      </Stack>
    </Dialog>
  )
}

type OverviewData = { trackedPromptsCount: number; mentionRatePct: number; citationSharePct: number; top10Count: number; publishedPagesCount: number }

export function VisibilityPulseWidget() {
  const snap = useReadAction<OverviewData>(app, 'rankingsOverview', {}, { collections: ['visibilityPrompts', 'seoPages'] })
  const d = snap.data
  return (
    <Card>
      <Grid columns={2}>
        <Stat label="Named in AI answers" value={`${d?.mentionRatePct ?? 0}%`} hint={`${d?.trackedPromptsCount ?? 0} questions`} />
        <Stat label="Google top 10" value={String(d?.top10Count ?? 0)} hint={`${d?.publishedPagesCount ?? 0} answer pages live`} />
      </Grid>
    </Card>
  )
}
