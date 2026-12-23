import { Card, Icon, Page, Section, Stack, Text, type KnownIconName } from '@openbase/app-sdk/ui'
import { useT } from '../strings'

type Fact = { icon: KnownIconName; title: string; text: string }

/** Not a `List`: its items cut the text to one line, and these texts must be read in full. */
function Facts({ facts }: { facts: Fact[] }) {
  return (
    <Card padding="md">
      <Stack gap="md">
        {facts.map((fact) => (
          <Stack key={fact.title} direction="horizontal" gap="md" align="start">
            <Icon name={fact.icon} tone="primary" />
            <Stack gap="xs">
              <Text weight="medium">{fact.title}</Text>
              <Text size="sm" tone="muted">
                {fact.text}
              </Text>
            </Stack>
          </Stack>
        ))}
      </Stack>
    </Card>
  )
}

export function StartPage() {
  const { t } = useT()
  return (
    <Page title="OpenDictate" icon="mic">
      <Stack gap="lg">
        <Text>{t('intro')}</Text>
        <Section title={t('how')}>
          <Facts
            facts={[
              { icon: 'download', title: t('step1'), text: t('step1Text') },
              { icon: 'sliders', title: t('step2'), text: t('step2Text') },
              { icon: 'mic', title: t('step3'), text: t('step3Text') },
            ]}
          />
        </Section>
        <Section title={t('privacy')}>
          <Facts
            facts={[
              { icon: 'globe', title: t('privacyCloud'), text: t('privacyCloudText') },
              { icon: 'lock', title: t('privacyLocal'), text: t('privacyLocalText') },
              { icon: 'sparkles', title: t('privacyCleanup'), text: t('privacyCleanupText') },
              { icon: 'history', title: t('privacyHistory'), text: t('privacyHistoryText') },
            ]}
          />
        </Section>
        <Text size="xs" tone="muted">
          {t('builtOn')}
        </Text>
      </Stack>
    </Page>
  )
}
