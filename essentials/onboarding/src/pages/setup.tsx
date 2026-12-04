import { useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, EmptyState, Page, Section, Stack, Table, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Problem, TemplateRule, TemplateStep } from '../../engine'
import { problemKey, type Key } from '../../shared/strings'
import { useAccess, useT } from '../i18n'

/** The setup check (§1.1): each finding in the reader's language, with the template it concerns. */
function Problems({ names }: { names: Map<string, string> }) {
  const { t, language } = useT()
  const res = useReadAction<{ problems: Problem[] }>(app, 'setupCheck', {}, { collections: ['templates', 'library', 'groups'] })
  const problems = res.data?.problems ?? []
  if (res.loading) return null
  if (!problems.length) return <Text tone="muted">{t('setupOk')}</Text>
  return (
    <Banner tone="warning" title={t('problems')}>
      <Stack gap="xs">
        {problems.map((p, i) => (
          <Text key={i}>
            {names.get(p.template ?? '') ?? ''}: {t(problemKey(p.code), { ...(p.data ?? {}), locale: p.locale ? language(p.locale) : '' })}
          </Text>
        ))}
      </Stack>
    </Banner>
  )
}

export function SetupPage() {
  const { t, tx } = useT()
  const { hr, loading } = useAccess()
  const templates = useCollection(app, 'templates', { orderBy: { position: 'asc' } as never, limit: 200 })
  const library = useCollection(app, 'library', { limit: 500 })
  const groups = useCollection(app, 'groups', { limit: 200 })
  if (!loading && !hr) return <Page title={t('setup')} icon="settings"><EmptyState icon="lock" title={t('notAllowed')} /></Page>
  const names = new Map(templates.items.map((x) => [x.id, tx(x.name)]))
  return (
    <Page title={t('setup')} subtitle={t('setupHint')} icon="settings">
      <Stack gap="md">
        <Problems names={names} />
        <Section title={t('templates')}>
          {templates.items.length ? (
            <Table
              columns={[
                { key: 'name', label: t('templates') },
                { key: 'steps', label: t('library') },
                { key: 'rules', label: t('rules') },
                { key: 'version', label: '', width: 'sm' },
              ]}
              rows={templates.items.map((x) => ({
                id: x.id,
                name: `${tx(x.name)}${x.archived ? ` · ${t('archived')}` : ''}`,
                steps: t('steps', { count: ((x.steps ?? []) as TemplateStep[]).length }),
                rules: ((x.rules ?? []) as TemplateRule[]).length ? ((x.rules ?? []) as TemplateRule[]).map((r) => Object.values(r).filter(Boolean).join(' · ')).join('; ') : t('noRules'),
                version: t('version', { n: x.version }),
              }))}
            />
          ) : (
            <EmptyState icon="list" title={t('noTemplates')} description={t('noTemplatesHint')} />
          )}
        </Section>
        <Section title={t('library')}>
          {library.items.length ? (
            <Table
              columns={[{ key: 'name', label: t('library') }, { key: 'kind', label: '' }]}
              rows={library.items.map((x) => ({ id: x.id, name: `${tx(x.name)}${x.archived ? ` · ${t('archived')}` : ''}`, kind: t(`kind_${x.kind}` as Key) }))}
            />
          ) : (
            <EmptyState icon="list" title={t('noSteps')} />
          )}
        </Section>
        <Section title={t('groups')}>
          {groups.items.length ? (
            <Table columns={[{ key: 'name', label: t('groups') }, { key: 'members', label: '' }]} rows={groups.items.map((x) => ({ id: x.id, name: tx(x.name), members: t('members', { count: (x.members ?? []).length }) }))} />
          ) : (
            <EmptyState icon="users" title={t('noGroups')} />
          )}
        </Section>
      </Stack>
    </Page>
  )
}
