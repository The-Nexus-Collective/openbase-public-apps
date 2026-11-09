import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, Dialog, EmptyState, Form, Grid, Icon, Link, Menu, notify, openFileDialog, Page, Section, Stack, Table, Text, TextField, useNavigate, useShellContext } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { errorText, whenText } from '../strings'

type Listed = { id: string; name: string; folder: string | null; place: string | null; size: number; version: number; updatedAt: string; createdBy: string }
type Created = { status: 'saved'; file: string } | { status: 'approval_required'; reason: string }

const baseName = (name: string) => name.replace(/\.pdf$/i, '')

export function HomePage() {
  const t = useStrings()
  const { locale, formFactor } = useShellContext()
  const phone = formFactor === 'phone'
  const navigate = useNavigate()
  const list = useReadAction<{ pdfs: Listed[] }>(app, 'listPdfs', {}, { collections: [] })
  const create = useAction<Created>(app, 'createPdf')
  const merge = useAction<Created>(app, 'mergePdfs')
  const rename = useAction(app, 'renamePdf')
  const [writing, setWriting] = useState<{ title: string; content: string } | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [query, setQuery] = useState('')
  const pdfs = list.data?.pdfs ?? []
  const needle = query.trim().toLowerCase()
  const shown = needle ? pdfs.filter((d) => d.name.toLowerCase().includes(needle)) : pdfs
  const placeOf = (d: Listed) => (d.folder === null ? t.myFiles : (d.place ?? ''))

  const opened = async (made: Promise<Created>) => {
    try {
      const done = await made
      if (done.status === 'saved') navigate(`/edit/${done.file}`)
      else void notify(done.reason)
      return done.status === 'saved'
    } catch (err) {
      void notify(errorText(err, t))
      return false
    }
  }

  const write = async () => {
    if (!writing?.title.trim() || create.loading) return
    if (await opened(create.run({ title: writing.title, content: writing.content }))) setWriting(null)
  }

  const combine = async () => {
    const picked = (await openFileDialog({ accept: ['.pdf'], multiple: true, title: t.mergeTitle })) ?? []
    if (picked.length === 0) return
    if (picked.length < 2) return void notify(t.mergePick)
    await opened(merge.run({ files: picked.map((p) => p.id), title: `${t.mergedName} ${new Date().toLocaleDateString(locale)}` }))
  }

  const openFromDrive = async () => {
    const [picked] = (await openFileDialog({ accept: ['.pdf'], title: t.openTitle })) ?? []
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
    const d = pdfs.find((x) => x.id === id)
    if (d) setRenaming({ id: d.id, name: baseName(d.name) })
  }

  const startWriting = () => setWriting({ title: t.untitled, content: '' })
  const openButton = (
    <Button variant="secondary" icon="folder" onPress={() => void openFromDrive()}>
      {t.open}
    </Button>
  )
  const search = <TextField placeholder={t.search} value={query} onChange={setQuery} />
  const starts = [
    { id: 'write', icon: 'pen', title: t.write, hint: t.writeHint, run: startWriting },
    { id: 'merge', icon: 'layers', title: t.merge, hint: t.mergeHint, run: () => void combine() },
  ]

  return (
    <Page
      {...(phone ? { title: t.title, subtitle: t.subtitle, icon: 'file-text' } : {})}
      width="wide"
      onRefresh={list.refresh}
      {...(phone
        ? {
            actions: (
              <>
                <Button variant="primary" icon="add" onPress={startWriting}>
                  {t.write}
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
            {starts.map((s) => (
              <Card key={s.id} padding="md" label={s.title} onPress={s.run}>
                <Stack direction="horizontal" gap="md">
                  <Icon name={s.icon} tone="danger" size="lg" />
                  <Stack gap="xs" grow>
                    <Text weight="medium">{s.title}</Text>
                    <Text size="xs" tone="muted">
                      {s.hint}
                    </Text>
                  </Stack>
                </Stack>
              </Card>
            ))}
          </Grid>
        </Section>
      )}
      <Section title={t.recent} {...(phone || pdfs.length === 0 ? {} : { actions: search })}>
        {!list.loading && pdfs.length === 0 ? (
          <EmptyState icon="file-text" title={t.noPdfs} description={t.noPdfsHint} />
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
                      <Icon name="file-text" tone="danger" size="xl" />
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
      <Stack gap="xs">
        <Text size="xs" tone="muted">
          {t.desktop}
        </Text>
        <Text size="xs" tone="muted">
          {t.licensesFooter} <Link to="/licenses">{t.licenses}</Link>
        </Text>
      </Stack>
      <Dialog
        open={writing !== null}
        title={t.write}
        onClose={() => setWriting(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setWriting(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={create.loading} onPress={() => void write()}>
              {t.create}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void write()}>
          <TextField label={t.titleField} value={writing?.title ?? ''} onChange={(title) => setWriting((w) => (w ? { ...w, title } : w))} required />
          <TextField label={t.textField} description={t.textHint} multiline value={writing?.content ?? ''} onChange={(content) => setWriting((w) => (w ? { ...w, content } : w))} />
        </Form>
      </Dialog>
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
