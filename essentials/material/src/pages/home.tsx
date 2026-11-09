import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, EmptyState, Form, Grid, Icon, Link, Menu, notify, openFileDialog, Page, Section, Stack, Table, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ACCEPT, baseName } from '../files'
import { useStrings } from '../i18n'
import { errorText, whenText } from '../strings'

type Listed = { id: string; name: string; format: string; folder: string | null; place: string | null; size: number; version: number; updatedAt: string; createdBy: string }

export function HomePage() {
  const t = useStrings()
  const { locale, formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const navigate = useNavigate()
  const list = useReadAction<{ files: Listed[] }>(app, 'listFiles', {}, { collections: [] })
  const rename = useAction(app, 'renameFile')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [query, setQuery] = useState('')
  const files = list.data?.files ?? []
  const needle = query.trim().toLowerCase()
  const shown = needle ? files.filter((d) => d.name.toLowerCase().includes(needle)) : files
  const placeOf = (d: Listed) => (d.folder === null ? t.myFiles : (d.place ?? ''))

  const make = () => navigate('/new/mine')
  const openFromDrive = async () => {
    const [picked] = (await openFileDialog({ accept: [...ACCEPT], title: t.openTitle })) ?? []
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
    const d = files.find((x) => x.id === id)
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
      {...(phone ? { title: t.title, subtitle: t.subtitle, icon: 'circle' } : {})}
      width="wide"
      onRefresh={list.refresh}
      {...(phone
        ? {
            actions: (
              <>
                <Button variant="primary" icon="add" onPress={make}>
                  {t.make}
                </Button>
                {openButton}
              </>
            ),
          }
        : {})}
    >
      {phone ? null : (
        <Section title={t.start}>
          <Grid columns={2} gap="md">
            <Card padding="md" label={t.make} onPress={make}>
              <Stack direction="horizontal" gap="md">
                <Icon name="add" tone="primary" size="lg" />
                <Stack gap="xs" grow>
                  <Text weight="medium">{t.make}</Text>
                  <Text size="xs" tone="muted">
                    {t.makeHint}
                  </Text>
                </Stack>
              </Stack>
            </Card>
            <Card padding="md" label={t.open} onPress={() => void openFromDrive()}>
              <Stack direction="horizontal" gap="md">
                <Icon name="folder" tone="primary" size="lg" />
                <Stack gap="xs" grow>
                  <Text weight="medium">{t.open}</Text>
                  <Text size="xs" tone="muted">
                    {t.openHint}
                  </Text>
                </Stack>
              </Stack>
            </Card>
          </Grid>
        </Section>
      )}
      <Section title={t.recent} {...(phone || files.length === 0 ? {} : { actions: search })}>
        {!list.loading && files.length === 0 ? (
          <EmptyState icon="circle" title={t.none} description={t.noneHint} />
        ) : phone ? (
          <Stack gap="md">
            {search}
            {shown.length === 0 && needle ? (
              <EmptyState icon="search" title={t.noMatches} />
            ) : (
              <Grid columns={4} phoneColumns={2} gap="sm">
                {shown.map((d) => (
                  <Card key={d.id} padding="md" label={d.name} onPress={() => navigate(`/edit/${d.id}`)}>
                    <Stack gap="md">
                      <Icon name="circle" tone="primary" size="xl" />
                      <Stack direction="horizontal" gap="xs" align="start">
                        <Stack grow gap="xs">
                          <Text weight="medium" truncate>
                            {d.name}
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
            rows={shown.map((d) => ({ id: d.id, name: d.name, place: placeOf(d), createdBy: d.createdBy, updatedAt: d.updatedAt }))}
            emptyText={t.noMatches}
            onRowPress={(id) => navigate(`/edit/${id}`)}
            rowMenu={[{ id: 'rename', label: t.rename, icon: 'edit' }]}
            onRowAction={({ rowId }) => startRename(rowId)}
          />
        )}
      </Section>
      <Stack gap="xs">
        <Text size="xs" tone="muted">
          {t.desktop}
        </Text>
        <Text size="xs" tone="muted">
          {t.licensesFooter} <Link to="/licenses">{t.licenses}</Link>
        </Text>
      </Stack>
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
