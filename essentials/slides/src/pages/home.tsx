import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, EmptyState, Form, Grid, Icon, Link, Menu, notify, openFileDialog, Page, Section, Stack, Table, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { errorText, useStrings, useTemplates, whenText, type Template } from '../i18n'

type Listed = { id: string; name: string; folder: string | null; place: string | null; size: number; version: number; updatedAt: string; createdBy: string }
type Created = { status: 'saved'; file: string } | { status: 'approval_required'; reason: string }

const baseName = (name: string) => name.replace(/\.pptx$/i, '')

export function HomePage() {
  const t = useStrings()
  const templates = useTemplates()
  const { locale, formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const navigate = useNavigate()
  const list = useReadAction<{ presentations: Listed[] }>(app, 'listPresentations', {}, { collections: [] })
  const create = useAction<Created>(app, 'createPresentation')
  const rename = useAction(app, 'renamePresentation')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [query, setQuery] = useState('')
  const documents = list.data?.presentations ?? []
  const needle = query.trim().toLowerCase()
  const shown = needle ? documents.filter((d) => d.name.toLowerCase().includes(needle)) : documents
  const placeOf = (d: Listed) => (d.folder === null ? t.myFiles : (d.place ?? ''))

  const start = async (input: Record<string, unknown>) => {
    if (create.loading) return
    try {
      const made = await create.run(input)
      if (made.status === 'saved') navigate(`/edit/${made.file}`)
      else void notify(made.reason)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }
  const newDocument = () => start({ title: t.untitled })
  const fromTemplate = (template: Template) => start(template.input)

  const openFromDrive = async () => {
    const [picked] = (await openFileDialog({ accept: ['.pptx'], title: t.openTitle })) ?? []
    if (picked) navigate(`/edit/${picked.id}`)
  }

  const saveName = async () => {
    if (!renaming?.name.trim()) return
    try {
      await rename.run({ file: renaming.id, name: renaming.name })
      void notify(t.renamed)
      setRenaming(null)
      await list.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const startRename = (id: string) => {
    const d = documents.find((x) => x.id === id)
    if (d) setRenaming({ id: d.id, name: baseName(d.name) })
  }

  const openButton = (
    <Button variant="secondary" icon="folder" onPress={() => void openFromDrive()}>
      {t.open}
    </Button>
  )
  const search = <TextField placeholder={t.search} value={query} onChange={setQuery} />

  return (
    <Page
      {...(phone ? { title: t.app, subtitle: t.subtitle, icon: 'presentation' } : {})}
      width="wide"
      onRefresh={list.refresh}
      {...(phone
        ? {
            actions: (
              <>
                <Button variant="primary" icon="add" loading={create.loading} onPress={() => void newDocument()}>
                  {t.newDocument}
                </Button>
                {openButton}
              </>
            ),
          }
        : {})}
    >
      {phone ? null : (
        <Section title={t.start} actions={openButton}>
          <Grid columns={3} gap="md">
            <Card padding="md" label={t.blank} onPress={() => void newDocument()}>
              <Stack direction="horizontal" gap="md">
                <Icon name="add" tone="primary" size="lg" />
                <Stack gap="xs" grow>
                  <Text weight="medium">{t.blank}</Text>
                  <Text size="xs" tone="muted">
                    {t.blankHint}
                  </Text>
                </Stack>
              </Stack>
            </Card>
            {templates.map((template) => (
              <Card key={template.id} padding="md" label={template.name} onPress={() => void fromTemplate(template)}>
                <Stack direction="horizontal" gap="md">
                  <Icon name="presentation" tone="powerpoint" size="lg" />
                  <Stack gap="xs" grow>
                    <Text weight="medium">{template.name}</Text>
                    <Text size="xs" tone="muted">
                      {template.hint}
                    </Text>
                  </Stack>
                </Stack>
              </Card>
            ))}
          </Grid>
        </Section>
      )}
      <Section title={t.recent} {...(phone || documents.length === 0 ? {} : { actions: search })}>
        {!list.loading && documents.length === 0 ? (
          <EmptyState icon="presentation" title={t.noDocuments} description={t.noDocumentsHint} />
        ) : phone ? (
          <Stack gap="md">
            {search}
            {shown.length === 0 && needle ? (
              <EmptyState icon="search" title={t.noMatches} />
            ) : (
              <Grid columns={4} phoneColumns={2} gap="sm">
                {shown.map((d) => (
                  <Card key={d.id} padding="md" label={baseName(d.name)} onPress={() => navigate(`/edit/${d.id}`)}>
                    <Stack gap="md">
                      <Icon name="presentation" tone="powerpoint" size="xl" />
                      <Stack direction="horizontal" gap="xs" align="start">
                        <Stack grow gap="xs">
                          <Text weight="medium" truncate>
                            {baseName(d.name)}
                          </Text>
                          <Text size="xs" tone="muted" truncate>
                            {whenText(d.updatedAt, locale)}
                          </Text>
                        </Stack>
                        <Menu size="sm" variant="ghost" align="end" items={[{ id: 'rename', label: t.rename, icon: 'edit' }]} onSelect={() => startRename(d.id)} />
                      </Stack>
                    </Stack>
                  </Card>
                ))}
              </Grid>
            )}
          </Stack>
        ) : (
          <Table
            columns={[
              { key: 'name', label: t.name, width: 'lg' },
              { key: 'place', label: t.place, type: 'subtitle' },
              { key: 'createdBy', label: t.createdBy, type: 'person' },
              { key: 'updatedAt', label: t.updated, type: 'relative' },
            ]}
            rows={shown.map((d) => ({ id: d.id, name: baseName(d.name), place: placeOf(d), createdBy: d.createdBy, updatedAt: d.updatedAt }))}
            emptyText={t.noMatches}
            onRowPress={(id) => navigate(`/edit/${id}`)}
            rowMenu={[{ id: 'rename', label: t.rename, icon: 'edit' }]}
            onRowAction={({ rowId }) => startRename(rowId)}
          />
        )}
      </Section>
      <Text size="xs" tone="muted">
        {t.licensesFooter} <Link to="/licenses">{t.licenses}</Link>
      </Text>
      <Dialog
        open={renaming !== null}
        title={t.rename}
        size="sm"
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setRenaming(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={rename.loading} onPress={() => void saveName()}>
              {t.rename}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveName()}>
          <TextField label={t.name} value={renaming?.name ?? ''} onChange={(name) => setRenaming((r) => (r ? { ...r, name } : r))} required />
        </Form>
      </Dialog>
    </Page>
  )
}
