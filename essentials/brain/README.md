# Brain

The memory of a company and its agents. People, apps and agents hand in
knowledge (a decision, a meeting summary, a document, a correction); the app
sorts each piece onto the page of its subject (a topic), keeps every earlier
state of every page, and says where each statement came from. The assistant,
app agents and MCP agents read and write it through `knowledge@1` and the
actions below; Brain runs no agent of its own. Writing pages by hand, the
page tree, sharing and share links belong to OpenPages
([docs/brain-openpages-split.md](../../docs/brain-openpages-split.md)).

## Data

| Collection | What it holds | Who sees it |
|---|---|---|
| `topics` | One page per subject: title, slug (the topic key, linked as `[[slug]]`), summary, markdown body, other names, active or archived, shared with the workspace or private to one person | every member for a shared page; only its person for a private one, admins included |
| `history` | The state of a page before each change, with who or what changed it and why (append-only) | whoever reads the page |
| `contributions` | Knowledge handed in, with its source, status and the audit of how it was sorted in | the person who handed it in, and admins unless it was sorted onto a private page (`adminVisible`) |
| `topicLinks` | The `[[slug]]` links of active pages, so a page finds who links to it | whoever reads the page |
| `sources` | Files in Files a page was written from | whoever reads the page |

Pages change only through actions; nobody writes records directly.

The collections of Brain v2 (`pages`, `revisions`, `links`, `attachments`,
`assets`, `comments`) are listed in `removedCollections`: their records stay
stored but are no longer shown.

### Shared and private

Knowledge goes onto the shared pages (`shared`), which every member reads
and changes through the actions. Knowledge handed in with `private` goes onto
pages private to the person handing it in (`privateOf`); nobody else reads
them, admins included, and admins do not see its contribution. One ingest run
stays on one side: shared knowledge never changes a private page and private
knowledge never a shared one, a correction stays on the side of the page it
names, and pages are folded into one another only on the same side. A title
whose slug is taken on the other side gets a page of its own whose slug ends
in random characters. Finer access to topics comes later.

## Actions

Every action is a described contract, so the assistant can do what the screens do.

| Action | Effect | What it does |
|---|---|---|
| `contribute` | write | Hands in knowledge (`source`, `title`, `content`, `provenance`, `explicit`, `private`). Empty, too short or secret-bearing content is declined unless `explicit`. Same content from the same source and person is kept once. |
| `correct` | write | Corrects a page named by `page` or `title`; `supersedes`, `reason`, `sources`. Handed in like knowledge and rewrites the section it contradicts. |
| `retract` | write | Takes a contribution back; every page it changed records the retraction. |
| `readPage` | read | One page as markdown, with its other names, backlinks and whether it is shared, by `page` or `title`. |
| `search` | read | Pages by what they say (`query`), best first, at most `limit` (10, up to 20), optionally `within` one page. Each hit: the page, its title and the passage that matched. Deleted pages and pages the person may not read are left out. |
| `listBacklinks` | read | Active pages linking to a page. |
| `updates` | read | Page changes of given contributions, of a message or conversation, or the latest of the workspace, with whether each can still be reverted. |
| `pageView` | read | A page with links, backlinks, sources, the files it was written from, its history and what the reader may do (the page screen). |
| `revision` | read | One earlier state of a page. |
| `archivePage` | write | Deletes a page. |
| `restorePage` | write | Brings a deleted page back. |
| `revertPage` | write | Restores a page to an earlier revision, as a new revision. |
| `consolidatePage` | write | Rewrites a page into one coherent text; refused when it would lose content or a source marker. |
| `regenerateSummary` | write | Writes the page's summary anew. |
| `digest` | write | Reads a file from Files and hands in what it teaches. |
| `note` | write | Keeps a note a person wrote. |
| `reprocess` | write | Sorts a failed contribution in again. |
| `jobs` | read | Contributions and pages per status, what waits and what failed. |

The `ingest` trigger runs on every new contribution, as the person who handed
it in.

## knowledge@1

Brain defines and holds `knowledge@1`: other apps and the assistant reach its
pages through `callFormat('knowledge@1', ...)` without knowing the app. The
format maps `title`, `summary`, `body`, `aliases` and `status` of `topics` and
the actions `contribute`, `correct`, `retract` and `search`. Its optional
`kind` and `parent` fields stay in the contract and are not held, since Brain
has no page tree.

Search uses the platform's semantic search on `title`, `summary` and `body`,
which cuts the text into passages itself, so Brain keeps no passages of its
own. It reaches the first 50 KB of a page's text (the body); `within` reads up
to 50 hits and keeps the one page.

## Development

The app lives in its repository in the OpenBase.one workspace (`openbase clone brain`) and goes
live like every builder's app:

