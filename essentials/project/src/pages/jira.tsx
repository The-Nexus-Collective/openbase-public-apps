import { useEffect, useRef, useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Dialog, EmptyState, Form, List, ListItem, Page, Properties, Property, Section, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { KEY } from '../../shared/project'
import { useT } from '../i18n'
import { attempt, errorText } from '../project'

type Overview = {
  site: { site: string; email: string } | null
  origins: { origin: string; status: 'pending' | 'approved' | 'rejected' }[]
  imports: { id: string; project: string; name: string; space: string | null; done: boolean; tasks: number }[]
  unmatched: { accountId: string; name: string }[]
}
type Project = { id: string; key: string; name: string }

export function JiraPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const overview = useReadAction<Overview>(app, 'jiraOverview', {}, { collections: ['jiraSites', 'jiraImports', 'jiraPeople'] })
  const connect = useAction(app, 'jiraConnect')
  const listProjects = useAction(app, 'jiraProjects')
  const start = useAction(app, 'jiraStart')
  const step = useAction(app, 'jiraStep')
  const rerun = useAction(app, 'jiraRerun')
  const match = useAction(app, 'jiraMatch')
  const [site, setSite] = useState('')
  const [email, setEmail] = useState('')
  const [token, setToken] = useState('')
  const [editing, setEditing] = useState(false)
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [chosen, setChosen] = useState<Project | null>(null)
  const [key, setKey] = useState('')
  const [running, setRunning] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [counts, setCounts] = useState({ imported: 0, updated: 0, comments: 0, files: 0, failed: 0 })
  const [shown, setShown] = useState<string | null>(null)
  const stop = useRef(false)

  useEffect(() => {
    if (!running) return
    stop.current = false
    setCounts({ imported: 0, updated: 0, comments: 0, files: 0, failed: 0 })
    setShown(running)
    let alive = true
    void (async () => {
      try {
        for (;;) {
          const out = (await step.run({ import: running })) as { done: boolean; imported: number; updated: number; comments: number; files: number; failed: number }
          setCounts((c) => ({ imported: c.imported + out.imported, updated: c.updated + out.updated, comments: c.comments + out.comments, files: c.files + out.files, failed: c.failed + out.failed }))
          await overview.refresh()
          if (out.done || stop.current || !alive) break
        }
      } catch (err) {
        if (alive) setError(errorText(err, t))
      }
      if (alive) setRunning(null)
    })()
    return () => {
      alive = false
    }
  }, [running])

  const data = overview.data
  if (overview.error) return <Page title={t('jiraImport')}><EmptyState icon="lock" title={t('onlyWorkspaceAdmins')} description={errorText(overview.error, t)} /></Page>
  if (!data) return <Page title={t('jiraImport')}>{null}</Page>
  const approved = !!data.site && data.origins.some((o) => o.origin === data.site!.site && o.status === 'approved')
  const save = () =>
    void attempt(connect.run({ site, email, token }), t).then((ok) => {
      if (!ok) return
      setToken('')
      setEditing(false)
      void overview.refresh()
    })
  const begin = () => {
    if (!chosen) return
    void attempt(
      start.run({ project: chosen.key, name: chosen.name, ...(KEY.test(chosen.key) ? {} : { key }) }).then((out) => {
        setChosen(null)
        setError(null)
        setRunning((out as { import: string }).import)
      }),
      t,
    )
  }
  return (
    <Page title={t('jiraImport')} subtitle={t('jiraImportText')} icon="upload" onRefresh={overview.refresh}>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Section
        title={t('jiraSite')}
        actions={data.site && !editing ? <Button size="sm" variant="ghost" icon="edit" onPress={() => { setSite(data.site!.site); setEmail(data.site!.email); setEditing(true) }}>{t('change')}</Button> : null}
      >
        {data.site && !editing ? (
          <Properties>
            <Property label={t('jiraSite')} value={data.site.site} readOnly />
            <Property label={t('jiraAccount')} value={data.site.email} readOnly />
            {data.origins.map((o) => (
              <Property key={o.origin} label={t(o.origin === data.site!.site ? 'callsToJira' : 'jiraAttachments')} value={t(o.status === 'approved' ? 'originApproved' : o.status === 'rejected' ? 'originRejected' : 'originPending')} readOnly />
            ))}
          </Properties>
        ) : (
          <Form onSubmit={save}>
            <TextField label={t('jiraSite')} value={site} onChange={setSite} placeholder="example.atlassian.net" required />
            <TextField label={t('jiraAccount')} type="email" value={email} onChange={setEmail} required />
            <TextField label={t('jiraToken')} type="password" value={token} onChange={setToken} description={t('jiraTokenText')} required />
            <Button variant="primary" loading={connect.loading} disabled={!site.trim() || !email.trim() || !token.trim()} onPress={save}>
              {t('connect')}
            </Button>
          </Form>
        )}
        {data.site && !approved ? <Banner tone="warning">{t('originsWaiting')}</Banner> : null}
      </Section>
      {approved ? (
        <Section
          title={t('jiraProjects')}
          actions={<Button size="sm" variant="ghost" icon="refresh" loading={listProjects.loading} onPress={() => void attempt(listProjects.run({}).then((out) => setProjects((out as { projects: Project[] }).projects)), t)}>{t(projects ? 'reload' : 'loadProjects')}</Button>}
        >
          {projects ? (
            <List>
              {projects.map((p) => (
                <ListItem key={p.id} title={p.name} subtitle={p.key} actions={<Button size="sm" disabled={!!running} onPress={() => { setChosen(p); setKey(KEY.test(p.key) ? p.key : '') }}>{t('importThis')}</Button>} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('loadProjectsText')}</Text>
          )}
        </Section>
      ) : null}
      {data.imports.length ? (
        <Section title={t('jiraImports')}>
          <List>
            {data.imports.map((i) => (
              <ListItem
                key={i.id}
                title={`${i.name} (${i.project})`}
                subtitle={shown === i.id ? [t('importCounts', counts), ...(counts.failed ? [t('importSkipped', counts)] : [])].join(' · ') : t('tasks', { n: i.tasks })}
                actions={
                  <>
                    <Badge tone={i.done ? 'success' : running === i.id ? 'info' : 'warning'}>{t(i.done ? 'importDone' : running === i.id ? 'importRunning' : 'importPaused')}</Badge>
                    {running === i.id ? (
                      <Button size="sm" variant="ghost" onPress={() => (stop.current = true)}>{t('pause')}</Button>
                    ) : i.done ? (
                      <Button size="sm" variant="ghost" disabled={!!running} onPress={() => void attempt(rerun.run({ import: i.id }).then(() => setRunning(i.id)), t)}>{t('runAgain')}</Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={!!running} onPress={() => setRunning(i.id)}>{t('continue')}</Button>
                    )}
                  </>
                }
                onPress={i.space ? () => navigate(`/spaces/${i.space}`) : undefined}
              />
            ))}
          </List>
        </Section>
      ) : null}
      {data.unmatched.length ? (
        <Section title={t('jiraPeople')} description={t('jiraPeopleText')}>
          <Properties>
            {data.unmatched.map((u) => (
              <Property key={u.accountId} label={u.name} type="person" value="" onChange={(v) => v && void attempt(match.run({ accountId: u.accountId, person: String(v) }), t)} />
            ))}
          </Properties>
        </Section>
      ) : null}
      <Dialog
        open={chosen !== null}
        title={t('importProject', { name: chosen?.name ?? '' })}
        onClose={() => setChosen(null)}
        actions={
          <>
            <Button onPress={() => setChosen(null)}>{t('cancel')}</Button>
            <Button variant="primary" loading={start.loading} disabled={!KEY.test(chosen && KEY.test(chosen.key) ? chosen.key : key)} onPress={begin}>
              {t('startImport')}
            </Button>
          </>
        }
      >
        <Form onSubmit={begin}>
          <Text>{t('startImportText')}</Text>
          {chosen && !KEY.test(chosen.key) ? <TextField label={t('key')} value={key} onChange={(v) => setKey(v.toUpperCase())} description={t('jiraKeyText', { key: chosen.key })} required autoFocus /> : null}
        </Form>
      </Dialog>
    </Page>
  )
}
