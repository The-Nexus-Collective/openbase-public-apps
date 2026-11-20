import { useEffect, useMemo, useRef, useState } from 'react'
import type { FileRef, FileVersion } from '@openbase/app-sdk'
import { useAction, useClient, useMe, useReadAction } from '@openbase/app-sdk/react'
import {
  Badge,
  Banner,
  Breadcrumbs,
  Button,
  Canvas,
  Conversation,
  Dialog,
  Disclosure,
  EmptyState,
  FileLink,
  Form,
  List,
  ListItem,
  Menu,
  notify,
  openFileDialog,
  Page,
  PeopleField,
  RichText,
  saveFileDialog,
  Section,
  Select,
  Stack,
  TeamField,
  Text,
  TextField,
  useNavigate,
  useShellContext,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { CommentsResult, ConsolidateActionResult, PageViewResult, RevisionResult, TreeResult } from '../../server/index'
import type { EditorMessage, EditorProps } from '../canvas/editor'
import { useDate, useStrings } from '../i18n'
import { errorText, readableMarkdown, useConfirm } from '../shared'
import { PageReader } from './page-reader'

const WATCHED = ['pages', 'revisions', 'links', 'attachments', 'assets'] as const
type ShareLinkRow = { id: string; prefix: string; createdAt: string; expiresAt: string | null; revokedAt: string | null }

const VERSIONS_SHOWN = 50
const COMMENTS_HEIGHT = 360
const MARKDOWN = 'text/markdown'
const RESTORE_WAIT_MS = 20_000

type Everyone = 'none' | 'view' | 'edit'
type ShareDraft = { viewers: string[]; viewerTeams: string[]; editors: string[]; editorTeams: string[]; everyone: Everyone }

export function PageView({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const me = useMe(app)
  if (!me.user) return <Page title={t.page} />
  if (me.user.role === 'visitor') return <PageReader id={params.id ?? ''} />
  return <MemberPageView params={params} />
}

function MemberPageView({ params }: { params: Record<string, string> }) {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const id = params.id ?? ''
  const view = useReadAction<PageViewResult>(app, 'pageView', id ? { id } : null, { collections: WATCHED })
  const edit = useAction(app, 'editPage')
  const archive = useAction(app, 'archivePage')
  const revert = useAction(app, 'revertPage')
  const consolidate = useAction<ConsolidateActionResult>(app, 'consolidatePage')
  const regenerate = useAction(app, 'regenerateSummary')
  const loadRevision = useAction<RevisionResult>(app, 'revision')
  const share = useAction(app, 'sharePage')
  const setAccess = useAction(app, 'setSpaceAccess')
  const rename = useAction(app, 'renamePage')
  const restore = useAction(app, 'restorePage')
  const createPage = useAction<{ id: string }>(app, 'createPage')
  const importPage = useAction<{ id: string }>(app, 'importPage')
  const readPage = useAction<{ markdown: string }>(app, 'readPage')
  const comments = useReadAction<CommentsResult>(app, 'comments', id ? { page: id } : null, { collections: ['comments'] })
  const addComment = useAction(app, 'addComment')
  const editComment = useAction(app, 'editComment')
  const removeComment = useAction(app, 'removeComment')
  const [editingComment, setEditingComment] = useState<string | undefined>(undefined)
  const [madeLink, setMadeLink] = useState<string | null>(null)
  const linksOf = useAction<{ links: ShareLinkRow[] }>(app, 'shareLinks')
  const createLink = useAction<{ url: string }>(app, 'createShareLink')
  const revokeLink = useAction(app, 'revokeShareLink')
  const [links, setLinks] = useState<ShareLinkRow[] | null>(null)
  const { dialog, confirm } = useConfirm(t)
  const [draft, setDraft] = useState<{ title: string; summary: string; body: string } | null>(null)
  const [shown, setShown] = useState<RevisionResult | null>(null)
  const [sharing, setSharing] = useState<ShareDraft | null>(null)
  const [inside, setInside] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const client = useClient(app)
  const phone = useShellContext().formFactor === 'phone'
  const open = useAction(app, 'openPage')
  const attach = useAction(app, 'attachAsset')
  const loadTree = useAction<TreeResult>(app, 'tree')
  const [details, setDetails] = useState(false)
  const [nodes, setNodes] = useState<TreeResult['nodes']>([])
  const [versions, setVersions] = useState<FileVersion[] | null>(null)
  const [restoring, setRestoring] = useState<{ page: string; file: FileRef; at: number } | null>(null)
  const [writable, setWritable] = useState(false)
  const [unsaved, setUnsaved] = useState<string | null>(null)
  const [large, setLarge] = useState(false)
  const [fresh, setFresh] = useState(0)
  const pinned = useRef<{ page: string; file: FileRef; fresh: number } | null>(null)

  const data = view.data
  const reads = !data || data.page.kind === 'space' || data.page.status !== 'active' || phone
  const content = data?.page.content ?? null
  const writes = data?.access.write === true
  const assets = data?.assets
  const assetIds = (assets ?? []).map((a) => a.id).join()

  useEffect(() => {
    if (!reads && !content && writes) void open.run({ id }).then(() => view.refresh(), () => {})
  }, [id, reads, content === null, writes])

  useEffect(() => {
    if (reads) return
    let live = true
    void loadTree.run({}).then((res) => live && setNodes(res.nodes), () => {})
    return () => {
      live = false
    }
  }, [id, reads])

  useEffect(() => {
    if (!details || reads || !content) return
    let live = true
    void client.files.versions({ collection: 'pages', id, field: 'content' }).then(
      (list) => live && setVersions(list),
      () => live && setVersions([]),
    )
    return () => {
      live = false
    }
  }, [details, id, reads, content?.id])

  useEffect(() => {
    setRestoring(null)
    setWritable(false)
    setLarge(false)
    setEditingComment(undefined)
  }, [id])

  const sharingOpen = sharing !== null
  const linksAllowed = view.data?.access.write === true && view.data.page.status === 'active'
  const loadLinks = () => linksOf.run({ page: id }).then((res) => setLinks(res.links), () => setLinks([]))
  useEffect(() => {
    setMadeLink(null)
    setLinks(null)
    if (sharingOpen && linksAllowed) void loadLinks()
  }, [sharingOpen, linksAllowed, id])

  useEffect(() => {
    if (!restoring) return
    const timer = setTimeout(() => setRestoring((now) => (now === restoring ? null : now)), RESTORE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [restoring])

  const asked = restoring?.page === id ? restoring : null
  const editorProps = useMemo<EditorProps>(
    () => ({
      pages: nodes.filter((n) => n.kind === 'page' && n.id !== id).map((n) => ({ slug: n.slug, title: n.title })),
      restore: asked ? { file: asked.file.id, at: asked.at } : null,
    }),
    [nodes, id, asked],
  )
  const editorFiles = useMemo(() => [...(assets ?? []), ...(asked ? [asked.file] : [])], [assetIds, asked])

  if (!data) {
    return <Page title={t.page}>{view.error ? <Banner tone="danger">{errorText(view.error, t)}</Banner> : null}</Page>
  }
  const { page } = data
  const active = page.status === 'active'
  const sources = Object.values(data.provenance)
  const space = page.kind === 'space'
  const own = data.sharing.own && space
  const mayChange = data.access.write
  const ownEveryone = space && !data.sharing.private && data.admin
  if (reads) pinned.current = null
  else if (content && (pinned.current?.page !== page.id || pinned.current.fresh !== fresh)) pinned.current = { page: page.id, file: content, fresh }
  const editing = !reads && pinned.current?.page === page.id ? pinned.current.file : null

  const reopen = async () => {
    await view.refresh()
    setFresh((n) => n + 1)
  }

  const run = async (call: () => Promise<unknown>, done?: string, rewrites = false) => {
    try {
      await call()
      if (done) void notify(done)
      if (rewrites) await reopen()
      else await view.refresh()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const tidy = () =>
    run(
      async () => {
        const res = await consolidate.run({ id: page.id })
        void notify(res.ok ? (res.changed ? t.consolidated : t.consolidateUnchanged) : t.consolidateRefused)
      },
      undefined,
      true,
    )

  const save = async () => {
    if (!draft) return
    await run(() => edit.run({ id: page.id, title: draft.title, summary: draft.summary, body: draft.body }), t.saved, true)
    setDraft(null)
  }

  const onEditor = (message: EditorMessage) => {
    if (message.type === 'open') {
      const to = nodes.find((n) => n.slug === message.slug)?.id ?? data.links[message.slug]?.id
      if (to) navigate(`/pages/${to}`)
    } else if (message.type === 'asset') void run(() => attach.run({ page: page.id, file: message.file }))
    else if (message.type === 'missing') void view.refresh()
    else if (message.type === 'tooLarge') setLarge(message.large)
    else if (message.type === 'unsaved') {
      setUnsaved(message.text)
      void reopen()
    } else if (restoring?.at === message.at) {
      setRestoring(null)
      void notify(message.ok ? t.reverted : t.versionFailed)
    }
  }

  const saveSharing = async () => {
    if (!sharing) return
    const { everyone, ...lists } = sharing
    await run(() => share.run({ id: page.id, ...lists }), t.shared)
    if (ownEveryone && everyone !== data.sharing.everyone) await run(() => setAccess.run({ id: page.id, access: everyone }))
    setSharing(null)
  }

  const addInside = async () => {
    if (!inside?.trim()) return
    try {
      const made = await createPage.run({ parent: page.id, title: inside })
      setInside(null)
      navigate(`/pages/${made.id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const bringIn = async () => {
    const [file] = (await openFileDialog({ title: t.importPick, accept: ['.md', '.markdown', '.txt', '.docx', '.pdf'] })) ?? []
    if (!file) return
    try {
      const made = await importPage.run({ parent: page.id, file: file.id })
      void notify(t.imported)
      navigate(`/pages/${made.id}`)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const exportPage = async () => {
    try {
      const { markdown } = await readPage.run({ page: page.id })
      const target = await saveFileDialog({ name: `${page.title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 120)}.md`, title: t.exportTitle })
      if (!target) return
      await client.files.save(new Blob([markdown], { type: MARKDOWN }), target)
      void notify(t.exported)
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const makeLink = async () => {
    try {
      const made = await createLink.run({ page: page.id })
      setMadeLink(made.url)
      await loadLinks()
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

  const endLink = (linkId: string) =>
    confirm({
      text: t.revokeLinkConfirm,
      confirm: t.revokeLink,
      danger: true,
      run: async () => {
        try {
          await revokeLink.run({ id: linkId })
          await loadLinks()
        } catch (err) {
          void notify(errorText(err, t))
        }
      },
    })

  const saveName = async () => {
    if (!renaming?.trim()) return
    await run(() => rename.run({ id: page.id, title: renaming }), t.renamed)
    setRenaming(null)
  }

  const more = (id: string) => {
    if (id === 'inside') setInside('')
    if (id === 'import') void bringIn()
    if (id === 'export') void exportPage()
    if (id === 'tidy') void tidy()
    if (id === 'summary') void run(() => regenerate.run({ id: page.id }), t.summaryRewritten)
    if (id === 'share') setSharing({ viewers: data.sharing.viewers, viewerTeams: data.sharing.viewerTeams, editors: data.sharing.editors, editorTeams: data.sharing.editorTeams, everyone: data.sharing.everyone })
    if (id === 'rename') setRenaming(page.title)
    if (id === 'delete') confirm({ text: t.archiveConfirm, confirm: t.archive, danger: true, run: () => run(() => archive.run({ id: page.id })) })
  }

  const summarySection = page.summary ? (
    <Section title={t.summary}>
      <Text tone="muted">{page.summary}</Text>
    </Section>
  ) : null

  const commentsSection = space ? null : (
    <Section title={t.comments}>
      <Conversation
        label={t.comments}
        height={COMMENTS_HEIGHT}
        messages={(comments.data?.comments ?? []).map((c) => ({
          id: c.id,
          at: c.at,
          author: c.author ? { person: c.author } : { name: t.someone },
          text: c.text,
          mine: c.mine,
          edited: c.edited,
          menu: [
            ...(c.mine && active ? [{ id: 'edit', label: t.edit, icon: 'edit' as const }] : []),
            ...(c.removable ? [{ id: 'delete', label: t.removeComment, icon: 'trash' as const, tone: 'danger' as const }] : []),
          ],
        }))}
        placeholder={t.commentPlaceholder}
        mentions
        composer={active}
        editing={editingComment}
        onSend={({ value }) => void run(() => addComment.run({ page: page.id, text: value }).then(() => comments.refresh()))}
        onMessageMenu={({ messageId, actionId }) => {
          if (actionId === 'edit') setEditingComment(messageId)
          if (actionId === 'delete') confirm({ text: t.removeCommentConfirm, confirm: t.removeComment, danger: true, run: () => run(() => removeComment.run({ id: messageId }).then(() => comments.refresh())) })
        }}
        onEdit={({ messageId, value }) => {
          setEditingComment(undefined)
          void run(() => editComment.run({ id: messageId, text: value }).then(() => comments.refresh()))
        }}
        onEditCancel={() => setEditingComment(undefined)}
      />
    </Section>
  )

  const about = (
    <>
      {commentsSection}
      {space || data.children.length ? (
        <Section title={t.inside}>
          {data.children.length ? (
            <List>
              {data.children.map((c) => (
                <ListItem key={c.id} icon="document" title={c.title} subtitle={c.summary || undefined} onPress={() => navigate(`/pages/${c.id}`)} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t.noInside}</Text>
          )}
        </Section>
      ) : null}

      {Object.keys(data.links).length ? (
        <Section title={t.linksTo}>
          <List>
            {Object.entries(data.links).map(([slug, p]) => (
              <ListItem key={slug} icon="link" title={p.title} quiet={p.status !== 'active'} onPress={() => navigate(`/pages/${p.id}`)} />
            ))}
          </List>
        </Section>
      ) : null}

      {space ? null : (
        <Section title={t.backlinks}>
          {data.backlinks.length ? (
            <List>
              {data.backlinks.map((b) => (
                <ListItem key={b.id} icon="link" title={b.title} onPress={() => navigate(`/pages/${b.id}`)} />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t.noBacklinks}</Text>
          )}
        </Section>
      )}

      {space ? null : (
        <Section title={t.attachments}>
          {data.attachments.length ? (
            <Stack>
              {data.attachments.map((a) => (
                <FileLink key={a.id} file={{ id: a.file, name: a.name, size: 0, contentType: 'application/octet-stream' }} label={a.name} />
              ))}
            </Stack>
          ) : (
            <Text tone="muted">{t.noAttachments}</Text>
          )}
        </Section>
      )}

      {sources.length ? (
        <Disclosure title={`${t.sources} (${sources.length})`}>
          <List>
            {sources.map((s) => (
              <ListItem
                key={s.contribution}
                icon="paperclip"
                title={s.title ?? (s.source ? t[`source_${s.source}`] : s.contribution)}
                subtitle={s.source ? t[`source_${s.source}`] : undefined}
                meta={s.at ? date(s.at) : undefined}
                quiet={s.retracted}
                marker={s.retracted ? 'undo' : undefined}
                markerLabel={s.retracted ? t.retracted : undefined}
              />
            ))}
          </List>
        </Disclosure>
      ) : null}

      <Section title={t.history}>
        {data.revisions.length ? (
          <List>
            {data.revisions.map((r) => (
              <ListItem
                key={r.id}
                icon="history"
                title={`${t[`kind_${r.kind}`]} · ${t.revision} ${r.number}`}
                subtitle={[r.changeSummary, t[`by_${r.actorKind}`], r.source ? t[`source_${r.source}`] : null].filter(Boolean).join(' · ')}
                meta={date(r.at)}
                menu={[
                  { id: 'view', label: t.view, icon: 'eye' },
                  ...(active && mayChange ? [{ id: 'revert', label: t.revert, icon: 'restore' }] : []),
                ]}
                onMenuSelect={(choice) => {
                  if (choice === 'view') void loadRevision.run({ page: page.id, number: r.number }).then(setShown, (err: unknown) => void notify(errorText(err, t)))
                  if (choice === 'revert')
                    confirm({ text: t.revertConfirm, confirm: t.revert, run: () => run(() => revert.run({ page: page.id, number: r.number }), t.reverted, true) })
                }}
              />
            ))}
          </List>
        ) : (
          <EmptyState icon="history" title={t.history} />
        )}
      </Section>
    </>
  )

  return (
    <Page
      width={editing ? 'full' : undefined}
      title={own ? t.privateSpace : page.title}
      subtitle={page.aliases.filter((a) => a !== page.title).join(' · ') || undefined}
      icon={space ? (data.sharing.private ? 'lock' : 'folder') : 'document'}
      onRefresh={view.refresh}
      actions={
        !mayChange ? (
          <>
            {editing ? (
              <Button icon="list" onPress={() => setDetails(true)}>
                {t.details}
              </Button>
            ) : null}
            {space ? null : <Menu items={[{ id: 'export', label: t.exportMarkdown, icon: 'download' }]} onSelect={more} />}
          </>
        ) : active ? (
          <>
            {space ? (
              <Button variant="primary" icon="add" onPress={() => setInside('')}>
                {t.newPage}
              </Button>
            ) : editing ? (
              <Button icon="list" onPress={() => setDetails(true)}>
                {t.details}
              </Button>
            ) : (
              <Button variant="primary" icon="edit" onPress={() => setDraft({ title: page.title, summary: page.summary, body: page.body })}>
                {t.edit}
              </Button>
            )}
            <Menu
              items={[
                ...(space ? [] : [{ id: 'inside', label: t.newPage, icon: 'add' }]),
                { id: 'import', label: t.importFile, icon: 'upload' },
                ...(space ? [] : [{ id: 'export', label: t.exportMarkdown, icon: 'download' }]),
                { id: 'share', label: t.share, icon: 'share' },
                ...(own ? [] : [{ id: 'rename', label: t.rename, icon: 'edit' }]),
                ...(space
                  ? []
                  : [
                      { id: 'tidy', label: t.consolidate, icon: 'layers' },
                      { id: 'summary', label: t.regenerateSummary, icon: 'refresh' },
                    ]),
                ...(own || page.defaultSpace ? [] : [{ id: 'delete', label: t.archive, icon: 'trash', tone: 'danger' as const }]),
              ]}
              onSelect={more}
            />
          </>
        ) : (
          <Button variant="primary" icon="restore" loading={restore.loading} onPress={() => void run(() => restore.run({ id: page.id }), t.restored)}>
            {t.restore}
          </Button>
        )
      }
    >
      {data.path.length ? (
        <Breadcrumbs items={[...data.path.map((p) => ({ id: p.id, label: p.title })), { id: page.id, label: page.title }]} onSelect={(to) => navigate(`/pages/${to}`)} />
      ) : null}
      {active ? null : <Banner tone="warning">{t.pageArchived}</Banner>}
      {own ? <Banner tone="info">{t.privateHint}</Banner> : null}
      {editing && large ? <Banner tone="danger">{t.tooLarge}</Banner> : null}
      {editing ? (
        <Canvas<EditorProps, EditorMessage>
          entry="editor"
          fill
          label={page.title}
          document={{ collection: 'pages', record: page.id, field: 'content', file: editing }}
          props={editorProps}
          files={editorFiles}
          saveTo={{ collection: 'assets', field: 'file' }}
          onMessage={onEditor}
          onOpened={(opened) => setWritable(opened.writable)}
        />
      ) : (
        <>
          {summarySection}
          <Section>
            <RichText value={readableMarkdown(page.body, data.links)} />
          </Section>
          {about}
        </>
      )}

      <Dialog open={editing !== null && details} title={t.details} side="right" modal={false} onClose={() => setDetails(false)}>
        {editing ? (
          <>
            {summarySection}
            <Section title={t.versions}>
              {versions?.length ? (
                <List>
                  {versions.slice(0, VERSIONS_SHOWN).map((v) => (
                    <ListItem
                      key={v.id}
                      icon="history"
                      title={date(v.createdAt)}
                      meta={v.current ? t.currentVersion : undefined}
                      menu={mayChange && writable && !v.current ? [{ id: 'restore', label: t.revert, icon: 'restore' }] : undefined}
                      onMenuSelect={() => confirm({ text: t.versionConfirm, confirm: t.revert, run: async () => setRestoring({ page: page.id, file: v, at: Date.now() }) })}
                    />
                  ))}
                </List>
              ) : (
                <Text tone="muted">{versions ? t.noVersions : t.loading}</Text>
              )}
            </Section>
            {about}
          </>
        ) : null}
      </Dialog>

      <Dialog
        open={unsaved !== null}
        title={t.unsavedTitle}
        description={t.unsavedHint}
        size="lg"
        onClose={() => setUnsaved(null)}
        actions={
          <Button variant="primary" onPress={() => setUnsaved(null)}>
            {t.close}
          </Button>
        }
      >
        <TextField label={t.unsavedText} value={unsaved ?? ''} multiline onChange={() => {}} />
      </Dialog>

      <Dialog
        open={draft !== null}
        title={t.edit}
        size="lg"
        onClose={() => setDraft(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setDraft(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={edit.loading} onPress={() => void save()}>
              {t.save}
            </Button>
          </>
        }
      >
        {draft ? (
          <Form onSubmit={() => void save()}>
            <TextField label={t.title} value={draft.title} onChange={(title) => setDraft({ ...draft, title })} required />
            <TextField label={t.summary} value={draft.summary} multiline onChange={(summary) => setDraft({ ...draft, summary })} />
            <TextField label={t.body} value={draft.body} multiline onChange={(body) => setDraft({ ...draft, body })} required />
          </Form>
        ) : null}
      </Dialog>

      <Dialog
        open={sharing !== null}
        title={t.share}
        description={t.shareHint}
        onClose={() => setSharing(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setSharing(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={share.loading || setAccess.loading} onPress={() => void saveSharing()}>
              {t.save}
            </Button>
          </>
        }
      >
        {sharing ? (
          <Form onSubmit={() => void saveSharing()}>
            {ownEveryone ? (
              <Select
                label={t.everyone}
                value={sharing.everyone}
                options={[
                  { value: 'edit', label: t.everyone_edit },
                  { value: 'view', label: t.everyone_view },
                  { value: 'none', label: t.everyone_none },
                ]}
                onChange={(everyone) => setSharing({ ...sharing, everyone: everyone === 'edit' || everyone === 'view' ? everyone : 'none' })}
              />
            ) : null}
            <PeopleField label={t.editors} value={sharing.editors} onChange={(editors) => setSharing({ ...sharing, editors })} />
            <TeamField label={t.editorTeams} value={sharing.editorTeams} onChange={(editorTeams) => setSharing({ ...sharing, editorTeams })} />
            <PeopleField label={t.viewers} value={sharing.viewers} onChange={(viewers) => setSharing({ ...sharing, viewers })} />
            <TeamField label={t.viewerTeams} value={sharing.viewerTeams} onChange={(viewerTeams) => setSharing({ ...sharing, viewerTeams })} />
          </Form>
        ) : null}
        {sharing && linksAllowed ? (
          <Section title={t.shareLinks}>
            <Text tone="muted">{t.shareLinksHint}</Text>
            {madeLink ? (
              <Stack>
                <TextField label={t.newLink} value={madeLink} onChange={() => {}} />
                <Button icon="copy" copy={madeLink}>
                  {t.copyLink}
                </Button>
              </Stack>
            ) : null}
            {links?.length ? (
              <List>
                {links.map((l) => (
                  <ListItem
                    key={l.id}
                    icon="link"
                    title={`${l.prefix}…`}
                    subtitle={l.revokedAt ? t.linkRevoked : l.expiresAt ? `${t.linkExpires} ${date(l.expiresAt)}` : t.linkNoExpiry}
                    meta={date(l.createdAt)}
                    quiet={Boolean(l.revokedAt)}
                    menu={l.revokedAt ? [] : [{ id: 'revoke', label: t.revokeLink, icon: 'trash', tone: 'danger' }]}
                    onMenuSelect={() => endLink(l.id)}
                  />
                ))}
              </List>
            ) : null}
            <Button icon="link" loading={createLink.loading} onPress={() => void makeLink()}>
              {t.createLink}
            </Button>
          </Section>
        ) : null}
      </Dialog>

      <Dialog
        open={inside !== null}
        title={t.newPage}
        onClose={() => setInside(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setInside(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={createPage.loading} onPress={() => void addInside()}>
              {t.create}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void addInside()}>
          <TextField label={t.title} value={inside ?? ''} onChange={setInside} required />
        </Form>
      </Dialog>

      <Dialog
        open={renaming !== null}
        title={t.rename}
        onClose={() => setRenaming(null)}
        actions={
          <>
            <Button variant="ghost" onPress={() => setRenaming(null)}>
              {t.cancel}
            </Button>
            <Button variant="primary" loading={rename.loading} onPress={() => void saveName()}>
              {t.save}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void saveName()}>
          <TextField label={t.title} value={renaming ?? ''} onChange={setRenaming} required />
        </Form>
      </Dialog>

      <Dialog open={shown !== null} title={shown ? `${t.revision} ${shown.number}: ${shown.title}` : ''} size="lg" side="right" onClose={() => setShown(null)}>
        {shown ? (
          <Stack>
            <Badge tone="neutral">{t[`kind_${shown.kind}`]}</Badge>
            {shown.summary ? <Text tone="muted">{shown.summary}</Text> : null}
            <RichText value={readableMarkdown(shown.body)} />
          </Stack>
        ) : null}
      </Dialog>
      {dialog}
    </Page>
  )
}
