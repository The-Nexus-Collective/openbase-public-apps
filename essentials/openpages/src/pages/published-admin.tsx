import { useAction, usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, FileField, Grid, List, ListItem, Page, Section, Select, Stack, Stat, Switch, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import { useState } from 'react'
import app, { SITE_ICON_TYPES } from '../../openbase.app'
import type { PublicPagesResult } from '../../server/index'
import type { SiteState } from '../../server/site'
import { fill, useDate, useStrings } from '../i18n'
import { useConfirm } from '../shared'
import { WorkspaceExportSection } from './workspace-export'

export function PublishedAdminPage() {
  const t = useStrings()
  const navigate = useNavigate()
  const { dialog, confirm } = useConfirm(t)
  const date = useDate()
  const people = usePeople(app)
  const overview = useReadAction<PublicPagesResult>(app, 'publicPages', {}, { collections: ['publications', 'published', 'forms', 'linkShares'] })
  const rules = useReadAction<{ membersPublish: boolean; admin: boolean }>(app, 'publishSettings', {}, { collections: ['settings'] })
  const unpublish = useAction(app, 'unpublishPage')
  const save = useAction(app, 'setPublishSettings')
  const exporting = useReadAction<{ membersExport: boolean; accessRequests: boolean; admin: boolean }>(app, 'exportSettings', {}, { collections: ['settings'] })
  const saveExport = useAction(app, 'setExportSettings')
  const saveRequests = useAction(app, 'setAccessRequests')
  const site = useReadAction<SiteState>(app, 'site', {}, { collections: ['site'] })
  const setDomain = useAction(app, 'setSiteDomain')
  const checkDomain = useAction(app, 'checkSiteDomain')
  const saveSite = useAction(app, 'setSite')
  const saveNav = useAction(app, 'setSiteNav')
  const saveIcon = useAction(app, 'setSiteIcon')
  const [link, setLink] = useState({ label: '', url: '' })
  const [domain, setDomainText] = useState('')
  const [banner, setBanner] = useState<{ text: string; link: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (call: () => Promise<unknown>) => {
    setError(null)
    try {
      await call()
      await Promise.all([overview.refresh(), rules.refresh(), site.refresh(), exporting.refresh()])
    } catch (err) {
      setError(err instanceof Error ? err.message : t.actionFailed)
    }
  }
  return (
    <Page title={t.publicPages} subtitle={t.publicPagesHint} onRefresh={overview.refresh}>
      {dialog}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {overview.error ? <Banner tone="danger">{t.adminsOnly}</Banner> : null}
      {rules.data?.admin ? (
        <Section>
          <Switch label={t.membersPublish} description={t.membersPublishHint} checked={rules.data.membersPublish} onChange={(on) => (on ? void run(() => save.run({ membersPublish: true })) : confirm({ text: t.membersPublishOffConfirm, confirm: t.membersPublishOff, danger: true, run: () => run(() => save.run({ membersPublish: false })) }))} />
          {exporting.data?.admin ? <Switch label={t.membersExport} description={t.membersExportHint} checked={exporting.data.membersExport} onChange={(on) => void run(() => saveExport.run({ membersExport: on }))} /> : null}
          {exporting.data?.admin ? <Switch label={t.accessRequests} description={t.accessRequestsHint} checked={exporting.data.accessRequests} onChange={(on) => void run(() => saveRequests.run({ accessRequests: on }))} /> : null}
        </Section>
      ) : null}
      {rules.data?.admin ? <WorkspaceExportSection /> : null}
      {site.data?.admin ? (
        <Section title={t.siteTitle}>
          <Stack gap="sm">
            {site.data.domain ? (
              <>
                <Text weight="medium">{site.data.domain.domain}</Text>
                {site.data.domain.serving ? (
                  <Banner tone="success">{fill(t.siteServing, { domain: site.data.domain.domain })}</Banner>
                ) : (
                  <>
                    <Text tone="muted">{t.siteDnsHint}</Text>
                    <List>
                      {site.data.domain.records.map((r) => (
                        <ListItem key={`${r.type}:${r.name}`} icon="globe" title={`${r.type} ${r.name}`} subtitle={r.value} />
                      ))}
                    </List>
                    {site.data.domain.error ? <Banner tone="warning">{fill(t.siteWaiting, { error: site.data.domain.error })}</Banner> : null}
                  </>
                )}
                <Stack direction="horizontal" gap="xs">
                  {site.data.domain.serving ? null : <Button variant="primary" loading={checkDomain.loading} onPress={() => void run(() => checkDomain.run({}))}>{t.siteDomainCheck}</Button>}
                  <Button variant="danger" onPress={() => void run(() => setDomain.run({ domain: null }))}>{t.siteDomainRemove}</Button>
                </Stack>
              </>
            ) : (
              <Stack direction="horizontal" gap="xs" align="end">
                <Stack grow>
                  <TextField label={t.siteDomain} description={t.siteDomainHint} placeholder="www.example.com" value={domain} onChange={setDomainText} />
                </Stack>
                <Button variant="primary" loading={setDomain.loading} onPress={() => domain.trim() && void run(async () => {
                  await setDomain.run({ domain: domain.trim() })
                  setDomainText('')
                })}>{t.siteDomainUse}</Button>
              </Stack>
            )}
            <Select
              label={t.siteHome}
              value={site.data.home ?? ''}
              options={[{ value: '', label: t.siteHomeNone }, ...(overview.data?.published ?? []).map((p) => ({ value: p.slug, label: p.title }))]}
              onChange={(home) => void run(() => saveSite.run({ home: home || null }))}
            />
            <FileField
              label={t.siteIcon}
              description={t.siteIconHint}
              collection="site"
              field="icon"
              accept={SITE_ICON_TYPES}
              value={site.data.icon}
              onChange={(icon) => void run(() => saveIcon.run(icon ? { icon } : {}))}
            />
            <TextField label={t.siteBanner} description={t.siteBannerHint} value={banner?.text ?? site.data.banner?.text ?? ''} onChange={(text) => setBanner({ text, link: banner?.link ?? site.data?.banner?.link ?? '' })} />
            <TextField label={t.siteBannerLink} type="url" placeholder="https://" value={banner?.link ?? site.data.banner?.link ?? ''} onChange={(link) => setBanner({ text: banner?.text ?? site.data?.banner?.text ?? '', link })} />
            <Text weight="semibold">{t.siteNav}</Text>
            <Text tone="muted">{t.siteNavHint}</Text>
            {site.data.nav.length ? (
              <List>
                {site.data.nav.map((l, i) => (
                  <ListItem
                    key={`${i}:${l.url}`}
                    icon="link"
                    title={l.label}
                    subtitle={l.url}
                    menu={[{ id: 'remove', label: t.siteNavRemove, icon: 'trash', tone: 'danger' }]}
                    onMenuSelect={() => void run(() => saveNav.run({ nav: site.data!.nav.filter((_, j) => j !== i) }))}
                  />
                ))}
              </List>
            ) : null}
            <Stack direction="horizontal" gap="xs" align="end">
              <TextField label={t.siteNavLabel} value={link.label} onChange={(label) => setLink({ ...link, label })} />
              <Select
                label={t.siteNavTo}
                value={link.url.startsWith('/p/') ? link.url : ''}
                options={[{ value: '', label: t.siteNavOther }, ...(overview.data?.published ?? []).map((p) => ({ value: `/p/${p.slug}`, label: p.title }))]}
                onChange={(url) => setLink({ ...link, url })}
              />
              {link.url.startsWith('/p/') ? null : <TextField label={t.siteNavUrl} type="url" placeholder="https://" value={link.url} onChange={(url) => setLink({ ...link, url })} />}
              <Button
                icon="add"
                disabled={!link.label.trim() || !link.url.trim()}
                loading={saveNav.loading}
                onPress={() =>
                  void run(async () => {
                    await saveNav.run({ nav: [...(site.data?.nav ?? []), { label: link.label.trim(), url: link.url.trim() }] })
                    setLink({ label: '', url: '' })
                  })
                }
              >
                {t.siteNavAdd}
              </Button>
            </Stack>
            {banner ? (
              <Stack direction="horizontal" gap="xs">
                <Button variant="primary" loading={saveSite.loading} onPress={() => void run(async () => {
                  await saveSite.run({ banner: banner.text.trim() || null, bannerLink: banner.link.trim() || null })
                  setBanner(null)
                })}>{t.save}</Button>
                <Button onPress={() => setBanner(null)}>{t.cancel}</Button>
              </Stack>
            ) : null}
          </Stack>
        </Section>
      ) : null}
      {overview.data ? (
        <Grid columns={3}>
          <Stat label={t.onTheWeb} value={String(overview.data.published.length)} />
          <Stat label={t.publicForms} value={String(overview.data.forms.length)} />
          <Stat label={t.withShareLink} value={String(overview.data.links.length)} />
        </Grid>
      ) : null}
      <Section title={t.onTheWeb}>
        {overview.data?.published.length ? (
          <List>
            {overview.data.published.map((p) => (
              <ListItem
                key={p.page}
                icon="globe"
                title={p.title}
                subtitle={`/p/${p.slug}`}
                meta={p.pages > 1 ? `${p.pages}` : undefined}
                menu={[
                  { id: 'open', label: t.openPublished, icon: 'external' },
                  { id: 'unpublish', label: t.unpublish, icon: 'trash', tone: 'danger' },
                ]}
                onMenuSelect={(id) => (id === 'open' ? navigate(`/p/${p.slug}`) : void run(() => unpublish.run({ page: p.page })))}
              />
            ))}
          </List>
        ) : overview.data ? (
          <EmptyState icon="globe" title={t.nothingPublished} />
        ) : (
          <Text tone="muted">{t.loading}</Text>
        )}
      </Section>
      <Section title={t.publicForms}>
        {overview.data?.forms.length ? (
          <List>
            {overview.data.forms.map((f) => (
              <ListItem
                key={f.view}
                icon="edit"
                title={f.title}
                subtitle={f.open ? undefined : t.formNotTaking}
                menu={[
                  { id: 'open', label: t.openPublished, icon: 'external' },
                  { id: 'manage', label: t.manage, icon: 'settings' },
                ]}
                onMenuSelect={(id) => navigate(id === 'open' ? `/f/${f.view}` : `/pages/${f.database}`)}
                onPress={() => navigate(`/pages/${f.database}`)}
              />
            ))}
          </List>
        ) : overview.data ? (
          <EmptyState icon="edit" title={t.noPublicForms} />
        ) : null}
      </Section>
      <Section title={t.withShareLink} description={t.shareLinksSince}>
        {overview.data?.links.length ? (
          <List>
            {overview.data.links.map((l) => (
              <ListItem
                key={l.page}
                icon="link"
                title={l.title ?? t.pageNotShared}
                subtitle={[fill(t.linkCount, { n: l.links }), l.ends ? fill(t.linkUntil, { date: date(l.ends) }) : t.linkNoEnd, ...l.by.map((p) => people.name(p))].join(' · ')}
                {...(l.title ? { onPress: () => navigate(`/pages/${l.page}`), menu: [{ id: 'manage', label: t.manage, icon: 'settings' as const }], onMenuSelect: () => navigate(`/pages/${l.page}`) } : {})}
              />
            ))}
          </List>
        ) : overview.data ? (
          <EmptyState icon="link" title={t.noShareLinks} />
        ) : null}
      </Section>
    </Page>
  )
}
