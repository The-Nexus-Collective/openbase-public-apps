import { useState } from 'react'
import { useAction } from '@openbase/app-sdk/react'
import { Banner, Button, Card, Page, Properties, Property, Stack, Text, notify, openFileDialog } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useFormat, useStrings } from '../i18n'
import { problem } from '../model'

type Result = {
  name: string
  verdict: 'unsigned' | 'valid' | 'valid_foreign' | 'invalid'
  signatures: Array<{ valid: boolean; signer: string | null; signedAt: string | null; fingerprint: string | null; coversWholeFile: boolean; ours: boolean }>
}

const TONES = { unsigned: 'neutral', valid: 'success', valid_foreign: 'info', invalid: 'danger' } as const

/** Checks a PDF of the person's files: unchanged since signing, and by whom. */
export function VerifyPage() {
  const t = useStrings()
  const f = useFormat()
  const verify = useAction<Result>(app, 'verifyPdf')
  const [result, setResult] = useState<Result | null>(null)

  const pick = async () => {
    const [file] = (await openFileDialog({ title: t.verify.pick, accept: ['application/pdf', '.pdf'] })) ?? []
    if (!file) return
    try {
      setResult(await verify.run({ drive: file.id }))
    } catch (err) {
      void notify(problem(err, t.common.error))
    }
  }

  return (
    <Page
      title={t.titles.verify}
      actions={
        <Button variant="primary" icon="folder" loading={verify.loading} onPress={() => void pick()}>
          {t.verify.pick}
        </Button>
      }
    >
      <Stack gap="lg">
        <Text tone="muted">{t.verify.intro}</Text>
        {result ? (
          <Stack gap="md">
            <Banner tone={TONES[result.verdict]} title={result.name}>
              {t.verify.verdicts[result.verdict]}
            </Banner>
            {result.signatures.map((sig, i) => (
              <Card key={i} padding="md">
                <Properties>
                  <Property label={t.verify.signer} value={sig.signer ?? '–'} readOnly />
                  {sig.signedAt ? <Property label={t.verify.signedAt} value={f.date(sig.signedAt)} readOnly /> : null}
                  <Property label={t.verify.fingerprint} value={sig.fingerprint ?? '–'} readOnly />
                  <Property label="" type="badge" value={sig.valid ? (sig.coversWholeFile ? t.verify.whole : t.verify.partial) : t.verify.verdicts.invalid} tones={{ [t.verify.whole]: 'success', [t.verify.partial]: 'warning', [t.verify.verdicts.invalid]: 'danger' }} readOnly />
                  {sig.ours ? <Property label="" type="badge" value={t.verify.ours} tones={{ [t.verify.ours]: 'success' }} readOnly /> : null}
                </Properties>
              </Card>
            ))}
          </Stack>
        ) : null}
      </Stack>
    </Page>
  )
}