```bash
openbase dev        # locally, on preview data
openbase design     # design.json to the platform; it publishes only a confirmed design
openbase deploy     # push, build and checks
openbase test       # tests/ against the preview build
openbase publish    # the next App Store version; it stays official
```

## Parity with the Company Brain in the shell

The old Brain lived in `apps/workspace-portal` and was removed when the assistant switched
over to this app (the old code is the state before that switch). Each feature
below names the old code (`file:function`) and where it lives now. `[x]` is ported, `[ ]` is not (with the reason). Paths
are relative to `apps/workspace-portal/src/` for the old code and to this folder for the new.

### Capture

- [x] Slug of a title — `lib/company-brain/engine.ts:slugifyBrainTitle` → `server/wiki.ts:slugify`
- [x] Alias normalisation — `engine.ts:normalizeAlias` → `server/wiki.ts:normalizeAlias`
- [x] Contribution title fallback — `engine.ts:renderContributionTitle` → `server/wiki.ts:contributionTitle`
- [x] Capture policy (empty, raw connector context, secrets, too short unless an explicit knowledge event) — `engine.ts:evaluateBrainCapture`, `engine.ts:shouldCaptureAssistantMessage` → `server/wiki.ts:evaluateCapture`
- [x] Capture with dedupe — `engine.ts:captureBrainContribution`, `engine.ts:hashContent` → `server/engine.ts:capture`, action `contribute`. Changed: the hash covers source, person and content (the old one tenant-wide per source), because a contribution is only visible to the person who handed it in
- [x] Capture scopes and listening mode — `engine.ts:getBrainScope`, `ensureBrainScope`, `setBrainScopeMode`, `isProjectConversation`, `replayBrainScope`, `api/company-brain/scopes/route.ts` → stay with the assistant (`apps/workspace-portal/src/lib/knowledge/capture.ts`, table `capture_modes`): whether a conversation is listened to is the assistant's decision, it then calls `contribute` as the person
- [x] Manual note — `components/knowledge/knowledge-upload-card.tsx` (summary form) → action `note`, screen Add knowledge

### Ingest

- [x] Worker per contribution — `engine.ts:processBrainContribution`, `lib/jobs/brain-ingest-job.ts` (queue `brain-ingest`) → `server/engine.ts:ingest`, trigger `ingest`
- [x] Candidate pages — `engine.ts:findCandidatePages`, `candidateRowToPage` → `server/engine.ts:candidatePages` (semantic index of `topics` instead of the title embedding, plus the slug hint)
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
- [x] Retrieval embeddings — `engine.ts:refreshTitleEmbedding`, `reembedPageForRetrieval`, `vectorLiteral` → replaced by `search: 'semantic'` on `topics` (the platform index)
- [x] Source document attached to touched pages — attachment insert in `engine.ts:processBrainContribution` → `server/engine.ts:ingest`, collection `sources`. Changed: a failed attachment write fails the ingest instead of being logged
- [x] Consolidation after ingest — `engine.ts:runConsolidationOnPage` (from the worker) → `server/engine.ts:ingest` → `consolidatePage`
- [x] Ingest status: processed, redundant, failed with audit — `engine.ts:processBrainContribution` → `server/engine.ts:ingest` (`audit` on the contribution, validation issues kept in the error)

### Pages, history, corrections

