import { PDFJS_LICENSE } from '../pdfjs-license'
import { Card, Disclosure, Link, Page, Section, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useStrings } from '../i18n'
import { LICENSE_PARAGRAPHS, THIRD_PARTY_LICENSES } from '../licenses'

/** pdf.js is bundled into the canvas at build time, so the generated list of runtime packages does not hold it. */
const BUNDLED = [{ name: 'pdfjs-dist', version: '5.4.296', license: 'Apache-2.0', copyright: 'Copyright Mozilla Foundation', url: 'https://github.com/mozilla/pdf.js', text: PDFJS_LICENSE }]

export function LicensesPage() {
  const t = useStrings()
  const upstream = app.upstream
  return (
    <Page title={t.titles.licenses} icon="code">
      <Stack gap="lg">
        <Card padding="lg">
          <Stack gap="sm">
            <Text>{t.licenses.intro}</Text>
            {upstream ? (
              <Text tone="muted">
                {t.licenses.upstream}: <Link href={upstream.repo}>{upstream.repo.replace(/^https:\/\//, '')}</Link> ({upstream.tag}, {upstream.license})
              </Text>
            ) : null}
          </Stack>
        </Card>
        <Section title={t.titles.licenses}>
          <Stack gap="sm">
            {BUNDLED.map((l) => (
              <Disclosure key={l.name} title={`${l.name} ${l.version}`} description={`${l.license} · ${l.copyright}`}>
                <Stack gap="sm">
                  <Link href={l.url}>{l.url}</Link>
                  <Text size="sm" tone="muted">
                    {l.text}
                  </Text>
                </Stack>
              </Disclosure>
            ))}
            {THIRD_PARTY_LICENSES.map((l) => (
              <Disclosure key={l.name} title={l.version ? `${l.name} ${l.version}` : l.name} description={[l.license, l.copyright[0]].filter(Boolean).join(' · ')}>
                <Stack gap="sm">
                  {l.url ? <Link href={l.url}>{l.url}</Link> : null}
                  {l.text.map((p, i) => (
                    <Text key={i} size="sm" tone="muted">
                      {LICENSE_PARAGRAPHS[p]}
                    </Text>
                  ))}
                </Stack>
              </Disclosure>
            ))}
          </Stack>
        </Section>
      </Stack>
    </Page>
  )
}
