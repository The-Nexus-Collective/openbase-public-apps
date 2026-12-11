import { Button, Card, Icon, Stack, Text, useNavigate } from '@openbase/app-sdk/ui'
import { useCrm, useSetup } from '../lib'

/**
 * Until someone has said how the company works, admins see what OpenCRM shows for now and how to
 * grow it: the assistant interviews them and calls `configureCrm`, or they choose in settings.
 */
export function SetupHint() {
  const { t, admin } = useCrm()
  const setup = useSetup()
  const navigate = useNavigate()
  if (!admin || !setup.loaded || setup.configured) return null
  return (
    <Card padding="md">
      <Stack direction="horizontal" gap="md" align="start">
        <Icon name="sparkles" tone="primary" size="lg" />
        <Stack gap="sm" grow>
          <Text weight="semibold">{t('setupTitle')}</Text>
          <Text tone="muted">{t('setupBody')}</Text>
          <Stack direction="horizontal" gap="sm" wrap>
            <Button icon="settings" onPress={() => navigate('/settings')}>
              {t('setupOpenSettings')}
            </Button>
          </Stack>
        </Stack>
      </Stack>
    </Card>
  )
}
