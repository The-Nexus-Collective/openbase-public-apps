import { useState } from 'react'
import { useAction, useCollection, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Button,
  Card,
  Chart,
  Dialog,
  EmptyState,
  Form,
  Grid,
  Link,
  mountApp,
  notify,
  Page,
  Properties,
  Property,
  Section,
  Select,
  Stack,
  Stat,
  StateActions,
  Table,
  Text,
  TextField,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../openbase.app'

type FormChoices = {
  markets: { value: string; label: string }[]
  messages: { value: string; label: string; market: string | null }[]
}

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'de', label: 'German' },
  { value: 'fr', label: 'French' },
  { value: 'es', label: 'Spanish' },
  { value: 'it', label: 'Italian' },
  { value: 'nl', label: 'Dutch' },
  { value: 'pl', label: 'Polish' },
  { value: 'nb', label: 'Norwegian' },
  { value: 'sv', label: 'Swedish' },
  { value: 'da', label: 'Danish' },
]

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

type OverviewData = {
  trackedPromptsCount: number
  aiCitedCount: number
  citationSharePct: number
  totalChecks: number
  publishedPagesCount: number
  draftPagesCount: number
  auditsCount: number
  liveCalculatorsCount: number
}

function VisibilityPage() {
  const navigate = useNavigate()
  const snap = useReadAction<OverviewData>(app, 'rankingsOverview', {}, {
    collections: ['visibilityPrompts', 'citationLogs', 'seoPages', 'urlAudits', 'calculators'],
  })
  const prompts = useCollection(app, 'visibilityPrompts', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const createPrompt = useAction(app, 'createVisibilityPrompt')
  const checkPrompt = useAction(app, 'checkPromptVisibility')
  const configure = useAction(app, 'configureRankings')
  const me = useMe(app)

  const [openPrompt, setOpenPrompt] = useState(false)
  const [openCfg, setOpenCfg] = useState(false)
  const [query, setQuery] = useState('')
  const [targetDomain, setTargetDomain] = useState('')
  const [brandDomain, setBrandDomain] = useState('')

  const d = snap.data

  return (
    <Page
      title="SEO & AI Citations"
      subtitle="Organic search positions and generative answer-engine share of voice (GEO/AEO)"
      icon="chart"
      onRefresh={() => {
        snap.refresh()
        void prompts.refresh()
      }}
      actions={
        <Stack direction="horizontal">
          {me.user?.role === 'admin' ? (
            <Button variant="ghost" icon="settings" onPress={() => setOpenCfg(true)}>
              Domain & Crawlers
            </Button>
          ) : null}
          <Button variant="secondary" icon="file" onPress={() => navigate('/pages')}>
            Authority Pages
          </Button>
          <Button variant="primary" icon="add" onPress={() => setOpenPrompt(true)}>
            Track Prompt
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        <Grid columns={4}>
          <Stat label="Tracked prompts" value={String(d?.trackedPromptsCount ?? 0)} hint={`${d?.totalChecks ?? 0} checks logged`} />
          <Stat label="AI citation share" value={`${d?.citationSharePct ?? 0}%`} tone="success" hint={`${d?.aiCitedCount ?? 0} prompts cited`} />
          <Stat label="Published pages" value={String(d?.publishedPagesCount ?? 0)} hint={`${d?.draftPagesCount ?? 0} drafts`} />
          <Stat label="Live calculators" value={String(d?.liveCalculatorsCount ?? 0)} hint={`${d?.auditsCount ?? 0} URL audits`} />
        </Grid>

        {prompts.items.length > 0 ? (
          <Card>
            <Section title="Citation & Authority Footprint">
              <Chart
                type="bar"
                height={180}
                x={['Tracked Prompts', 'AI Cited', 'Published Pages', 'Live Calculators']}
                series={[
                  {
                    name: 'Count',
                    values: [
                      d?.trackedPromptsCount ?? 0,
                      d?.aiCitedCount ?? 0,
                      d?.publishedPagesCount ?? 0,
                      d?.liveCalculatorsCount ?? 0,
                    ],
                    color: '#4338ca',
                  },
                ]}
              />
            </Section>
          </Card>
        ) : null}

        <Section title="Tracked Organic & GEO Prompts">
          {prompts.items.length === 0 ? (
            <EmptyState icon="search" title="No SEO or AI prompts tracked yet" description="Add buyer evaluation queries to track organic rank and AI citations." />
          ) : (
            <Stack>
              {prompts.items.map((p) => (
                <Card key={p.id}>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Stack>
                      <Stack direction="horizontal" align="center">
                        <Badge tone={p.latestAiCited ? 'success' : 'neutral'}>
                          {p.latestAiCited ? 'AI Cited' : 'Not yet cited'}
                        </Badge>
                        {p.latestOrganicRank && p.latestOrganicRank > 0 ? (
                          <Badge tone="info">{`Rank #${p.latestOrganicRank}`}</Badge>
                        ) : null}
                        <Text weight="semibold">{p.query}</Text>
                      </Stack>
                      <Text tone="muted" size="sm">{`Target domain: ${p.targetDomain}`}</Text>
                    </Stack>
                    <Stack direction="horizontal">
                      {p.status === 'active' ? (
                        <Button
                          variant="secondary"
                          loading={checkPrompt.loading}
                          onPress={() => {
                            void checkPrompt.run({ promptId: p.id }).then(() => {
                              void prompts.refresh()
                              snap.refresh()
                              void notify('Visibility & AI citations checked')
                            })
                          }}
                        >
                          Check now
                        </Button>
                      ) : null}
                      <StateActions app={app} collection="visibilityPrompts" record={p} />
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>
      </Stack>

      <Dialog open={openPrompt} title="Track keyword or AI buyer prompt" onClose={() => setOpenPrompt(false)}>
        <Form
          onSubmit={() => {
            void createPrompt.run({ query, ...(targetDomain ? { targetDomain } : {}) }).then(() => {
              setOpenPrompt(false)
              setQuery('')
              void prompts.refresh()
              snap.refresh()
              void notify('Prompt added')
            })
          }}
        >
          <Stack>
            <TextField label="Buyer query or AI prompt" value={query} onChange={setQuery} required />
            <TextField label="Target domain" value={targetDomain} onChange={setTargetDomain} placeholder="openbase.one" />
            <Button type="submit" variant="primary" loading={createPrompt.loading}>Track prompt</Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openCfg} title="Configure brand domain & AI crawlers" onClose={() => setOpenCfg(false)}>
        <Form
          onSubmit={() => {
            void configure.run({ brandDomain, allowAiCrawlersOnDomain: true }).then(() => {
              setOpenCfg(false)
              void notify('Brand domain & AI crawler access configured')
            })
          }}
        >
          <Stack>
            <TextField label="Primary brand domain" value={brandDomain} onChange={setBrandDomain} placeholder="openbase.one" required />
            <Button type="submit" variant="primary" loading={configure.loading}>Save & allow AI crawlers</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function AuthorityPagesPage() {
  const pagesList = useCollection(app, 'seoPages', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 50 })
  const generateFromObjection = useAction(app, 'generateObjectionPage')
  const publishAction = useAction(app, 'publishPage')
  const draftAction = useAction(app, 'draftPage')

  const [openGen, setOpenGen] = useState(false)
  const [openManual, setOpenManual] = useState(false)
  const [objection, setObjection] = useState('')
  const [path, setPath] = useState('')
  const [language, setLanguage] = useState('en')
  const [market, setMarket] = useState('')
  const [message, setMessage] = useState('')
  const [pathTouched, setPathTouched] = useState(false)
  const choices = useReadAction<FormChoices>(app, 'formChoices', {}, { collections: [] })
  const markets = choices.data?.markets ?? []
  const [manualTitle, setManualTitle] = useState('')
  const [manualBody, setManualBody] = useState('')

  return (
    <Page
      title="Authority Pages (page@1)"
      subtitle="Server-rendered comparison & FAQ pages built from real sales objections with JSON-LD, /sitemap.xml and /llms.txt"
      icon="file"
      onRefresh={() => void pagesList.refresh()}
      actions={
        <Stack direction="horizontal">
          <Button variant="secondary" icon="add" onPress={() => setOpenManual(true)}>
            Manual Draft
          </Button>
          <Button
            variant="primary"
            icon="star"
            onPress={() => {
              choices.refresh()
              setOpenGen(true)
            }}
          >
            Objection to Page
          </Button>
        </Stack>
      }
    >
      <Stack gap="lg">
        {pagesList.items.length === 0 ? (
          <EmptyState icon="file" title="No authority pages yet" description="Turn questions buyers keep asking in calls and emails into public answer pages with Objection to Page: the answer is written from your Company Brain, and published pages appear in your sitemap and llms.txt for search and AI engines." />
        ) : (
          <Stack>
            <Table
              columns={[
                { key: 'title', label: 'Title', width: 'lg' },
                { key: 'path', label: 'Path', width: 'md' },
                { key: 'language', label: 'Lang', width: 'sm' },
                { key: 'status', label: 'Status', type: 'badge', tones: { published: 'success', draft: 'warning', archived: 'neutral' } },
              ]}
              rows={pagesList.items.map((p) => ({
                id: p.id,
                title: p.title,
                path: p.path,
                language: p.language,
                status: p.status,
              }))}
            />
            {pagesList.items.map((p) => (
              <Card key={p.id}>
                <Stack>
                  <Stack direction="horizontal" justify="between" align="center">
                    <Text weight="semibold">{`${p.title} (${p.path})`}</Text>
                    <Stack direction="horizontal">
                      {p.status === 'draft' ? (
                        <Button
                          variant="primary"
                          icon="globe"
                          loading={publishAction.loading}
                          onPress={() => {
                            void publishAction.run({ page: p.id }).then(() => {
                              void pagesList.refresh()
                              void notify(`Published ${p.path}`)
                            })
                          }}
                        >
                          Publish live
                        </Button>
                      ) : null}
                      <StateActions app={app} collection="seoPages" record={p} />
                    </Stack>
                  </Stack>
                  {p.summary ? <Text tone="muted" size="sm">{p.summary}</Text> : null}
                </Stack>
              </Card>
            ))}
          </Stack>
        )}
      </Stack>

      <Dialog open={openGen} title="Generate authority page from buyer objection" onClose={() => setOpenGen(false)}>
        <Form
          onSubmit={() => {
            void generateFromObjection.run({ objection, path, language, ...(market ? { market } : {}), ...(message ? { message } : {}) }).then(() => {
              setOpenGen(false)
              setObjection('')
              setPath('')
              setPathTouched(false)
              void pagesList.refresh()
              void notify('Brain-grounded authority page drafted')
            })
          }}
        >
          <Stack>
            <TextField
              label="Buyer objection / question"
              value={objection}
              onChange={(v) => {
                setObjection(v)
                if (!pathTouched) setPath(v.trim() ? `/answers/${slugify(v)}` : '')
              }}
              required
            />
            <TextField
              label="Page address"
              value={path}
              onChange={(v) => {
                setPath(v)
                setPathTouched(true)
              }}
              placeholder="/answers/how-do-you-prevent-shadow-it"
              required
            />
            <Select label="Language" value={language} onChange={setLanguage} options={LANGUAGES} />
            {markets.length > 0 ? (
              <>
                <Select
                  label="Market (optional)"
                  value={market}
                  placeholder="All markets"
                  onChange={(v) => {
                    setMarket(v)
                    setMessage('')
                  }}
                  options={markets}
                />
                <Select
                  label="Messaging angle (optional)"
                  value={message}
                  placeholder="No specific angle"
                  disabled={!market}
                  onChange={setMessage}
                  options={(choices.data?.messages ?? []).filter((m) => m.market === market).map((m) => ({ value: m.value, label: m.label }))}
                />
              </>
            ) : null}
            <Button type="submit" variant="primary" loading={generateFromObjection.loading}>Generate from Brain</Button>
          </Stack>
        </Form>
      </Dialog>

      <Dialog open={openManual} title="Draft page@1 authority page" onClose={() => setOpenManual(false)}>
        <Form
          onSubmit={() => {
            void draftAction.run({ path, language, title: manualTitle, body: manualBody }).then(() => {
              setOpenManual(false)
              setManualTitle('')
              setManualBody('')
              void pagesList.refresh()
              void notify('Draft saved')
            })
          }}
        >
          <Stack>
            <TextField label="Page address" value={path} onChange={setPath} placeholder="/guides/architecture" required />
            <Select label="Language" value={language} onChange={setLanguage} options={LANGUAGES} />
            <TextField label="Title" value={manualTitle} onChange={setManualTitle} required />
            <TextField label="Markdown content" multiline value={manualBody} onChange={setManualBody} required />
            <Button type="submit" variant="primary" loading={draftAction.loading}>Save draft</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function AuditorPage() {
  const audits = useCollection(app, 'urlAudits', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 })
  const runAudit = useAction(app, 'auditUrl')
  const [url, setUrl] = useState('')

  return (
    <Page title="Live URL Auditor" subtitle="Technical SEO & AI citation readiness inspection on any public URL" icon="globe">
      <Stack gap="lg">
        <Card>
          <Form
            onSubmit={() => {
              void runAudit.run({ url }).then(() => {
                setUrl('')
                void audits.refresh()
                void notify('Live URL audit completed')
              })
            }}
          >
            <Stack direction="horizontal" align="end">
              <TextField label="Public URL to audit" value={url} onChange={setUrl} placeholder="https://example.com/pricing" required />
              <Button type="submit" variant="primary" loading={runAudit.loading}>Audit URL</Button>
            </Stack>
          </Form>
        </Card>

        <Section title="Recent Audits">
          {audits.items.length === 0 ? (
            <EmptyState icon="globe" title="No URLs audited yet" description="Paste any public page above, yours or a competitor's: the audit scores it for search engines and for AI answer engines and lists what to fix first." />
          ) : (
            <Stack>
              {audits.items.map((a) => (
                <Card key={a.id}>
                  <Stack>
                    <Properties>
                      <Property label="URL">{a.url}</Property>
                      <Property label="SEO Score"><Badge tone={a.seoScore >= 75 ? 'success' : 'warning'}>{`${a.seoScore}/100`}</Badge></Property>
                      <Property label="GEO / AI Score"><Badge tone={a.geoScore >= 75 ? 'success' : 'warning'}>{`${a.geoScore}/100`}</Badge></Property>
                      <Property label="Word count">{String(a.wordCount ?? 0)}</Property>
                    </Properties>
                    <Text size="sm">{a.recommendations}</Text>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
        </Section>
      </Stack>
    </Page>
  )
}

function CalculatorsPage() {
  const calcs = useCollection(app, 'calculators', { orderBy: { field: 'createdAt', direction: 'desc' }, limit: 30 })
  const createCalc = useAction(app, 'createCalculator')
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugTouched, setSlugTouched] = useState(false)
  const [formulaSummary, setFormulaSummary] = useState('')
  const [connectUrl, setConnectUrl] = useState<string | null>(null)

  return (
    <Page
      title="Interactive Calculators"
      subtitle="Campaign ROI & sizing micro-apps backed by isolated record Git repositories (repos: true)"
      icon="code"
      onRefresh={() => void calcs.refresh()}
      actions={
        <Button variant="primary" icon="add" onPress={() => setOpen(true)}>
          New Calculator Repo
        </Button>
      }
    >
      <Stack gap="lg">
        {connectUrl ? (
          <Card>
            <Stack direction="horizontal" justify="between" align="center">
              <Text weight="semibold">Coding agent repository link ready:</Text>
              <Link href={connectUrl}>Connect coding agent</Link>
            </Stack>
          </Card>
        ) : null}

        {calcs.items.length === 0 ? (
          <EmptyState icon="code" title="No interactive calculators created yet" description="Describe what a buyer enters and what the calculator works out; it gets its own repository that you or an AI builder fill, and a page to embed in campaigns." />
        ) : (
          calcs.items.map((c) => (
            <Card key={c.id}>
              <Stack>
                <Stack direction="horizontal" justify="between" align="center">
                  <Text weight="semibold">{`${c.name} (/${c.slug})`}</Text>
                  <StateActions app={app} collection="calculators" record={c} />
                </Stack>
                <Text tone="muted" size="sm">{c.formulaSummary}</Text>
                {c.gitUrl ? <Text size="sm">{`Git: ${c.gitUrl}`}</Text> : null}
              </Stack>
            </Card>
          ))
        )}
      </Stack>

      <Dialog open={open} title="Create interactive campaign calculator" onClose={() => setOpen(false)}>
        <Form
          onSubmit={() => {
            void createCalc.run({ name, slug, formulaSummary }).then((res) => {
              const r = res as { connectUrl?: string }
              setConnectUrl(r?.connectUrl ?? null)
              setOpen(false)
              setName('')
              setSlug('')
              setSlugTouched(false)
              setFormulaSummary('')
              void calcs.refresh()
              void notify('Calculator & Git repository provisioned')
            })
          }}
        >
          <Stack>
            <TextField
              label="Calculator name"
              value={name}
              onChange={(v) => {
                setName(v)
                if (!slugTouched) setSlug(slugify(v))
              }}
              placeholder="SaaS Consolidation ROI Calculator"
              required
            />
            <TextField
              label="Short name in its address"
              value={slug}
              onChange={(v) => {
                setSlug(v)
                setSlugTouched(true)
              }}
              placeholder="consolidation-roi"
              required
            />
            <TextField label="Formula & inputs specification" multiline value={formulaSummary} onChange={setFormulaSummary} required />
            <Button type="submit" variant="primary" loading={createCalc.loading}>Create calculator & repo</Button>
          </Stack>
        </Form>
      </Dialog>
    </Page>
  )
}

function VisibilityPulseWidget() {
  const snap = useReadAction<OverviewData>(app, 'rankingsOverview', {}, { collections: ['visibilityPrompts', 'seoPages'] })
  const d = snap.data
  return (
    <Card>
      <Grid columns={2}>
        <Stat label="AI Citation Share" value={`${d?.citationSharePct ?? 0}%`} />
        <Stat label="Published Pages" value={String(d?.publishedPagesCount ?? 0)} />
      </Grid>
    </Card>
  )
}

mountApp({
  pages: {
    '/': { title: 'Visibility', icon: 'chart', component: VisibilityPage },
    '/pages': { title: 'Pages', icon: 'file', component: AuthorityPagesPage },
    '/auditor': { title: 'URL Auditor', icon: 'globe', component: AuditorPage },
    '/calculators': { title: 'Calculators', icon: 'code', component: CalculatorsPage },
  },
  widgets: {
    visibilityPulse: VisibilityPulseWidget,
  },
})
