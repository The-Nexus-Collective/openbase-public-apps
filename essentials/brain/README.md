# Brain

What a workspace knows, as a tree of pages in spaces. People and the assistant
hand in knowledge (a decision, a meeting summary, a document, a correction);
the app sorts each piece onto the page of its subject, keeps every earlier
state of every page, and says where each statement came from. Brain is an
official Openbase.one app that workspaces install from the App Store.

The design for where this is going is [docs/brain-v2.md](../../docs/brain-v2.md).

## Data

| Collection | What it holds | Who sees it |
|---|---|---|
| `pages` | Spaces and pages: title, slug (the topic key, linked as `[[slug]]`), summary, markdown body, other names, active or archived, the page it sits in, who it is shared with | whoever may read the place it sits in, and the people and teams it is shared with |
| `revisions` | The state of a page before each change through the app, with who or what changed it, why, and the content file it held (append-only) | whoever reads the page |
| `contributions` | Knowledge handed in, with its source, status and the audit of how it was sorted in | the person who handed it in, and admins unless it was sorted into a private or partly shared place (`adminVisible`) |
| `links` | The `[[slug]]` links of active pages, so a page finds who links to it | whoever reads the page |
| `attachments` | Files in Files a page was written from | whoever reads the page |
| `assets` | Pictures and files people placed on a page in the editor | whoever reads the page |

Pages change only through actions; nobody writes records directly. The one
thing a client writes itself is a new file in `pages.content`, which the
platform allows whoever may change the page.

### Content

- `pages.content` is a JSON file: `{ v: 1, blocks, provenance }`. A block is
  `{ id, type, props, content, children }`, the shape of the BlockNote editor;
  `provenance` names the contributions a block came from.
- `pages.body` is the same text as markdown, for search, the assistant and
  `knowledge@1`. `shared/blocks/markdown.ts` converts both ways: GFM, a
  `<details>` toggle, `[[slug|label]]` page mentions, `file:<id>` images and
  files, and the `<!-- contrib:<id> -->` source markers.
- A change through the app writes the file and the body in one update and
  keeps the body as it was handed in. Blocks the change did not touch keep
  their ids and whatever markdown cannot say, and a block markdown has no
  form for stays where it was.
- The file is untrusted: anyone who may change the page can save any bytes.
  `shared/blocks/envelope.ts` reads it with limits on size and nesting,
  refuses ids and names that could reach into objects, and strips characters
  a record cannot hold. Text is written so that it stays text, and a link
  whose address would run code is written as plain text.
- Reading markdown takes time in proportion to its length, whatever it
  holds. The text is read in pieces, cut at blank lines and inside very long
  runs of lines, and a paragraph whose marks would cost work out of
  proportion to its length is read as plain text. A file whose text would
  grow past 16 MB as markdown is not content.
- When a change comes in as markdown, a block is kept as it was if its own
  markdown reads back as what the new text says in its place, also when that
  is several blocks (a paragraph with blocks indented under it).
- A file saved on its own is noticed by the `pageChanged` trigger, which sets
  the `extract` timer; that writes the body, the summary and the links from
  the file. `extractedFrom` names the file the body was written from. A file
  that is no content is skipped, and a text too long for one record keeps its
  start in the body (`bodyTruncated`).
- Every file the field held stays as a version; a revision names the file the
  page held before the change, and restoring it writes those blocks back.

### The editor

