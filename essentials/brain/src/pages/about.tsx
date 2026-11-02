import { Page, Section, Text } from '@openbase/app-sdk/ui'
import { useStrings } from '../i18n'

export function AboutPage() {
  const t = useStrings()
  return (
    <Page title={t.about} icon="text">
      <Section>
        <Text>{t.aboutText}</Text>
      </Section>
      <Section>
        <Text>{t.aboutAssistant}</Text>
      </Section>
      <Section>
        <Text tone="muted">{t.aboutAccess}</Text>
      </Section>
    </Page>
  )
}
