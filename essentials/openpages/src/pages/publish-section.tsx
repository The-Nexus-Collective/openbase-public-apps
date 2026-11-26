import { useEffect, useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Checkbox, Disclosure, RichText, Section, Select, Stack, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { fill, type Strings } from '../i18n'

type Publication = { slug: string; live: boolean; indexed: boolean; pages: number; root: string; title: string }
type Options = { slug: string; ownSlug: boolean; seoTitle: string | null; seoDescription: string | null; image: string | null; computed: string[]; pictures: string[]; properties: { id: string; name: string; type: string }[] }
type Draft = { slug: string; seoTitle: string; seoDescription: string }

export const embedSnippet = (address: string, title: string) => `<iframe src="${address.replace(/"/g, '&quot;')}" title="${title.replace(/["<>&]/g, '')}" width="100%" height="600" style="border:0" loading="lazy"></iframe>`

const publicAddress = (slug: string): string | null => {
  const base = typeof document === 'undefined' ? null : document.baseURI
  return base ? new URL(`p/${slug}`, base).href : null
}

export function PublishSection({ t, page, canPublish }: { t: Strings; page: string; canPublish: boolean }) {
  const navigate = useNavigate()
  const read = useAction<{ publication: Publication | null; preview?: string }>(app, 'publication')
  const [preview, setPreview] = useState<string | null>(null)
  const rules = useAction<{ membersPublish: boolean; admin: boolean }>(app, 'publishSettings')
  const [allowed, setAllowed] = useState<{ membersPublish: boolean; admin: boolean } | null>(null)
  const publish = useAction<Publication>(app, 'publishPage')
  const unpublish = useAction<{ unpublished: number }>(app, 'unpublishPage')
  const [publication, setPublication] = useState<Publication | null>(null)
  const [children, setChildren] = useState(false)
  const [indexed, setIndexed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loadOptions = useAction<Options>(app, 'publishOptions')
  const saveOptions = useAction<Options>(app, 'setPublishOptions')
  const [options, setOptions] = useState<Options | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)

  useEffect(() => {
    let live = true
    void read.run({ page }).then(
      (res) => {
        if (!live) return
        setPublication(res.publication)
        setPreview(res.preview ?? '')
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

  useEffect(() => {
    let live = true
    setOptions(null)
    setDraft(null)
    if (publication) void loadOptions.run({ page }).then((res) => live && setOptions(res), () => {})
    return () => {
      live = false
    }
  }, [page, publication?.slug])

  const changeOptions = (input: Record<string, unknown>) =>
    run(async () => {
      const next = await saveOptions.run({ page, ...input })
      setOptions(next)
      setDraft(null)
      if (publication && next.slug !== publication.slug) setPublication({ ...publication, slug: next.slug })
    })
  const shownDraft: Draft | null = options ? (draft ?? { slug: options.slug, seoTitle: options.seoTitle ?? '', seoDescription: options.seoDescription ?? '' }) : null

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
      {publication && address && !elsewhere ? (
        <Stack gap="xs">
          <TextField label={t.embedPage} description={t.embedPageHint} value={embedSnippet(address, publication.title)} onChange={() => {}} />
          <Button icon="code" variant="ghost" copy={embedSnippet(address, publication.title)}>
            {t.copyEmbed}
          </Button>
        </Stack>
      ) : null}
      {options && shownDraft && canPublish ? (
        <Stack gap="sm">
          <TextField label={t.publishSlug} description={t.publishSlugHint} value={shownDraft.slug} onChange={(slug) => setDraft({ ...shownDraft, slug })} />
          <TextField label={t.seoTitle} description={t.seoTitleHint} value={shownDraft.seoTitle} onChange={(seoTitle) => setDraft({ ...shownDraft, seoTitle })} />
          <TextField multiline label={t.seoDescription} value={shownDraft.seoDescription} onChange={(seoDescription) => setDraft({ ...shownDraft, seoDescription })} />
          {draft ? (
            <Stack direction="horizontal" gap="xs">
              <Button variant="primary" loading={saveOptions.loading} onPress={() => void changeOptions({ ...(draft.slug !== options.slug ? { slug: draft.slug } : {}), seoTitle: draft.seoTitle, seoDescription: draft.seoDescription })}>
                {t.save}
              </Button>
              <Button variant="ghost" onPress={() => setDraft(null)}>
                {t.cancel}
              </Button>
            </Stack>
          ) : null}
          {options.pictures.length ? (
            <Select
              label={t.previewImage}
              value={options.image ?? ''}
              options={[{ value: '', label: t.previewImageNone }, ...options.pictures.map((id, i) => ({ value: id, label: fill(t.previewImagePick, { n: i + 1 }) }))]}
              onChange={(image) => void changeOptions({ image })}
            />
          ) : null}
          {options.properties.length ? (
            <Stack gap="xs">
              <Text weight="semibold">{t.publishComputed}</Text>
              {options.properties.map((p) => (
                <Checkbox
                  key={p.id}
                  label={p.name}
                  checked={options.computed.includes(p.id)}
                  onChange={(on) => void changeOptions({ computed: on ? [...options.computed, p.id] : options.computed.filter((id) => id !== p.id) })}
                />
              ))}
            </Stack>
          ) : null}
        </Stack>
      ) : null}
      {preview !== null ? (
        <Disclosure title={t.publishPreview}>
          {preview ? <RichText value={preview} size="sm" clamp={12} /> : <Text tone="muted">{t.publishPreviewEmpty}</Text>}
        </Disclosure>
      ) : null}
      <Text tone="muted">{t.publishNames}</Text>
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
