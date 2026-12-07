import { useState } from 'react'
import { Button, EmptyState, List, ListItem, notify, Page, Pane, RichText, Section, Select, Split, Stack, Text, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import { useCall } from '../call'
import type { TreeResult } from '../../server/index'
import { STARTER_CATEGORIES, STARTERS, starterLanguage, type Starter, type StarterCategory } from '../../shared/starter-templates'
import { useStrings } from '../i18n'
import { errorText } from '../shared'
import { localDay } from './page-header'
import { templateTouches, treeTouches, useLiveRead } from '../live-touches'

type Workspace = { templates: { id: string; title: string; icon: string | null }[] }


export function TemplatesPage() {
  const t = useStrings()
  const { locale } = useShellContext()
  const lang = starterLanguage(locale)
  const navigate = useNavigate()
  const tree = useLiveRead<TreeResult>('tree', {}, ['pages'], (data, c) => treeTouches(data.nodes)(c))
  const own = useLiveRead<Workspace>('templates', {}, ['pages'], (data, c) => templateTouches(data.templates)(c))
  const fromStarter = useCall<{ id: string }>('fromStarter')
  const fromTemplate = useCall<{ id: string }>('fromTemplate')
  const addStarters = useCall<{ pages: { id: string }[] }>('addStarters')
  const [category, setCategory] = useState<StarterCategory | ''>('')
  const [chosen, setChosen] = useState<Starter | null>(null)
  const [place, setPlace] = useState('')
  const places = (tree.data?.nodes ?? []).filter((n) => n.kind !== 'database')
  const target = place || tree.data?.own || tree.data?.company || ''
  const shown = STARTERS.filter((s) => !category || s.category === category)
  const label = (text: string) => text.replace(/\s*@today\s*/g, ' ').trim()

  const make = async (call: () => Promise<{ id: string }>) => {
    try {
      const made = await call()
      void notify(t.fromTemplateMade)
      navigate(`/pages/${made.id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  return (
    <Page title={t.templateGallery} subtitle={t.templateGalleryHint}>
      <Stack direction="horizontal" gap="sm" align="end">
        <Select label={t.templateCategory} value={category} options={[{ value: '', label: t.templateAll }, ...STARTER_CATEGORIES.map((c) => ({ value: c, label: t[`templateCategory_${c}`] }))]} onChange={(v) => setCategory(STARTER_CATEGORIES.find((c) => c === v) ?? '')} />
        <Select label={t.templatePlace} value={target} options={places.map((n) => ({ value: n.id, label: n.id === tree.data?.own ? t.privateSpace : n.title }))} onChange={setPlace} />
      </Stack>
      <Split sizes={[45, 55]}>
        <Pane label={t.templateGallery}>
          <List>
            {shown.map((s) => (
              <ListItem key={s.id} icon={undefined} title={`${s.icon} ${label(s.title[lang])}`} subtitle={s.description[lang]} meta={t[`templateCategory_${s.category}`]} selected={chosen?.id === s.id} onPress={() => setChosen(s)} />
            ))}
          </List>
        </Pane>
        <Pane label={t.templatePreview}>
          {chosen ? (
            <Stack gap="sm">
              <Text weight="semibold">{`${chosen.icon} ${label(chosen.title[lang])}`}</Text>
              <RichText value={chosen.body[lang].replace(/@today/g, localDay(new Date())).replace(/@me/g, '')} />
              <Button variant="primary" icon="add" disabled={!target} loading={fromStarter.loading} onPress={() => void make(() => fromStarter.run({ starter: chosen.id, parent: target, language: locale, today: localDay(new Date()) }))}>
                {t.useTemplate}
              </Button>
            </Stack>
          ) : (
            <EmptyState icon="layers" title={t.templatePickHint} />
          )}
        </Pane>
      </Split>
      <Section title={t.templatesOfWorkspace}>
        {(own.data?.templates ?? []).length ? (
          <List>
            {(own.data?.templates ?? []).map((tpl) => (
              <ListItem key={tpl.id} icon={tpl.icon ? undefined : 'document'} title={`${tpl.icon ? `${tpl.icon} ` : ''}${tpl.title}`} onPress={() => void make(() => fromTemplate.run({ template: tpl.id, parent: target, today: localDay(new Date()) }))} />
            ))}
          </List>
        ) : (
          <Text tone="muted">{t.noTemplatesHint}</Text>
        )}
      </Section>
      <Section title={t.startersTitle}>
        <Text tone="muted">{t.startersHint}</Text>
        <Button
          icon="add"
          disabled={!target}
          loading={addStarters.loading}
          onPress={() =>
            void (async () => {
              try {
                await addStarters.run({ parent: target, language: locale, today: localDay(new Date()) })
                void notify(t.startersAdded)
                navigate(`/pages/${target}`)
              } catch (err) {
                void notify(errorText(err, t))
              }
            })()
          }
        >
          {t.startersAdd}
        </Button>
      </Section>
    </Page>
  )
}