- On a computer a page opens in a block editor (`src/canvas/`, BlockNote in
  the shell's canvas). The shell holds the session: it loads `pages.content`
  with the person's rights, keeps every save as a version and runs the room
  for editing together. Someone who may only view the page gets the same
  editor read only.
- A page that has no content yet gets one from `openPage` before the editor
  opens; the text stays as it is.
- Editing together runs over the shell's room. `provider.ts` carries Yjs
  updates and who is present through it; the first person seeds the room from
  the file, the others join from the room's state, and a dropped line heals
  when it is back.
- The page saves itself five seconds after the last change, and at the
  latest after thirty seconds of typing (`autosave.ts`). Of everyone in the
  room one saves: the one with the lowest id among those present
  (`saving.ts`). Someone whose line stays down for 45 seconds saves alone.
- The canvas has no network. A picture is uploaded through the shell into
  `assets.file`, `attachAsset` keeps it with the page, and the block holds
  `file:<id>`; the canvas reads it back through the shell. A picture from
  the web is not shown.
- `@` in the text links another page. The details panel lists the versions
  of the content file; restoring one replaces the content for everyone
  editing.
- What a content file cannot hold (a table of more than 1,000 rows or 100
  columns, blocks nested more than 40 deep) is not saved; the page says so
  until it fits. When the page changed under an editor (a server-side change,
  or a line that came back after others saved) and its saves are refused,
  the editor reopens on the current state and shows the text that was not
  saved, to copy from.
- A version is restored only in the editor of the page it belongs to, and
  only while that editor may save. An empty page starts with one empty
  paragraph, so people who start typing at once share it.
- On a phone a page is read as text, and changed as text with `editPage`.

### Spaces, sharing and the tree

- A page sits in a space or in another page (`parent`). Reading and changing
  flow down: whoever may read the place reads the page, whoever may change
  the place changes the page.
- Spaces are the top level. Only admins create, rename, share and delete
  them, and set what everyone may do in each: nothing, view or edit
  (`membersView`, `membersEdit`). New knowledge goes to the one space marked
  `defaultSpace`.
- Every person has a private space (`privateOf`), made the first time they
  open the app. Admins do not see it in the app.
- A page is shared with people and teams to view or to edit (`viewers`,
  `viewerTeams`, `editors`, `editorTeams`). Sharing only adds access.
- Admins reach every shared space (`adminManaged`).
- A page moves with everything inside it. That needs the right to change the
  page, the place it sits in and the new place, and a page moves into a
  private or partly shared place only from inside it: nothing leaves
  everyone else's reach by a move.
- Deleting a page archives it with every page inside it; each keeps the id of
  the page it left with (`trashRoot`), so restoring that page restores all.
- The access flags are always stored as `true` or `false`, never left empty.
  The platform fills an empty `membersEdit` or `adminManaged` with `true`
  whenever this version is switched to, which is how earlier pages stay open;
  a page that left them empty would be opened to everyone on the next switch.

Pages from before spaces existed keep working: at the switch every one of them
stays open to all members, and the `sweep` trigger then moves them into the
space for new knowledge.

## Actions

Every action is a described contract, so the assistant can do what the screens do.

| Action | Effect | What it does |
|---|---|---|
| `contribute` | write | Hands in knowledge (`source`, `title`, `content`, `provenance`, `explicit`). Empty, too short or secret-bearing content is declined unless `explicit`. Same content from the same source and person is kept once. |
| `correct` | write | Corrects a page named by `page` or `title`; `supersedes`, `reason`, `sources`. Handed in like knowledge and rewrites the section it contradicts. |
| `retract` | write | Takes a contribution back; every page it changed records the retraction. |
| `readPage` | read | One page as markdown, with its other names and backlinks, by `page` or `title`; also `kind`, `parent`, the pages above it (`path`, outermost first) and the pages inside it (`children`). |
| `search` | read | Pages by what they say (`query`), best first, at most `limit` (10, up to 20), optionally `within` one page and the pages inside it. Each hit: the page, its title, the passage that matched and the titles of the pages above it. Deleted pages are left out; the pages above a hit are named only as far as the person may read them. |
| `listBacklinks` | read | Active pages linking to a page. |
| `updates` | read | Page changes of given contributions, of a message or conversation, or the latest of the workspace, with whether each can still be reverted. |
| `pageView` | read | A page with links, backlinks, sources, attachments and history (the page screen). |
| `revision` | read | One earlier state of a page. |
| `editPage` | write | A person's own text for a page; the previous state stays in the history. |
| `openPage` | write | Gets a page ready for the editor: writes its content from its text when it has none. |
| `attachAsset` | write | Keeps a picture or file placed on a page with that page. |
| `archivePage` | write | Deletes a page with every page inside it. |
| `restorePage` | write | Brings a deleted page back, with the pages deleted with it. |
| `renamePage` | write | Gives a page or space another title; the slug stays. |
| `enter` | write | Makes the person's private space on first use and starts moving earlier pages into the space for new knowledge. |
| `tree` | read | The spaces and pages the person may read, each with the place it sits in. |
| `createPage` | write | An empty page inside a space or page the person may change. |
| `importPage` | write | A drive file as a new page inside a place the person may change: its text read as markdown, the file name as title, the file attached. |
| `shareLinks` | read | A page's share links, revoked ones included; for someone who may change the page. |
| `createShareLink` | write | A link anyone can read the page and the pages inside it with, without signing in; `expiresAt` ends it. Answers the address once. |
| `revokeShareLink` | write | Ends a share link at once. |
| `comments` | read | A page's comments, oldest first, with whether the person may remove each. |
| `addComment` | write | A comment on a page the person may read; `@[Name](person:<id>)` mentions are told if they may read the page. |
| `editComment` | write | Changes a comment; its author only. |
| `removeComment` | write | Removes a comment; its author or someone who may change the page. |
| `createSpace` | write | A space, with what everyone may do in it. Admins only. |
| `setSpaceAccess` | write | What everyone may do in a shared space: `none`, `view` or `edit`. Admins only. |
| `movePage` | write | Moves a page with everything inside it; needs the right to change the page and the new place. |
| `sharePage` | write | Sets the people and teams that may view or edit a page and everything inside it. |
| `revertPage` | write | Restores a page to an earlier revision, as a new revision. |
| `consolidatePage` | write | Rewrites a page into one coherent text; refused when it would lose content or a source marker. |
| `regenerateSummary` | write | Writes the page's summary anew. |
| `digest` | write | Reads a file from Files and hands in what it teaches. |
| `note` | write | Keeps a note a person wrote. |
| `reprocess` | write | Sorts a failed contribution in again. |
| `jobs` | read | Contributions and pages per status, what waits and what failed. |

The `ingest` trigger runs on every new contribution, as the person who handed
it in, and one run stays on one side. Knowledge handed in reads and changes
shared pages that person may change, and a new page goes to the space for
new knowledge; when they may not change that space, the run works in their
private space instead. A correction aimed at a page in a private or partly
shared place reads and changes only pages of that place, and admins do not
see its contribution. Pages are folded into one another only when they sit in
the same place. The `sweep`, `pageChanged` and `extract` triggers run as the app.

## knowledge@1

Brain holds `knowledge@1`: other apps and the assistant reach its pages through
`callFormat('knowledge@1', ...)` without knowing the app. The format maps
`title`, `summary`, `body`, `aliases`, `status`, `kind` and `parent` of `pages`
and the actions `contribute`, `correct`, `retract` and `search`.

Search uses the platform's semantic search on `title`, `summary` and `body`,
which cuts the text into passages itself, so Brain keeps no passages of its
own. It reaches the first 50 KB of a page's text (the body); `within` reads up
to 50 hits and keeps those inside the page.

## Development

The app lives in its repository in the Openbase.one workspace (`openbase clone brain`) and goes
live like every builder's app:

```bash
openbase dev        # locally, on preview data
openbase design     # design.json to the platform; it publishes only a confirmed design
openbase deploy     # push, build and checks
openbase test       # tests/ against the preview build
openbase publish    # the next App Store version; it stays official
```

## Parity with the Company Brain in the shell

The old Brain lived in `apps/web` and was removed when the assistant switched
over to this app (the old code is the state before that switch). Each feature
below names the old code (`file:function`) and where it lives now. `[x]` is ported, `[ ]` is not (with the reason). Paths
are relative to `apps/web/src/` for the old code and to this folder for the new.

### Capture

- [x] Slug of a title — `lib/company-brain/engine.ts:slugifyBrainTitle` → `server/wiki.ts:slugify`
- [x] Alias normalisation — `engine.ts:normalizeAlias` → `server/wiki.ts:normalizeAlias`
- [x] Contribution title fallback — `engine.ts:renderContributionTitle` → `server/wiki.ts:contributionTitle`
- [x] Capture policy (empty, raw connector context, secrets, too short unless an explicit knowledge event) — `engine.ts:evaluateBrainCapture`, `engine.ts:shouldCaptureAssistantMessage` → `server/wiki.ts:evaluateCapture`
- [x] Capture with dedupe — `engine.ts:captureBrainContribution`, `engine.ts:hashContent` → `server/engine.ts:capture`, action `contribute`. Changed: the hash covers source, person and content (the old one tenant-wide per source), because a contribution is only visible to the person who handed it in
- [x] Capture scopes and listening mode — `engine.ts:getBrainScope`, `ensureBrainScope`, `setBrainScopeMode`, `isProjectConversation`, `replayBrainScope`, `api/company-brain/scopes/route.ts` → stay with the assistant (`apps/web/src/lib/knowledge/capture.ts`, table `capture_modes`): whether a conversation is listened to is the assistant's decision, it then calls `contribute` as the person
- [x] Manual note — `components/knowledge/knowledge-upload-card.tsx` (summary form) → action `note`, screen Add knowledge

### Ingest

- [x] Worker per contribution — `engine.ts:processBrainContribution`, `lib/jobs/brain-ingest-job.ts` (queue `brain-ingest`) → `server/engine.ts:ingest`, trigger `ingest`
- [x] Candidate pages — `engine.ts:findCandidatePages`, `candidateRowToPage` → `server/engine.ts:candidatePages` (semantic index of `pages` instead of the title embedding, plus the slug hint)
- [x] Ingest prompts — `engine.ts:buildIngestPrompts`, `renderCandidateBlock`, `indent` → `server/prompts.ts:ingestPrompts`, `candidateBlock`
- [x] Decision extraction, no page minted when the model fails — `engine.ts:extractIngestDecisions` → `server/engine.ts:extractDecisions` (JSON through `ctx.ai.text({ output: 'json' })` instead of jsonrepair)
- [x] Decision normalisation and demotion of aspect pages onto the subject's page — `engine.ts:normalizeDecisions`, `canonicalTitleTokens`, `asciiFold`, `findEntityPageForAspectTitle`, `findEntityPageForAspectContent` → `server/wiki.ts:normalizeDecisions`, `titleTokens`, `asciiFold`, `entityForAspectTitle`, `entityForAspectContent`
- [x] — `engine.ts:findDemotionTarget` was not called by the old code; nothing to port
- [x] Apply a decision (append or rewrite a section, aliases, provenance marker) — `engine.ts:applyDecisionToPage`, `annotateContributionBlock`, `upsertSectionIntoMarkdown`, `replaceSectionInMarkdown`, `parseMarkdownSections`, `renderMarkdownSections` → `server/engine.ts:applyDecision`, `server/wiki.ts:annotate`, `upsertSection`, `replaceSection`
- [x] Merge sibling pages — `engine.ts:mergePagesIntoTarget` → `server/engine.ts:mergePages`
- [x] Create a page with revision 0 — `engine.ts:createPage`, `loadPageBySlug` → `server/engine.ts:createPage`, `pageBySlug`
- [x] Revision snapshot before each change — `engine.ts:snapshotRevision` → `server/engine.ts:snapshot`, `commit`, `changePage`. Changed: a page is written only over the version the change was computed from, and an ingest that lost the race recomputes its change from the page as the other left it, so ingests running side by side never overwrite each other. A revision's number is the page version it replaced
- [x] Alias merge — `engine.ts:mergeAliases` → `server/wiki.ts:mergeAliases`
- [x] Identity card summary and when to rewrite it — `engine.ts:deriveSummaryFromBody`, `generatePageIdentityCard`, `shouldRegeneratePageSummary`, `maybeRegeneratePageSummary` → `server/wiki.ts:snippetSummary`, `shouldRegenerateSummary`, `server/engine.ts:identityCard`, `summaryFor`, `server/prompts.ts:identityCardPrompts`
- [x] Retrieval embeddings — `engine.ts:refreshTitleEmbedding`, `reembedPageForRetrieval`, `vectorLiteral` → replaced by `search: 'semantic'` on `pages` (the platform index)
- [x] Source document attached to touched pages — attachment insert in `engine.ts:processBrainContribution` → `server/engine.ts:ingest`, collection `attachments`. Changed: a failed attachment write fails the ingest instead of being logged
- [x] Consolidation after ingest — `engine.ts:runConsolidationOnPage` (from the worker) → `server/engine.ts:ingest` → `consolidatePage`
- [x] Ingest status: processed, redundant, failed with audit — `engine.ts:processBrainContribution` → `server/engine.ts:ingest` (`audit` on the contribution, validation issues kept in the error)

### Pages, history, corrections

- [x] Page list — `engine.ts:listBrainPages`, `api/wiki/route.ts:GET` → screen Knowledge (`useCollection('pages')` with semantic search)
- [x] Page by slug — `engine.ts:getBrainPageBySlug`, `api/wiki/pages/[slug]/route.ts:GET`, `(work)/wiki/[slug]/page.tsx` → actions `readPage`, `pageView`, screen `/pages/:id`
- [x] Provenance of a page — `engine.ts:getBrainPageProvenance`, `extractContributionIds` → `server/engine.ts:provenanceOf`, `server/wiki.ts:contributionIdsIn`
- [x] Recent updates of the workspace — `engine.ts:listBrainRecentUpdates`, `api/wiki/route.ts:GET` → action `updates`, screen Status (Recent changes)
- [x] Page history and one revision — `engine.ts:listBrainPageRevisions`, `getBrainPageRevision`, `api/wiki/pages/[slug]/history/route.ts`, `history/[rev]/route.ts` → action `pageView` (history), action `revision`, page screen history with view
- [x] Manual edit — `engine.ts:updateBrainPageContent`, `api/wiki/pages/[slug]/route.ts:PUT` → action `editPage`
- [x] Retract a contribution — `engine.ts:retractContribution`, `api/company-brain/contributions/[id]/retract/route.ts` → action `retract`, screen Contributions. Changed: only the person who handed it in or an admin may retract (the old route also let members of the conversation)
- [x] Revert to a revision — `engine.ts:revertBrainPageToRevision`, `parseRevertChangeSummary`, `api/wiki/pages/[slug]/revert/route.ts` → action `revertPage`, `server/wiki.ts:revertedTo`
- [x] Updates of a message, contributions or conversation — `engine.ts:listWikiUpdatesForMessage`, `listWikiUpdatesForContributionIds`, `listWikiUpdatesForConversation`, `rowToWikiUpdate`, `api/conversations/[id]/wiki-updates/route.ts` → action `updates`
- [x] Contribution status of a message or ids — `engine.ts:listBrainContributionStatusForMessage`, `listBrainContributionStatusByIds` → action `updates` (`contributions` with status and revisions produced)
- [x] Correction — `engine.ts:proposeBrainCorrection`, `loadPageById`, chat tool `propose_brain_correction` → action `correct`
- [x] Archive — `engine.ts:archiveBrainPage`, `archiveBrainPageBySlug`, `api/wiki/pages/[slug]/route.ts:DELETE` → action `archivePage`
- [x] Regenerate summary — `engine.ts:regenerateBrainPageSummary`, `api/wiki/pages/[slug]/regenerate-summary/route.ts` → action `regenerateSummary`. Changed: the rewrite is a revision, so the previous summary can be restored
- [x] Consolidate — `engine.ts:buildConsolidationPrompts`, `runConsolidationOnPage`, `consolidateBrainPage`, `consolidatePageById`, `api/wiki/pages/[slug]/consolidate/route.ts` → `server/prompts.ts:consolidationPrompts`, `server/engine.ts:consolidatePage`, action `consolidatePage`
- [x] Attachments — `engine.ts:listPageAttachments`, `findPageAttachment`, `api/wiki/pages/[slug]/attachments/[docId]/route.ts` → `server/engine.ts:attachmentsOf`, page screen (opens the file in Files)
- [x] Wiki links and backlinks — `engine.ts:parseWikiLinks`, `getPageTitleMap`, `findBacklinks`, `api/wiki/pages/[slug]/backlinks/route.ts`, chat tool `list_wiki_backlinks` → `server/wiki.ts:parseWikiLinks`, collection `links`, `server/engine.ts:backlinks`, `linkedPages`, action `listBacklinks`
- [x] Read a page for the assistant — chat tool `read_wiki_page`, `lib/wiki-engine.ts:readWikiFile` → action `readPage`, `server/engine.ts:pageMarkdown`
- [ ] Table of contents on the page screen — `components/knowledge/knowledge-browser.tsx` (`toc`) — not ported: `RichText` gives headings no anchors to jump to; the page renders all its sections, so nothing on it is out of reach

### Documents and jobs

- [x] Upload and digest — `engine.ts:buildDigestPrompts`, `digestDocumentForWiki`, `api/wiki/upload/route.ts` → `server/prompts.ts:digestPrompts`, `server/engine.ts:digestFile`, action `digest`, screen Add knowledge (the file goes to Files first)
- [x] Contribution list — `api/wiki/contributions/route.ts` → screen Contributions
- [x] Job status and scheduler health — `api/wiki/jobs/route.ts`, `lib/queue.ts:isSchedulerHealthy` → action `jobs`, screen Status (the platform runs triggers; there is no separate scheduler)
- [x] Ingest audit for debugging — `api/wiki/debug/contributions/route.ts` → `audit` on each contribution (admins read every contribution); the Status screen shows why one failed
- [x] Reprocess a failed contribution — re-run by the worker → action `reprocess`
- [x] Raw source ingest and wiki query — `lib/wiki-engine.ts:ingestSource` (already a no-op, nothing to port), `queryWiki`, `listWikiPages` → the assistant's `search_company_knowledge` and `read_workspace_item` over the workspace index, which covers `pages` (`apps/web/src/lib/chat/workspace-knowledge.ts`)

### Tests

- [x] Capture and dedupe — `tests/capture.test.ts`
- [x] Ingest create and update with revisions, redundant, aspect demotion, merge, consolidation — `tests/ingest.test.ts`
- [x] Revert, edit, archive, backlinks, read, access — `tests/pages.test.ts`
- [x] One subject, one page: concurrent contributions proposing the same page, title variants — `lib/company-brain/evals/ingest-scenarios.ts`, `__tests__/ingest-scenarios.test.ts` → `tests/scenarios.test.ts`
- [x] knowledge@1 contribute, correct, retract, access — `tests/knowledge-format.test.ts`
- [x] Double submit, personal data, note, summary, jobs, page view, revision, refusals — `tests/actions.test.ts`
- [x] Rules and scenarios — `design.json`; each test that proves a scenario carries its id (`[S1]` …), and every action is called by a test
- [ ] Digest of a file — only the refusal of a file the person cannot read: the local harness has no file text extraction
- [ ] Ingest prompt quality against a real model — not covered: tests script the model's answers, so they check what the app does with an answer, not what the model answers