- [x] Page list — `engine.ts:listBrainPages`, `api/wiki/route.ts:GET` → screen Knowledge (`useCollection('topics')` with semantic search)
- [x] Page by slug — `engine.ts:getBrainPageBySlug`, `api/wiki/pages/[slug]/route.ts:GET`, `(work)/wiki/[slug]/page.tsx` → actions `readPage`, `pageView`, screen `/topics/:id`
- [x] Provenance of a page — `engine.ts:getBrainPageProvenance`, `extractContributionIds` → `server/engine.ts:provenanceOf`, `server/wiki.ts:contributionIdsIn`
- [x] Recent updates of the workspace — `engine.ts:listBrainRecentUpdates`, `api/wiki/route.ts:GET` → action `updates`, screen Status (Recent changes)
- [x] Page history and one revision — `engine.ts:listBrainPageRevisions`, `getBrainPageRevision`, `api/wiki/pages/[slug]/history/route.ts`, `history/[rev]/route.ts` → action `pageView` (history), action `revision`, page screen history with view
- [ ] Manual edit — `engine.ts:updateBrainPageContent`, `api/wiki/pages/[slug]/route.ts:PUT` → not in Brain: pages are written by hand in OpenPages
- [x] Retract a contribution — `engine.ts:retractContribution`, `api/company-brain/contributions/[id]/retract/route.ts` → action `retract`, screen Contributions. Changed: only the person who handed it in or an admin may retract (the old route also let members of the conversation)
- [x] Revert to a revision — `engine.ts:revertBrainPageToRevision`, `parseRevertChangeSummary`, `api/wiki/pages/[slug]/revert/route.ts` → action `revertPage`, `server/wiki.ts:revertedTo`
- [x] Updates of a message, contributions or conversation — `engine.ts:listWikiUpdatesForMessage`, `listWikiUpdatesForContributionIds`, `listWikiUpdatesForConversation`, `rowToWikiUpdate`, `api/conversations/[id]/wiki-updates/route.ts` → action `updates`
- [x] Contribution status of a message or ids — `engine.ts:listBrainContributionStatusForMessage`, `listBrainContributionStatusByIds` → action `updates` (`contributions` with status and revisions produced)
- [x] Correction — `engine.ts:proposeBrainCorrection`, `loadPageById`, chat tool `propose_brain_correction` → action `correct`
- [x] Archive — `engine.ts:archiveBrainPage`, `archiveBrainPageBySlug`, `api/wiki/pages/[slug]/route.ts:DELETE` → action `archivePage`
- [x] Regenerate summary — `engine.ts:regenerateBrainPageSummary`, `api/wiki/pages/[slug]/regenerate-summary/route.ts` → action `regenerateSummary`. Changed: the rewrite is a revision, so the previous summary can be restored
- [x] Consolidate — `engine.ts:buildConsolidationPrompts`, `runConsolidationOnPage`, `consolidateBrainPage`, `consolidatePageById`, `api/wiki/pages/[slug]/consolidate/route.ts` → `server/prompts.ts:consolidationPrompts`, `server/engine.ts:consolidatePage`, action `consolidatePage`
- [x] Attachments — `engine.ts:listPageAttachments`, `findPageAttachment`, `api/wiki/pages/[slug]/attachments/[docId]/route.ts` → `server/engine.ts:sourcesOf`, page screen (opens the file in Files)
- [x] Wiki links and backlinks — `engine.ts:parseWikiLinks`, `getPageTitleMap`, `findBacklinks`, `api/wiki/pages/[slug]/backlinks/route.ts`, chat tool `list_wiki_backlinks` → `server/wiki.ts:parseWikiLinks`, collection `links`, `server/engine.ts:backlinks`, `linkedPages`, action `listBacklinks`
- [x] Read a page for the assistant — chat tool `read_wiki_page`, `lib/wiki-engine.ts:readWikiFile` → action `readPage`, `server/engine.ts:pageMarkdown`
- [ ] Table of contents on the page screen — `components/knowledge/knowledge-browser.tsx` (`toc`) — not ported: `RichText` gives headings no anchors to jump to; the page renders all its sections, so nothing on it is out of reach

### Documents and jobs

- [x] Upload and digest — `engine.ts:buildDigestPrompts`, `digestDocumentForWiki`, `api/wiki/upload/route.ts` → `server/prompts.ts:digestPrompts`, `server/engine.ts:digestFile`, action `digest`, screen Add knowledge (the file goes to Files first)
- [x] Contribution list — `api/wiki/contributions/route.ts` → screen Contributions
- [x] Job status and scheduler health — `api/wiki/jobs/route.ts`, `lib/queue.ts:isSchedulerHealthy` → action `jobs`, screen Status (the platform runs triggers; there is no separate scheduler)
- [x] Ingest audit for debugging — `api/wiki/debug/contributions/route.ts` → `audit` on each contribution (admins read every contribution); the Status screen shows why one failed
- [x] Reprocess a failed contribution — re-run by the worker → action `reprocess`
- [x] Raw source ingest and wiki query — `lib/wiki-engine.ts:ingestSource` (already a no-op, nothing to port), `queryWiki`, `listWikiPages` → the assistant's `search_company_knowledge` and `read_workspace_item` over the workspace index, which covers `pages` (`apps/workspace-portal/src/lib/chat/workspace-knowledge.ts`)

### Tests

- [x] Capture and dedupe — `tests/capture.test.ts`
- [x] Ingest create and update with revisions, redundant, aspect demotion, merge, consolidation — `tests/ingest.test.ts`
- [x] Revert, archive, backlinks, read, access — `tests/pages.test.ts`
- [x] One subject, one page: concurrent contributions proposing the same page, title variants — `lib/company-brain/evals/ingest-scenarios.ts`, `__tests__/ingest-scenarios.test.ts` → `tests/scenarios.test.ts`
- [x] knowledge@1 contribute, correct, retract, access — `tests/knowledge-format.test.ts`
- [x] Double submit, personal data, note, summary, jobs, page view, revision, refusals — `tests/actions.test.ts`
- [x] Rules and scenarios — `design.json`; each test that proves a scenario carries its id (`[S1]` …), and every action is called by a test
- [ ] Digest of a file — only the refusal of a file the person cannot read: the local harness has no file text extraction
- [ ] Ingest prompt quality against a real model — not covered: tests script the model's answers, so they check what the app does with an answer, not what the model answers
