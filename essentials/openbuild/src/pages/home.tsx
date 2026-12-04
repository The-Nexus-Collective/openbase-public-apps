import { Card, Icon, Page, Section, Stack, Text, useShellContext } from '@openbase/app-sdk/ui'
import { stringsFor } from '../strings'

export function HomePage() {
  const t = stringsFor(useShellContext().locale)
  const steps = [t.step1, t.step2, t.step3, t.step4]
  return (
    <Page title={t.title} subtitle={t.subtitle} icon="layout">
      <Text>{t.intro}</Text>
      <Section title={t.how}>
        <Stack gap="sm">
          {steps.map((step, i) => (
            <Card key={i} padding="md">
              <Stack direction="horizontal" gap="md" align="start">
                <Text weight="medium">{i + 1}.</Text>
                <Text>{step}</Text>
              </Stack>
            </Card>
          ))}
        </Stack>
      </Section>
      <Section title={t.who}>
        <Text tone="muted">{t.whoText}</Text>
      </Section>
      <Section title={t.get}>
        <Stack direction="horizontal" gap="md" align="start">
          <Icon name="layout" tone="primary" size="lg" />
          <Text>{t.getText}</Text>
        </Stack>
      </Section>
      <Text size="xs" tone="muted">
        {t.builtOn}
      </Text>
    </Page>
  )
}
