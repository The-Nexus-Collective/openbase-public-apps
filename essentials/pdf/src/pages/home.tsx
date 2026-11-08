import { Link, Page, Section, Text } from '@openbase/app-sdk/ui'
import { useStrings } from '../i18n'

export function HomePage() {
  const t = useStrings()
  return (
    <Page title={t.title} subtitle={t.subtitle} icon="document">
      <Section>
        <Text>{t.open}</Text>
      </Section>
      <Section>
        <Text>{t.desktop}</Text>
      </Section>
      <Section>
        <Text tone="muted">
          {t.upstream} <Link to="/licenses">{t.licenses}</Link>
        </Text>
      </Section>
    </Page>
  )
}
