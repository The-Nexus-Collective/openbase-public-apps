import { Card, Disclosure, Link, Page, Section, Stack, Text } from '@openbase/app-sdk/ui'
import { useStrings } from '../i18n'
import { LICENSE_PARAGRAPHS, THIRD_PARTY_LICENSES } from '../licenses'

export function LicensesPage() {
  const t = useStrings()
  return (
    <Page title={t.licenses} subtitle={t.licensesSubtitle.replace('{app}', t.app)} icon="code">
      <Stack gap="lg">
        <Card padding="lg">
          <Stack gap="sm">
            <Text weight="semibold">{t.builtOn}</Text>
            <Text tone="muted">{t.builtOnText.replace('{app}', t.app)}</Text>
            <Stack direction="horizontal" gap="md" wrap>
              <Link href="https://betteroffice.dev">betteroffice.dev</Link>
              <Link href="https://github.com/openooxml/betteroffice">github.com/openooxml/betteroffice</Link>
            </Stack>
          </Stack>
        </Card>
        <Section title={t.components} description={t.componentsHint}>
          <Stack gap="sm">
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
