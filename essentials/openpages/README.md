# OpenPages

The pages of a workspace, as a tree of pages in spaces: written together in a
block editor, linked with `[[slug]]`, commented on, shared with people, teams
or a link, with every earlier state kept. OpenPages is an official
OpenBase.one app that workspaces install from the App Store. It works on its
own; it does not need Brain.

It was taken from Brain when Brain became the memory of the workspace and its
agents ([docs/brain-openpages-split.md](../../docs/brain-openpages-split.md)).

## Data

| Collection | What it holds | Who sees it |
|---|---|---|
| `pages` | Spaces and pages: title, slug (the topic key, linked as `[[slug]]`), summary, markdown body, other names, active or archived, the page it sits in, who it is shared with | whoever may read the place it sits in, and the people and teams it is shared with |
| `revisions` | The state of a page before each change through the app, with who changed it, why, and the content file it held (append-only) | whoever reads the page |
| `links` | The `[[slug]]` links of active pages, so a page finds who links to it | whoever reads the page |
| `attachments` | Files in Files a page was brought in from | whoever reads the page |
| `assets` | Pictures and files people placed on a page in the editor | whoever reads the page |
| `favorites` | The pages a person keeps at hand, in their order | that person only |
| `visits` | When a person last opened a page, for their recent pages | that person only |

Pages change only through actions; nobody writes records directly. The one
thing a client writes itself is a new file in `pages.content`, which the
platform allows whoever may change the page.

### Content

- `pages.content` is a JSON file: `{ v: 1, blocks, provenance }`. A block is
  `{ id, type, props, content, children }`, the shape of the BlockNote editor;
  `provenance` keeps source markers a block carries.
- `pages.body` is the same text as markdown, for search and the assistant. `shared/blocks/markdown.ts` converts both ways: GFM, a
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
- The top of the page is part of the canvas: the cover, the icon (an emoji
  from a picker in the canvas, or a picture) and the title, edited in place.
  Add icon and Add cover show when the pointer is over the top. A cover or a
  picture icon is uploaded like any picture and kept with `setPageLook`; the
  title goes to `renamePage` when typing pauses or the title is left.
- `/` opens the block menu: BlockNote's blocks (headings, toggle headings,
  lists, to-dos, toggles, quote, divider, table, code with highlighting
  from `@blocknote/code-block`, image, video, audio, file) and three of the
  app's own: callout (an emoji and a highlighted text), table of contents
  (the page's headings as links) and bookmark (a web address as a card).
  The canvas has no network and the platform reaches only approved origins,
  so a bookmark keeps the address and a title people can change; it fetches
  no preview.
- In markdown a callout is a quote starting with its emoji and a bookmark a
  link; video, audio and the table of contents have no markdown form and
  stay where they were when the page changes as text.
- `@` in the text links another page. The History panel lists the versions
  of the content file; restoring one replaces the content for everyone
  editing.
- A locked page opens read only, in the editor too, and the actions refuse
  to change what it says, its title, its look and pictures, or to take it
  back to an earlier version. The lock guards against accidents: whoever may
  change the page unlocks it in the page menu, and a content file saved by
  an editor that was already open when it was locked still goes in. Full
  width and small text are kept with the page for everyone and can be
  switched while it is locked.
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
  (`membersView`, `membersEdit`). The one space marked `defaultSpace` is the
  space of the whole workspace.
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

### Screens

- Opening the app goes to the last page the person opened, or to their
  private space the first time. All pages lists the spaces and pages as a
  tree, with search and the deleted pages.
- The app's navigation holds the page tree (`src/navigation.ts`, nested
  entries of SDK 1.55.0): Favourites, the spaces with their pages, the
  person's private pages, the pages shared with them from places they cannot
  read, and Deleted pages. The + on an entry adds an untitled page inside it.
  Dragging an entry before, after or into another moves it with `movePage`
  (`before` sets the order); on a phone, where there is no dragging, the
  entry's menu has Move to. The menu also keeps it as a favourite, copies it,
  copies its link and deletes it.
- A page has a compact header: Share, Comments, History and Favourite, and a
  menu with full width, small text, lock, new page inside, duplicate, move
  to, copy link, export as Markdown, bring in a file, details and delete.
  Comments, History and Details open as panels beside the page.
- Quick find (Mod+P, and in the command palette) searches titles and what
  pages say, and shows recent pages before anything is typed.

## Actions

Every action is a described contract, so the assistant can do what the screens do.

| Action | Effect | What it does |
|---|---|---|
| `readPage` | read | One page as markdown, with its other names and backlinks, by `page` or `title`; also `kind`, `parent`, the pages above it (`path`, outermost first) and the pages inside it (`children`). |
| `search` | read | Pages by what they say (`query`), best first, at most `limit` (10, up to 20), optionally `within` one page and the pages inside it. Each hit: the page, its title, the passage that matched and the titles of the pages above it. Deleted pages are left out; the pages above a hit are named only as far as the person may read them. |
| `listBacklinks` | read | Active pages linking to a page. |
| `pageView` | read | A page with links, backlinks, attachments and history (the page screen). |
| `revision` | read | One earlier state of a page. |
| `editPage` | write | A person's own text for a page; the previous state stays in the history. |
| `openPage` | write | Gets a page ready for the editor: writes its content from its text when it has none. |
| `attachAsset` | write | Keeps a picture or file placed on a page with that page. |
| `archivePage` | write | Deletes a page with every page inside it. |
| `restorePage` | write | Brings a deleted page back, with the pages deleted with it. |
| `renamePage` | write | Gives a page or space another title; the slug stays. |
| `enter` | write | Makes the person's private space on first use and names the space of the workspace. |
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
| `movePage` | write | Moves a page with everything inside it, at the end or `before` a page there; within the same place it only changes the order. Needs the right to change the page and the new place. |
| `sharePage` | write | Sets the people and teams that may view or edit a page and everything inside it. |
| `revertPage` | write | Restores a page to an earlier revision, as a new revision. |
| `setPageLook` | write | The emoji or picture before the title and the cover, from pictures placed on the page; not while locked. |
| `setPageOptions` | write | Full width, small text and the lock. |
| `duplicatePage` | write | Copies a page right after it under a new title, with its text, its own copies of its pictures and files and its look; `children` also copies the pages inside it in their order. More than 50 pages are refused before anything is made; a copy that fails halfway is deleted again. |
| `favorite` | write | Keeps a page among the person's favourites (`on`) or takes it out; taking out works also for a page they may no longer read. |
| `favorites` | read | The person's favourite pages in their order. |
| `visit` | write | Notes that the person opened a page. |
| `recent` | read | The pages the person opened last, newest first. |

The `pageChanged` and `extract` triggers run as the app.

## Development

The app lives in its repository in the OpenBase.one workspace (`openbase clone openpages`) and goes
live like every builder's app:

```bash
openbase dev        # locally, on preview data
openbase design     # design.json to the platform; it publishes only a confirmed design
openbase deploy     # push, build and checks
openbase test       # tests/ against the preview build
openbase publish    # the next App Store version; it stays official
```
