import { useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, EmptyState, List, ListItem, Page, RichText, Section, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'

type PublishedView = { slug: string; title: string; icon: string | null; body: string; inside: { slug: string; title: string; icon: string | null }[]; above: { slug: string; title: string } | null; banner: { text: string; link: string | null } | null }

export function PublishedPage({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const navigate = useNavigate()
  const slug = params.slug ?? ''
  const view = useReadAction<PublishedView>(app, 'publishedPage', { slug }, { collections: ['published'] })
  const data = view.data
  if (view.error && !data) return <Page title={t.notPublished}><EmptyState icon="document" title={t.notPublished} /></Page>
  if (!data) return <Page title={t.loading} />
  return (
    <Page
      title={`${data.icon ? `${data.icon} ` : ''}${data.title}`}
      onRefresh={view.refresh}
      {...(data.above ? { breadcrumbs: [{ label: data.above.title, path: `/p/${data.above.slug}` }] } : {})}
    >
      {data.banner ? (
        <Section>
          <Banner tone="info">{data.banner.text}</Banner>
          {data.banner.link ? <Button variant="ghost" icon="external" href={data.banner.link}>{t.openPublished}</Button> : null}
        </Section>
      ) : null}
      <Section>
        <RichText value={data.body} />
      </Section>
      {data.inside.length ? (
        <Section title={t.insidePublished}>
          <List>
            {data.inside.map((p) => (
              <ListItem key={p.slug} icon="document" title={`${p.icon ? `${p.icon} ` : ''}${p.title}`} onPress={() => navigate(`/p/${p.slug}`)} />
            ))}
          </List>
        </Section>
      ) : null}
    </Page>
  )
}
