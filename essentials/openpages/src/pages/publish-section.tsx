import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Section, Stack, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, type Strings } from '../i18n'

type Publication = { slug: string; live: boolean; indexed: boolean; pages: number; root: string; title: string }

const publicAddress = (slug: string): string | null => {
  const base = typeof document === 'undefined' ? null : document.baseURI
  return base ? new URL(`p/${slug}`, base).href : null
}

export function PublishSection({ t, page, canPublish }: { t: Strings; page: string; canPublish: boolean }) {
  const navigate = useNavigate()
  const read = useAction<{ publication: Publication | null }>(app, 'publication')
  const rules = useAction<{ membersPublish: boolean; admin: boolean }>(app, 'publishSettings')
  const [allowed, setAllowed] = useState<{ membersPublish: boolean; admin: boolean } | null>(null)
  const publish = useAction<Publication>(app, 'publishPage')
  const unpublish = useAction<{ unpublished: number }>(app, 'unpublishPage')
  const [publication, setPublication] = useState<Publication | null>(null)
  const [children, setChildren] = useState(false)
  const [indexed, setIndexed] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void read.run({ page }).then(
      (res) => {
        if (!live) return
        setPublication(res.publication)
        if (res.publication) {
          setChildren(res.publication.pages > 1)
          setIndexed(res.publication.indexed)
        }
      },
      () => {},
    )
    void rules.run({}).then((res) => live && setAllowed(res), () => {})
    return () => {
      live = false
    }
  }, [page])

  const run = async (call: () => Promise<void>) => {
    setError(null)
    try {
      await call()
    } catch (err) {
      setError(err instanceof Error ? err.message : t.actionFailed)
    }
  }
  const doPublish = () => run(async () => setPublication(await publish.run({ page, children, indexed })))
  const doUnpublish = () =>
    run(async () => {
      await unpublish.run({ page: publication?.root ?? page })
      setPublication(null)
    })

  const elsewhere = publication && publication.root !== page
  const address = publication ? publicAddress(publication.slug) : null

  return (
    <Section title={t.publishTitle}>
      <Text tone="muted">{t.publishHint}</Text>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {elsewhere ? <Banner tone="info">{fill(t.publishedWith, { title: publication.title })}</Banner> : null}
      {publication ? (
        <Stack>
          <TextField label={t.publicAddress} value={address ?? `/p/${publication.slug}`} onChange={() => {}} />
          <Stack direction="horizontal" gap="xs">
            {address ? (
              <Button icon="copy" copy={address}>
                {t.copyLink}
              </Button>
            ) : null}
            <Button icon="external" variant="ghost" onPress={() => navigate(`/p/${publication.slug}`)}>
              {t.openPublished}
            </Button>
          </Stack>
        </Stack>
      ) : null}
      {allowed && !allowed.membersPublish && !allowed.admin ? <Text tone="muted">{t.publishAdminsOnly}</Text> : null}
      {canPublish && !elsewhere && (!allowed || allowed.membersPublish || allowed.admin) ? (
        <Stack>
          <Checkbox label={t.publishChildren} checked={children} onChange={setChildren} />
          <Checkbox label={t.publishIndexed} checked={indexed} onChange={setIndexed} />
          <Stack direction="horizontal" gap="xs">
            <Button icon="globe" variant={publication ? 'secondary' : 'primary'} loading={publish.loading} onPress={() => void doPublish()}>
              {publication ? t.publishAgain : t.publish}
            </Button>
            {publication ? (
              <Button icon="trash" variant="ghost" loading={unpublish.loading} onPress={() => void doUnpublish()}>
                {t.unpublish}
              </Button>
            ) : null}
          </Stack>
        </Stack>
      ) : null}
      {allowed?.admin ? (
        <Button icon="globe" variant="ghost" onPress={() => navigate('/published')}>
          {t.managePublished}
        </Button>
      ) : null}
    </Section>
  )
}
