import { useEffect, useState } from 'react'
import { useAction, useClient } from '@openbase/app-sdk/react'
import { Banner, Button, Card, EmptyState, Page, Progress, Select, Stack, Text, openFileDialog, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { importBatches } from '../../shared/contacts'
import { splitCards } from '../../shared/vcard'
import { errorText, refreshAll, useBooks } from '../contacts'
import { useT } from '../i18n'

type Result = { added: number; skipped: string[] }
type Summary = Result & { withoutPhoto: number }

export function ImportPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const client = useClient(app)
  const { writable, primary, loading } = useBooks()
  const importer = useAction<Result>(app, 'import')
  const [book, setBook] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<Summary | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!book && primary) setBook(primary.id)
  }, [book, primary])

  async function pick() {
    setError(null)
    setResult(null)
    const files = await openFileDialog({ title: t('importTitle'), accept: ['.vcf', '.vcard', 'text/vcard', 'text/x-vcard', 'text/directory'] })
    const file = files?.[0]
    if (!file || !book) return
    try {
      const text = await (await client.files.download(file.id)).text()
      const cards = splitCards(text)
      if (!cards.length) {
        setError(t('importEmpty'))
        return
      }
      const total: Result & { withoutPhoto: number } = { added: 0, skipped: [], withoutPhoto: 0 }
      const { batches, withoutPhoto } = importBatches(cards)
      total.withoutPhoto = withoutPhoto
      setProgress({ done: 0, total: cards.length })
      let done = 0
      for (const batch of batches) {
        const r = await importer.run({ book, vcards: batch.join('\r\n') })
        total.added += r.added
        total.skipped.push(...r.skipped)
        done += batch.length
        setProgress({ done, total: cards.length })
      }
      setResult(total)
      await refreshAll()
    } catch (err) {
      setError(`${t('importFailed')}: ${errorText(err)}`)
    } finally {
      setProgress(null)
    }
  }

  if (!loading && !writable.length) return (
    <Page title={t('importTitle')} icon="upload">
      <EmptyState icon="users" title={t('noContacts')} description={t('booksHint')} />
    </Page>
  )

  return (
    <Page title={t('importTitle')} icon="upload">
      <Stack gap="lg">
        <Card>
          <Stack gap="md">
            <Text>{t('importIntro')}</Text>
            {writable.length > 1 && (
              <Select label={t('importInto')} value={book} options={writable.map((b) => ({ value: b.id, label: b.name, description: b.own ? undefined : b.accountName }))} onChange={setBook} />
            )}
            {progress ? (
              <Progress value={progress.done} max={progress.total} label={t('importing', { done: progress.done, total: progress.total })} />
            ) : (
              <Stack direction="horizontal">
                <Button variant="primary" icon="upload" disabled={!book} onPress={() => void pick()}>
                  {result ? t('importAgain') : t('chooseFile')}
                </Button>
              </Stack>
            )}
          </Stack>
        </Card>
        {error && <Banner tone="danger">{error}</Banner>}
        {result && (
          <Banner tone="success" title={t('imported', { n: result.added })}>
            <Stack gap="sm">
              {result.withoutPhoto > 0 && <Text size="sm">{t('importNoPhoto', { n: result.withoutPhoto })}</Text>}
              {result.skipped.length > 0 && <Text size="sm">{t('importSkipped', { n: result.skipped.length, names: result.skipped.slice(0, 10).join(', ') + (result.skipped.length > 10 ? ' …' : '') })}</Text>}
              <Stack direction="horizontal">
                <Button variant="secondary" onPress={() => navigate('/')}>
                  {t('showContacts')}
                </Button>
              </Stack>
            </Stack>
          </Banner>
        )}
      </Stack>
    </Page>
  )
}
