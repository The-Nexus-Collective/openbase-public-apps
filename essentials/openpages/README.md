# OpenPages

The pages of a workspace, as a tree of pages in spaces: written together in a
block editor, linked with `[[slug]]`, commented on, shared with people, teams
or a link, with every earlier state kept. OpenPages is an official
OpenBase.one app that workspaces install from the App Store. It works on its
own; it does not need Brain. It asks for `knowledge@1`: **Add to Brain** in a
page's menu hands what the page says to the app holding it (Brain), as the
person, private when only its owner reads the page, and answers that no such
app is installed when none is.

It was taken from Brain when Brain became the memory of the workspace and its
agents ([docs/brain-openpages-split.md](../../docs/brain-openpages-split.md)).

## Data

| Collection | What it holds | Who sees it |
|---|---|---|
| `pages` | Spaces and pages: title, slug (the topic key, linked as `[[slug]]`), summary, markdown body, other names, active or archived, the page it sits in, who it is shared with | whoever may read the place it sits in, and the people and teams it is shared with |
| `spaceMembers` | The members of a shared space, each an `owner` or a `member`; they reach the space and everything in it at full access (`rel:spaceMembers.person`) | whoever reads the space; a person joins an open space and leaves on their own, owners and admins add and remove |
| `spaceCards` | The name, icon and description of each open or closed space, and whether anyone may join it, so everyone in the workspace sees spaces they cannot read yet | everyone in the workspace; kept by the app from the space |
| `revisions` | The state of a page before each change through the app, with who changed it, why, and the content file it held (append-only) | whoever reads the page |
| `links` | The `[[slug]]` links of active pages, so a page finds who links to it, and the synced blocks they show (`#<page>:<block>`), so the original knows its copies | whoever reads the page |
| `attachments` | Files in Files a page was brought in from | whoever reads the page |
| `assets` | Pictures and files people placed on a page in the editor | whoever reads the page |
| `favorites` | The pages a person keeps at hand, in their order | that person only |
| `visits` | When a person last opened a page, for their recent pages | that person only |
| `pageViews` | Who opened a page on a day (one record per person and day), for the page's analytics; kept 90 days, not kept while view history is off | that person, and whoever may change the page (`writers:page`); people who may only read the page see none but their own |
| `comments` | Comments on a page or on one of its blocks (`block`, with the words it was about in `quote` and where they start in the block's text in `offset`; words across blocks also name the block they end in, `endBlock`, its words up to the end, `endQuote`, and where the editor placed them, `span`), answers in a thread (`thread`), on a row the property a thread is about (`property`), whether a thread is resolved and by whom; `onWords` marks the place of emoji reactions on words, which is no comment | whoever reads the page; added by whoever may comment on it |
| `reactions` | Emoji people put on a comment, one per person, comment and emoji | whoever reads the page; added by whoever may comment on it |
| `suggestions` | What someone who may comment but not edit suggests for one block of a page: the block's text as it was (`base`) and with the suggestions marked (`content`); one per page, block and person, until an editor takes it in | whoever reads the page; added through `suggestEdits` by whoever may comment on it |
| `follows` | The pages a person follows, and the ones they stopped following (`on: false`), at a notify level: `updates: true` is All updates, the only level told of changes; `comments: replies` tells only replies in threads the person wrote in (Replies and @mentions); otherwise All comments, which also covers follows made before the levels. Comments and the start of someone's suggestions are told at All updates and All comments | that person only |
| `changes` | One per page: who changed it since its followers were last told, when they are told next (`due`) and when they were last told (`toldAt`) | the app only |
| `mentions` | The people a page mentions who were told about it, so each is told once per page | the app only |
| `edits` | Who changed a page within an hour, for the updates of the people following it; kept 90 days | whoever reads the page |
| `cells` | One row of a database: its title, icon, status and position (kept in step with the row page) and its property values in typed slots; a date property that includes the time keeps its times of day in the `time` slot of its date | whoever reads the row, and share-link readers of a shared database (no people) |
| `relationCells` | The relations of one row of a database, kept apart so share links never reach them | whoever reads the row |
| `automations` | What a database does by itself: when (a row added, a property edited, every day or week at a time), the filters a row passes, what it does, whether it is on, its next run and how its last run went | whoever reads the database |
| `cellFiles` | The files of a row's Files & media properties, one record a file, in the order people dragged them into (`position`) | whoever reads the row |
| `verifications` | Who verified a row, when, until when, and whether it ran out; one per row and verification property | whoever reads the row |
| `aiFills` | A fingerprint of what the AI read when it last filled a cell, so it fills again only when that changed | whoever reads the row |
| `views` | A database's views: type, filters and sorts (`query`), grouping, shown properties, column order and widths (`layout`), the date properties of a calendar or timeline (`dateBy`, `endBy`), a gallery's card picture (`coverBy`), what a chart draws (`chart`), sub-grouping (`subGroupBy`, on a board its lanes) display settings (`display`, with the colour rules of the rows, whether the database title and the row icons show, how the view tabs show (`tabs`) and the collapsed board lanes), the order of the views (`position`), how rows open (`openIn`: side peek, center peek or full page), the load limit of a table, list or gallery (`limit`), a line about the view shown under its tabs (`description`), on the views of a linked view block the page and block they belong to (`holder`), and a dashboard's tiles (`tiles`) | whoever reads the database |
| `forms` | The form of a form view: title, description, the questions (properties with their names, types and options as saved, required, a line about each), who may answer (`audience`), whether it takes answers (`open`), its icon, submit button text, text after sending, whether answers are anonymous and what members get on the page their answer made (`look`), and its cover picture (`cover`) | whoever reads the database, and every member while `members` is set |
| `responses` | An answer to a form by someone who may not add rows to its database, until the app has made the row | that person only |
| `rowCopies` | While a database is being duplicated: which row each copied row came from and whether its links to the database's own rows are set; dropped when done | whoever reads the copy |
| `linkShares` | The share links people made (page, link id, end, when it was ended), so admins see every page with an open link | workspace admins; they also note the links they end |
| `viewPrefs` | The filters and sorts a person set on a view for themselves (`query`), until they reset them or save them for everyone | that person only |
| `updates` | Each change of a page for its Updates: what it says (the words added and removed with the text around them, `diff`, as `{+added+}` and `[-removed-]`), its title or icon (`before`, `after`), who made it and the content version it made (`file`) | whoever reads the page |
| `versionNames` | Names people gave versions of a page in its version history (bookmarks) | whoever reads the page |
| `viewerSettings` | A person's own choice not to show editors their view history (`hidden`); their views still count | everyone in the workspace reads it, so analytics leave the person out; only that person writes it |
| `threadStates` | A person's own state of a comment thread: marked unread, replies muted | that person only |
| `commentFiles` | Files attached to comments and replies | whoever reads the page; added by whoever may comment on it |
| `emoji` | The workspace's custom emoji (name, picture, who added it), shown under Custom in the icon picker | everyone in the workspace; added by members unless admins keep it to themselves (`settings.emojiAdminsOnly`) |
| `aiSkills` | A person's saved AI prompts (Notion's Skills): a name and what the model does with a block | that person only |

Pages change only through actions; nobody writes records directly. The one
thing a client writes itself is a new file in `pages.content`, which the
platform allows whoever may change the page.

### Content

- `pages.content` is a JSON file: `{ v: 1, blocks, provenance }`. A block is
  `{ id, type, props, content, children }`, the shape of the BlockNote editor;
  `provenance` keeps source markers a block carries.
- `pages.body` is the same text as markdown, for search and the assistant. `shared/blocks/markdown.ts` converts both ways: GFM, a
  `<details>` toggle, `[[slug|label]]` page mentions, `@[Name](person:<id>)` person mentions, `file:<id>` images and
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
  editor read only. A deleted page, and a page read through a share link
  without the app, show their content file in a read-only editor (the
  canvas `reader`), so equations, columns and embeds look as they do while
  editing. A phone runs the same editor in its canvas, edited together like
  on a computer (ADR 0019). On a touch screen (`(pointer: coarse)`,
  `src/canvas/touch.tsx`) the floating formatting bar gives way to a block
  toolbar above the keyboard: insert (the slash menu), turn into, styles,
  mention, comment, AI, nest, move, a handle to drag the block, undo, redo
  and done. The side menu's handle drags blocks by touch too; text is 17 px
  and every button 44 px high. The page menu on a phone keeps "Edit as
  text", the markdown editor, for where the canvas cannot run.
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
  the web is not shown. A page file or a file of a row may be up to 1 GB
  (`PAGE_FILE_MB`); one placed in the canvas goes through the shell, which
  takes up to 200 MB.
- The top of the page is part of the canvas: the cover, the icon (an emoji
  from a picker in the canvas, or a picture) and the title, edited in place.
  Add icon and Add cover show when the pointer is over the top. A cover or a
  picture icon is uploaded like any picture and kept with `setPageLook`; the
  title goes to `renamePage` when typing pauses or the title is left.
- `/` opens the block menu: BlockNote's blocks (headings 1 to 4, toggle
  headings 1 to 4, lists, to-dos, toggles, quote, divider, table, code with
  highlighting from `@blocknote/code-block`, image, video, audio, file) and
  the app's own: callout (an emoji and a highlighted text), table of contents
  (the page's headings as links), breadcrumb (the pages above as links; no
  markdown form, it stays where it was), bookmark (a web address as a
  card) and cloud file (`cloudFile`: a Google Drive, OneDrive or SharePoint
  file as a live card with its icon, name, storage, owner,
  last change and Open; the canvas asks the page (message `cloudFile`), the
  `remoteFile` action reads it through the person's connected account each
  time the page opens, says when the storage is not connected or the
  account may not see it, and an editor keeps the last answer in the block;
  in Markdown `[name](link "cloud")`). Import offers bringing in a file and a Notion export, as the page
  menu does. The block menu (⋮⋮) starts with Search actions, which opens the
  searchable block actions, and the block's type, and ends with its words and
  characters. Selected text opens Notion's selection menu, a popover in
  rows: turn into; colour, bold, italic, underline and Clear format; link,
  strikethrough, code, inline equation and ⋯ (block actions); Comment and
  Add reaction; then the skills Improve writing, Proofread, Explain and
  Reformat, which run at once, and Edit with AI, which asks what to change.
  Add reaction puts an emoji on the selected words (`reactToWords`): the
  reactions on the same words gather in one `comments` record marked
  `onWords`, kept like comment reactions in `reactions`, highlighted in the
  text and shown beside the block, where pressing one adds or takes off the
  person's own. It is no thread: it takes no replies, tells no follower and
  goes when its last reaction goes.
  The canvas has no network: when an address is put on a page, the canvas
  asks the page (message `preview`), the `previewLink` action loads it with
  `ctx.web.preview`, keeps the icon and picture as page files (`assets`)
  and the canvas writes title, description, site, icon and picture into
  the block once (`site` set means done); a title people changed stays.
  A link mention (`linkMention`, inline: `url`, `label`, `icon`) is filled
  the same way and shows the icon and the title; Markdown writes it as a
  link. The paste menu's Mention inserts it for any site but OpenPages
  itself, and its Bookmark a bookmark with only the address.
- A code block in Mermaid shows its diagram, drawn in the canvas by
  `mermaid` (strict security, no HTML in labels), which loads only when a
  page has one. Code, Preview and Split switch what the block shows, for the
  person looking, not for the page: split while they may write, the diagram
  alone while they read. The block stays an ordinary code block, so older
  editors and the text keep the code as it is.
- Blocks have Notion's own controls. A picture: Alt text (its name), Add
  link (`link`, opened from the picture), Full screen (Space) and the three
  alignments. A code block: Copy, Wrap code (`wrap`) and a caption
  (`caption`). An embed: View original. The original of a synced block shows
  ORIGINAL and how many other pages show it (`pageSide`) with Unsync all
  (`unsyncAll`: each page the person may change gets its own copy with the
  pictures); a copy has Unsync (`unsyncCopy`: the page gets its own copy
  with the pictures). Turn into adds Block equation, Synced block
  (copies it to paste elsewhere), 2 to 5 columns and, for a simple table,
  Database (`tableToDatabase`: the first column titles the rows, the others
  become text properties).
- `/button` places a button block (`actionButton`; older `button` blocks
  keep working): label, emoji, one of ten colours, the blocks under it
  inserted below or above it or at the top or bottom of the page, a page from
  a template, a page or link to open, and the button property's steps
  (add a page to a database, edit pages, the page's icon, notify, mail, a
  confirmation, variables), run by `pressBlockButton` as the person who
  presses. An inline database's block menu has Duplicate (a copy next to it)
  and Turn into simple table (`databaseToTable`, the database goes to the
  trash). Turn into page in… picks where the new page goes and leaves a link.
  The block menu ends with who edited the block last and when, kept with the
  page in its file (`edited`). `/PDF` shows an uploaded PDF in the page
  (pdf.js); a picture can be cropped and given a circle, rounded or square
  shape (saved as a new picture); `/HTML embed` shows HTML and CSS in a frame
  that runs no scripts. A thread in the comments can ask the AI about itself
  and reply with the answer. Cmd+Shift+click picks blocks apart.
- Typing `:` and a name inserts an emoji, `+` a new subpage or a Link to
  page block (`pageLink`: the page's icon and title as they are now), `[[` a
  page mention. The @ menu lists teams as group mentions (`groupMention`,
  not notified: the SDK names teams but not their members). Mentions and
  links show a page's title as it is now. Escape selects the block, the
  arrows and Shift extend it, Backspace deletes it; Shift+click extends it
  too, and dragging with Option copies. Mod+F opens find and replace in the
  page, Mod+D and Mod+R fill down and right in a table, Mod+N (or Mod+Alt+N)
  makes a page beside this one and Mod+Shift+U opens the page above.
- The AI dialog also makes text shorter or longer, simpler or in another
  tone, finds action items, takeaways and themes, makes a table, and tries
  again. Skills in the block menu runs a saved prompt on the block; Edit
  skill keeps them (`aiSkills`, `saveAiSkill`, `deleteAiSkill`).
- In markdown a callout is a quote starting with its emoji and a bookmark a
  link; video, audio and the table of contents have no markdown form and
  stay where they were when the page changes as text.
- Move to (block menu, block actions, `/moveto`) picks a page (search by title, or the tree)
  and moves the block there with the blocks inside it: `moveBlocks` adds
  it at the end of that page, copies its pictures and files and moves the
  comment threads about it, then the editor takes it out of this page for
  everyone editing. Both pages must be ones the person may change. A block
  with a page or a database inside it is moved with the page menu instead.
- `@` in the text links another page, a person or a date. Its New page
  items make a page titled with what was typed and mention it: Add new
  sub-page under this page, Add new page in… in a place picked from the
  tree. People who may share the page also get Invite…, which invites
  addresses to this page at a level (`inviteToPage`, a guest when they are
  not members), mentions them, and sends the message as a comment that
  mentions them; adding them to the workspace as members is left to admins
  in the workspace settings, as the SDK has no member invite.
- A date mention keeps its date, an end date for a range (`end`), whether it
  has a time, and a format (`format`: full, short, month/day/year,
  day/month/year, year/month/day or relative; default otherwise); a timed
  one also 12 or 24 hours (`hours`) and a time zone (`zone`, shown after the
  time; its reminders go off in that zone). Markdown
  writes a range as `@2026-12-24 → 2026-12-27`. Its picker also sets the
  person's reminder (none, on the day at 9:00 or at the time, one, two or
  seven days before) and Clear takes the mention away with it. Typed after
  @, dates are read as Notion reads them, with the words of the person's
  language (`typedDates`): `1/12` in the order the language writes dates,
  `dec 12`, `next friday`, `in 3 days`, `2 weeks ago`, `tomorrow 3pm`, `5pm`.
- The History panel lists the versions
  of the content file; restoring one replaces the content for everyone
  editing.
- Notion's keys work in the editor (`src/canvas/keys.ts`): Mod+Alt+0 to 9
  turn the selected blocks into text, heading 1 to 3, to-do, bulleted,
  numbered, toggle, code or a page; Mod+D duplicates them; Mod+Enter checks
  a to-do or opens and closes a toggle; Mod+Alt+T opens or closes every
  toggle; Mod+Shift+H applies the last text or highlight colour; Mod+Shift+E
  makes the selected text an inline equation; Mod+Shift+M comments; Mod+L
  offers the page's link. Typing `>` and a space makes a toggle, `a.` or
  `i.` a numbered list, and `~words~` strikes the words. The canvas runs in
  its own frame, so the shell's shortcuts never see these keys: Mod+P and
  Mod+K open Quick find from the editor too (Mod+K with words selected
  makes a link), and Mod+Alt+P presents the page (`src/canvas/present.tsx`).
- Present (page menu, Mod+Alt+P) shows the page full screen, read only and
  in larger type, without comment marks or cursors; Esc leaves.
- Mod+/ opens the block actions at the cursor (`src/canvas/actions.tsx`), a
  searchable menu: turn into (a callout among them), colour and background,
  duplicate, copy link to block, comment, AI and delete. The slash menu has
  Duplicate, Delete and Block actions too.
- A pasted web address stays a link and a small menu offers what else it
  may become (`src/canvas/paste-link.tsx`): Dismiss, Mention (a page
  mention when the address is an OpenPages page the person may read, a
  short link with the site's name otherwise), Bookmark, Embed for the
  providers the embed block allows, and Cloud file for a Google Drive,
  OneDrive or SharePoint link. Pasted over selected words in one block
  it links them.
- Copy link to block (block menu, block actions) shows a notice whose Copy
  link button has the shell copy `/pages/<id>/<block>`: the canvas cannot
  know the shell's address, and the shell hands the app no `#` part of an
  address, so the block id is a path segment. Opening that address shows
  the page scrolled to the block, highlighted for two seconds, in the
  editor, for readers and in the reader canvas; it waits for the block to
  appear when the page is still loading or arrives through the room.
- A locked page opens read only, in the editor too, and the actions refuse
  to change what it says, its title, its look and pictures, or to take it
  back to an earlier version. The lock guards against accidents: whoever may
  change the page sees "Locked" in the header and unlocks it there or in the
  page menu, for everyone or only for themselves (Unlock for me, then
  Re-lock): their editor opens for this visit while the page stays locked
  for others and its title, icon and cover stay locked. Pictures and link
  previews placed on the page are kept while it is locked (`attachAsset`,
  `previewLink`), as the text an editor saves is, and a content file saved by
  an editor that was already open when it was locked still goes in. Full
  width and small text are kept with the page for everyone and can be
  switched while it is locked.
- What a content file cannot hold (a table of more than 20,000 rows or 100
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
- Spaces are the top level, like Notion's teamspaces. Admins create them,
  and everyone does once admins allow it (`settings.membersCreateSpaces`);
  whoever creates a space is its owner. Owners and admins rename, share and
  delete a space, give it a type (`spaceType`) and set what everyone may do
  in an open one: nothing, view, comment, edit or full access
  (`membersView`, `membersComment`, `membersContribute`, `membersEdit`). An
  open space is seen and joined by everyone; a closed one is seen by
  everyone through its card and takes members by invitation; a private one
  only its members see. A space without a type is open when everyone may do
  something in it, else private. The one space marked `defaultSpace` is the
  space of the whole workspace and stays open.
- Members of a space (`spaceMembers`) change and share everything in it;
  owners also manage it. A space keeps one owner. A page at the top of a
  space turns into a space of its own (`turnIntoSpace`): the pages inside
  it become the space's pages and everyone who reached it reaches the space.
- Every person has a private space (`privateOf`), made the first time they
  open the app. Admins do not see it in the app.
- A page is shared with people and teams at Notion's four levels: "Full
  access" (`editors`, `editorTeams`: change and share), "Can edit"
  (`contributors`, `contributorTeams`: change, not share), "Can comment"
  (`commenters`, `commenterTeams`) and "Can view" (`viewers`,
  `viewerTeams`). Full access holds on a page when the person is named for
  it there or on a place above, owns the private space, or everyone or the
  admins have it there; only they share the page and manage its share links.
  People who were editors before this level existed keep full access.
- A database has a fifth level, "Can create" (`adders`, `adderTeams`,
  `membersAdd` for everyone; the platform's `access.add`): they open the
  database and its views and add rows, and each row they add names them
  among the people who can edit it (`contributors`). "Rows only for who
  added them" (`ownRows`, the platform's `stopInherit` on `parent.ownRows`)
  shows each row only to the people who may change the database, the person
  who added it and the people named on it; who may only view or create the
  database then sees only those rows.
- A share link has a level: Can view (the default) lets anyone holding it
  read without signing in; Can comment and Can edit are for members of the
  workspace, who sign in and then comment on or edit the page and the pages
  inside it until the link ends.
- A page can be shared by e-mail, as in Notion: someone outside the
  workspace becomes a guest (`ctx.people.inviteGuest`), gets the level
  chosen, and sees only that page and what is inside it, nothing else of
  the workspace. Guests have no private space and invite nobody; only
  people with full access invite, and the workspace may let only admins
  invite guests or turn guests off.
- A shared space can turn off public pages, guests and export
  (`setSpaceRules`). The app keeps those rules on every page in the space
  that has access of its own (`pageChanged`, again only when the rules
  change, `keptRules`; and below a page moved to another space, in steps),
  so they hold for people who reach only that page. With guests off, nobody gives a guest new access;
  pages already shared with guests stay shared, and the space settings list
  them for its owners (`guestShares`).
- A page can stop taking access from its place (`restricted`, the
  platform's `access.stopInherit`), like Notion's "Remove inherited
  access": the share dialog shows what the page takes from its place next
  to its own sharing, and "Remove inherited access" keeps everyone who
  reaches the page now, at their level, as its own access, to take people
  off one by one. The pages inside it follow it and it keeps its own access
  when it moves. "Inherit access again" undoes it. Someone with full access
  sets what everyone in the workspace may do with any page that is not a
  space (`sharePage` `everyone`, Notion's general access); on a page that
  takes access from its place it adds to what the place gives.
  Commenting is a level of the platform (`access.comment`): only people who
  may comment on a page, or change it, add comments to it (`comments` is
  written by `commenters:page`). Sharing only adds access.
- Admins reach every shared space (`adminManaged`).
- A page moves with everything inside it. That needs the right to change the
  page, the place it sits in and the new place, and a page moves into a
  private or partly shared place only from inside it: nothing leaves
  everyone else's reach by a move.
- Deleting a page archives it with every page inside it; each keeps the id of
  the page it left with (`trashRoot`), so restoring that page restores all.
- Work that grows with the number of pages or rows runs in steps, because an
  action may write for about two minutes only: the page itself is archived or
  restored at once, and the pages and rows below it follow in steps of at most
  150 writes or 40 seconds, each started by the `continueWork` timer as the
  person who started it, until none is left. Emptying a deleted property or a
  removed option goes on the same way. While the steps go on, a deleted
  database shows no rows and takes no values, pages below a deleted page stay
  out of the tree (search can still list them until their step comes), values
  of a removed option read as empty, and a deleted property's slot waits until
  it is empty. In test environments (`test-…`) a step writes 12 and an import
  step makes or fills 2 pages, so the tests cross step boundaries with little
  data.
- The access flags are always stored as `true` or `false`, never left empty.

### Databases

A database is a page (`kind: 'database'`) whose rows are pages (`kind:
'row'`) inside it, each with its own content, comments and history. The
design is [ADR 0003](../../docs/adr/0003-openpages-databases.md).

- The database's `schema` (json on its page) lists its properties: id, name,
  type, the slot of `cells` it keeps its values in, options with colours for
  selects, the number format, the database a relation links to.
- `cells` has typed slots: 12 text, 12 number, 8 date (each with an end), 12
  select, 8 multi-select (written `|id|id|`), 10 checkbox, 6 URL, 4 people and
  4 relations (relations in `relationCells`). A property takes the first free slot of its type; a full type
  is refused. Email and phone share the text slots, status the select slots:
  a status is a select whose options each sit in one of three groups,
  `todo`, `progress` and `done` (Notion's To-do, In progress and Complete),
  kept in group order; it starts with one option a group, in the reader's
  language as the client names them. Deleting a property empties its slot in every row before
  another property may take it.
- Property access (Notion's, from the column menu): `setPropertyAccess`
  keeps a policy per slot in the database's `fieldAccess`, a default (as the
  database, can view, no access) and exceptions for people, teams and the
  people a person property names, the highest level winning. Every slot of
  `cells` and `relationCells` is declared `access: { from:
  'database.fieldAccess' }`, so the platform hides the values from everyone
  the policy leaves out on every read and refuses their edits (ADR 0031).
  Only people with full access set it; changing or deleting the property
  needs edit access to it. A conversion carries the policy to the new slot
  before any value moves, and a slot emptied for good drops it. Views
  filter and sort in the query only by properties the reader sees on every
  row, the rest among the rows read; `queryView` returns `propertyAccess`
  and the reader's `myAccess`. Templates and copies leave out what the
  person may not edit, AI filling never reads such properties, and a
  published database shows only properties everyone may read. Files,
  formulas, rollups, unique IDs, buttons and verification have no access of
  their own.
- A view reads only `cells`: the row's title, icon, status and position are
  kept there in step with the row page, so the rows, their values and their
  order come from one query. Filters and sorts run as the platform's `where`
  and `orderBy`; a second filter on one property that cannot join the first
  in one condition, and sorts by select (option order) or checkbox, run in the
  app over the rows read. A filter or sort the query cannot do runs over
  every row of the database, read 500 at a time, up to 20,000 (`truncated`
  past that, `server/row-window.ts`). A view gives 2,000 rows at a time
  from row `from`, with `matching` the rows it keeps and `more` when rows
  follow; the view moves to the next or previous 2,000. A view whose filters
  the platform could not read is refused when saved. Every property filters,
  with Notion's operators: the title, text, URL, email and phone by contains,
  does not contain, is, is not, starts with, ends with, empty and not empty;
  numbers by =, ≠, >, ≥, <, ≤ and empty; a select by is and is not; a status
  also by its group (`group`); multi-selects, people and relations by
  contains, does not contain (`hasNot`) and empty; people also by "@me", the
  reader; dates by is, before, after, on or before, on or after, between
  (`between`, two days) and within a period (`within`: `past:N:day|week|month|year`,
  `next:N:…`, `this:week|month|year`), each day either a date or one of
  `@today`, `@tomorrow`, `@yesterday`, `@weekAgo`, `@weekAhead`, `@monthAgo`
  and `@monthAhead`, worked out from the reader's today (`queryView`'s
  `today`, else its time zone); created and edited times the same way in the
  reader's time zone. Filters by relations, formulas, rollups, those times and
  people, and the negative and word operators run in the app over the rows
  read. A view's filters are all of them (`match: 'and'`, the default) or any
  of them (`or`), with up to five groups (`groups`), each all or any of its
  own filters, as Notion's advanced filter; groups and "any" run in the app.
  A view has up to 30 rules and up to five sorts, applied in order (more than
  two, or one by a select, run in the app). Anyone who may read a database
  changes the filters and sorts of a view for themselves (`setMyView`, kept
  in `viewPrefs` for that person only) until they reset them (`resetMyView`);
  whoever may change the database saves theirs for everyone
  (`saveViewForEveryone`). A filter of their own on a property deleted or
  changed since is left out.
- Rows are duplicated (`duplicateRows`, up to 50) right after themselves
  with the same title, values, relations, files and what the row page says;
  a template row stays a template; "page added" automations run as for a new
  row. Selected rows are edited together (`editRows`: the same values on up
  to 100 rows, every row checked first) or deleted together (`archiveRows`).
- A database is duplicated (`duplicateDatabase`) right after itself: its
  properties (the same ids and slots) and its page always; its views, its
  automations, its rows and its template rows unless asked not to. A
  relation of the database to itself (sub-items, dependencies) links the
  copy to itself, and the copies of rows link the copies of the rows they
  linked; relations to other databases stay. Rows are copied in steps after
  the answer (`continueWork`, with `rowCopies` keeping which row each came
  from until their links are set), so the answer says `copying` while they
  are. Copying sets off no automation.
- A view is duplicated right after itself (`duplicateView`) with everything
  it keeps. A table, list or gallery with a load limit (`limit`: 10, 25, 50
  or 100) gives that many rows, or as many as the reader loaded (`shown`),
  and says how many there are (`total`). Search finds rows by their title,
  unique ID and text, number and option values; with no such property it
  stays the platform's title condition. A board groups by a select, status, checkbox or people property
  (a new board by the first status); moving a card sets that value, and for
  people swaps the person of the column it left for the one it joined.
  Tables, lists, galleries and timelines group the same way (`groupBy`) and
  once more by a second such property (`subGroupBy`); `queryView` returns
  the groups as `sections` with their row ids and counts. A view keeps its
  display settings in `display`: collapsed and hidden groups, hiding empty
  groups, the calculation under each property (counts and percents for all,
  sum, average, median, min, max and range for numbers, earliest, latest and
  date range for dates, checked and unchecked for checkboxes), wrapped cells,
  frozen columns, card size, card preview (cover, page content or none) and
  fit, timeline zoom (hours to year) and table, and calendar weekends and
  week or month. Calculations are worked out by `queryView` over every row
  the view keeps (`server/calculate.ts`), for the whole view and each group.
- Formulas and rollups (`type: 'formula'` and `'rollup'`, at most 20 per
  database) take no slot and are never stored: `queryView`, `row` and the CSV
  export work them out for the rows they read, as the reader. A formula is a
  small language the server parses itself (`server/formula.ts`): numbers,
  text, true and false, dates; `+ - * / %`, comparisons, `and`, `or`, `not`;
  `if`, `ifs`, `concat`, `length`, `substring`, `toNumber`, `lower`, `upper`, `contains`, `round`, `floor`,
  `ceil`, `abs`, `min`, `max`, `now`, `today`, `dateAdd`, `dateBetween`,
  `format`, `empty`, and `prop("Name")`. As in Notion's Formulas 2.0 it has
  lists (`[1, 2]`; a multi-select reads as the list of its labels, a person
  property as the list of names, a relation as the list of its pages, whose
  properties other than formulas and rollups `current.prop("Name")` reads;
  a list counts as its length where a number is needed) with `at`,
  `first`, `last`, `slice`, `concat`, `sort`, `reverse`, `join`, `unique`,
  `includes`, `flat`, `sum` and `map`, `filter`, `find`, `findIndex`, `some`,
  `every` over `current` and `index`; `let` and `lets` (at most 10 names);
  any function written after a dot (`prop("Tags").includes("Ops")`);
  `style` and `unstyle`, which check their styles and keep the text (the
  table draws text plainly); and patterns in `test`, `match`, `replace`,
  `replaceAll` (`$1`–`$9`, `$&`) with `split` on plain text. Patterns run on
  the app's own matcher (`server/formula-regex.ts`), which never backtracks:
  at most 200 characters, 9 groups, repeats of at most 100, no lookaround or
  back references, and at most 400,000 matcher steps a call. A list has at
  most 500 items. It has at most 1,000 characters, 400
  parts and 30 levels, takes at most 5,000 steps a cell (text counts a step
  per 64 characters it compares or makes), and makes text of at most 2,000
  characters; numbers and dates out of range, and dates not written
  `YYYY-MM-DD` or as a full time with `Z` or an offset, are mistakes. It is checked when saved (names
  that exist, no loop through other formulas); renaming a property rewrites
  `prop("…")` in every formula. A mistake when it is worked out shows as
  `{ error, code, params }` in that cell only. Every mistake has a code
  (`server/formula-error.ts`) that the screens show in the person's language
  (`formulaErrors` in `shared/formula-words.ts`); a refused save carries it as
  an issue `formula:[code, params]`, and `error` and the message stay English.
- A rollup names a relation of the database, a property of the linked
  database (or its title) and a calculation: count, count values, count
  unique, count empty, count not empty, percent empty, percent not empty,
  sum, average, median, min, max, range (numbers), earliest, latest, date
  range in days (dates), checked, unchecked, percent checked, percent
  unchecked (checkboxes), the first ten values or the first ten unique
  values. Percents are numbers from 0 to 100, shown with a percent sign. It reads the linked rows as the reader, active ones only, at most
  2,000 a view; a row linking past those shows an error, never a smaller
  number; over a database the reader may not read it shows an error and no
  value. Template rows never count. "Title" is not a property name. Filters and sorts by formulas and rollups run in the app over the
  rows read, so they see at most a view's 2,000 rows. Published tables leave
  formulas and rollups out, as they could repeat a hidden column or another
  database.
- A property changes type (`changeProperty` `type`) among text, number,
  date, select, multi, checkbox, url, email, phone and status. Text, Email and Phone
  keep their slot and values at once. Any other change takes a free slot of
  the new kind (`schema.converting`), writes every row's value converted
  into it (`server/convert.ts`: through text, select and multi keep option
  ids, a select becoming a status puts every option in To-do, text makes
  options, what does not fit is left out), in steps with
  `continueWork` for a large database, then switches the property to the new
  slot and clears the old one. Edits to the property are refused until then.
  People and relations do not change type.
- Email and Phone (`email`, `phone`) are kept in the text slots, checked
  when written (an address with a domain; digits with spaces, `+`, `()`, `-`,
  `.` or `/`) and filtered like text. A Notion column of addresses comes in
  as Email.
- Created time, Created by, Last edited time and Last edited by (`created`,
  `createdBy`, `edited`, `editedBy`) fill themselves in from the row's own
  record: when its cells were made, by whom, the last change to its cells or
  links, and who made the last change to a value, the title or the icon
  (`cells.editedBy`, the maker until someone changes it; changes by an app or
  a customer token leave it). They count
  towards the 20 worked-out properties, cannot be written, and published
  tables leave them out.
- Files & media (`files`, at most 10 a database) take no slot: each file is
  a `cellFiles` record (row, property, file), at most 10 a cell, uploaded for
  `cellFiles.file` and kept with `attachCellFile`, taken off with
  `removeCellFile`. A link to a file in Google Drive, OneDrive or
  SharePoint is kept the same way without bytes
  (`attachCellLink`, `cellFiles.link`: address, storage, name, kind), its
  name read through the person's connected account when it may see the file
  (`ctx.remoteFiles`, ADR 0035). Whoever reads the row opens them. The row's panel shows
  pictures as thumbnails with open, download and remove; a table shows
  thumbnails of pictures and links to other files in the cell, a board the
  number of files, a gallery and a list the first
  picture when the row has no cover. They filter by being empty or not (in
  the app), do not sort or change type, count as their number in formulas,
  are left out of published tables, and deleting the property deletes their
  records in steps. Template rows do not pass their files on.
- Unique ID (`uniqueId`, one a database) shows `cells.seq`, a platform
  sequence per database: every row gets the next number when its cells are
  made, also when rows are made at the same time, and a number is never
  given twice, not even after a row is deleted. Rows made before the
  sequence existed have none. An optional `prefix` (up to 10 letters and
  digits, changeable) shows it as `TASK-12`. It cannot be written or change
  type; it filters and sorts as a number in the platform (the number is kept
  padded to nine digits), and the search of a view finds a row by `12`,
  `TASK12` or `TASK-12` as well as by its title. Boards, lists, calendars and
  timelines show it before the title.
- A button (`button`, at most 10 a database) keeps what it does in the
  schema (`button`), as Notion's button actions: values to set on the row
  it is pressed on (as in `setCells`; `@me` sets a people property to
  whoever presses it, `@today` a date to their day), then up to ten steps
  in order (`steps`), then an automation of the database to run on the row
  (`automation`, one whose trigger is "button is pressed"), then a web
  address or a page to open. A step adds a page to a database with values
  ("Add page to"), edits the pages of a database that a filter keeps, at
  most 100 ("Edit pages in"), changes the icon of the row ("Edit page
  icon"), or notifies chosen people and the people of a people property
  ("Send notification to", `ctx.notify`). Step values are written as an
  automation's (set, clear, today, the person). `confirm` is a message the
  person confirms before anything runs; `pressButton` refuses without
  `confirmed`. `variables` (up to ten) are asked when pressed or taken from
  today, the person, the row's title or one of its properties, and written
  `{{name}}` in titles, text values and messages. Every value and step is
  checked when the button is saved, and adding or editing rows of another
  database needs the right to change it. `pressButton` runs everything as
  the person: values only on a row they may change, pages of "Edit pages
  in" they may not change are left out, the icon only on a row they may
  change. `press` names a press so a retry notifies once. A webhook or a
  Slack message goes through the automation a button runs. "Send mail to"
  (`mail`) sends to typed addresses and the address in an email property of
  the row, with a subject and a message that take the variables, from the
  presser's own mailbox through `ctx.mail` (ADR 0036): OpenPages sends and
  never reads mail. `mailed` counts the addresses; `mailFailed` says why it
  did not go out (mail off, no mailbox, the daily limit per address). The
  row panel shows
  buttons as buttons (a web address opens in a new tab); a table shows them
  as buttons in their cells, and tables, boards, galleries and lists offer
  them in the row's menu. A button with a confirmation or asked variables
  opens a dialog first. Buttons hold no value,
  do not filter or sort, and are left out of published tables.
- A property is duplicated (`duplicateProperty`, the column menu's
  Duplicate property) right after itself as "Name (1)": its type, options,
  format, relation, formula, rollup, button and AI setting, and its value in
  every row, copied by slot (in steps with `continueWork` for a large
  database, `copying` in the answer). Unique ID, verification and Files &
  media are not duplicated.
- Verification (`verification`, one a database) is Notion's wiki
  verification: `verifyRow` marks the row verified by the person, until a
  time within 400 days or with no end; `unverifyRow` takes it back. Each
  is a `verifications` record (row, property, by, at, until, expired). A
  timer (`expireVerification`, as the app) sets `expired` when the time
  comes and tells the person who verified; reading also treats a passed
  time as expired. Only someone who may change the row verifies it. The
  row panel shows the state, who and when, and a menu of 1 week, 30 days,
  90 days, a year or no end; a table shows the state, a board and a list a
  check mark. It filters by verified, expired or not verified (in the app),
  does not sort, reads as true or empty in formulas, and deleting the
  property deletes its records.
- AI autofill (Notion's AI properties): a text, select or multi-select
  property can carry `ai` { instruction, auto } in the schema. The model
  (`AI_MODEL`) reads the row's title, its other stored properties (people
  by name; not relations, files, worked-out or other AI-filled ones) and
  the text of its page, follows the instruction and answers a
  value; a select or multi-select takes only its existing options. It stays
  a normal property: people may change the value, and it filters, sorts and
  converts as before (a conversion to another type ends the AI filling).
  `fillWithAi` fills one cell, or up to 10 empty cells at a time ("Fill
  empty cells now" in the column menu; ✨ in the row's menu and panel), as
  the person and only when they may change the database. With `auto`, a
  change by a person to the row (`cellsAdded`, `cellsChanged`,
  `pageChanged`) sets the `aiFill` timer a minute and a half later; it runs
  as the app and fills the cell again only when what the model reads
  changed (`aiFills` keeps a fingerprint per cell), so a value someone
  corrected stays and the app's own writes never set it off again. Every
  model request counts towards the hourly limit of the person who asked or
  changed the row (`aiCalls`, 30 an hour, shared with writing with AI), and
  the platform's AI budget of the app applies.
- Properties change with a version check on the database page, so two at once
  never take the same slot. Deleting a property takes it out of the schema
  first and marks its slot as clearing; the slot is emptied in every row
  before another property may take it, also when the first try stopped
  halfway.
- Whoever may change the database changes its properties and views and adds
  rows; whoever may change a row sets its values. A locked database takes no
  such changes. Values and views change only through actions. A relation
  always names the database whose rows it links.
- Rows stay in their database and hold no pages: they are not moved out,
  pages are not moved or created in a database or a row. A page copied with
  the pages inside it copies the databases inside too, as `duplicateDatabase`
  does. Deleting or restoring a database takes its
  rows along in batches. Rows are not listed in the sidebar; the database is,
  and opens to its views.
- Share links of a page reach the databases inside it: their active rows,
  without the people properties, the relations (`relationCells`) or the
  views, whose filters may name people. A link reader's page lists the rows in
  their order.
- After writing values, the schema is read again: a value whose property was
  deleted meanwhile, or whose slot is being emptied, is taken out again.
  Emptying a slot runs in bounded batches and carries on with the next
  property of that type added; until then that slot stays taken.
- A calendar places rows by a date property (`dateBy`, the first date
  property unless set); a timeline also ends them by a second date property
  (`endBy`) or by the end of the date range, never by the property it starts
  by. A view keeps only the date properties its type uses; when its start
  property is deleted it takes another date property. Moving an entry or a
  bar sets the row's dates in one `setCells`, keeping how many days it spans
  and each property's own range; days are taken in the person's time zone.
- A gallery shows the cover of each row page on its card (`coverBy: 'page'`)
  to people who may read the row. Linked rows are named by their titles only
  to people who may read them; `queryView` returns those titles (`linked`)
  and the gallery covers (`covers`).
- A chart view (`chart`) draws the rows its filters keep as a vertical or
  horizontal bar, line or donut chart, grouped by a select, status,
  multi-select (a row counts under each option), people, created or edited by,
  checkbox, text, email, phone, URL or date property (dates and created and
  edited times by day, week from Monday, month or year, in the reader's time
  zone; the steps between are filled), counting rows or taking the sum,
  average, minimum or maximum of a number, formula or rollup. Groups keep the
  property's order (options, dates, alphabet; rows with no value last) or sort
  by value; options keep their colours; empty groups can be hidden, at most
  200 show. `queryView` works the groups out on the server (`chart`). The
  chart is drawn in the canvas as SVG (`src/canvas/chart.tsx`): the SDK's
  `Chart` has no horizontal bars, donut or data labels and is not drawn on the
  phone, the canvas is. Legend and data labels switch per view. A number
  chart (`kind: 'number'`) is one figure of every row the view keeps (the
  count, or the sum, average, minimum or maximum of a number), drawn as a
  `Stat`.
- A chart stacks its bars by a second property (`stackBy`; a line per value
  on a line chart, none on a donut, at most 12 values), takes a palette
  (`palette`: automatic option colours, colourful or one colour) and shades
  by value (`byValue`). Copy, PNG and SVG show on the chart on hover: the
  canvas copies a PNG itself and hands PNG or SVG bytes to the page, which
  saves them into Drive (`saveFileDialog`).
- A dashboard view (`dashboard`) keeps up to 12 tiles in `views.tiles`
  (`setDashboard`), each a chart or number of the rows another view of the
  database keeps (not a form or another dashboard), or of a view of another
  database the person may read (`database` on the tile; the tile editor
  offers the views of the database's data sources), with its own chart, a
  width of 1 to 4 columns and a height of 1 to 4 rows. `queryView` answers
  each tile's groups (`tiles`, with `database` and `properties` for a tile
  of another database); the dashboard's own filters filter every tile, on
  another database through the property of the same name and type, options
  matched by label, a filter on a property it lacks left out. A new dashboard starts with a number and a chart of the first view.
  The grid is one canvas (`src/canvas/dashboard.tsx`): a tile is resized by
  dragging its corner and moved by dragging its title onto another.
- A feed view (`feed`) shows rows as cards one under another: who made the
  row and when, its title, up to three of its shown properties and the start
  of what its page says (about 600 characters, cut at a paragraph);
  `queryView` returns that for the first `posts` rows (30, up to 300), and
  Show more asks for 30 more.
- A form view (`form`) comes with a `forms` record asking for the title.
  Whoever may change the database picks the questions (title, text, number,
  date, select, multi-select, status, checkbox, URL, email, phone; not people
  or relations), marks them required, describes them, and sets who may answer:
  people who may read the database, every member, or anyone with the link
  (`/f/<form id>`, public actions `form` and `submitForm`, as visitors read
  published pages). An answer is checked against the questions and becomes a
  row. Someone who may add rows makes it as themselves; a member who may not
  leaves a `responses` record that a timer of the `automationDue` trigger turns into the
  row as the app, with the member as Last edited by (Created by is the app),
  and deletes; an answer that no longer fits the database is dropped then.
  Visitors' rows are made by the app at once. People reading the database
  without changing it see the form to fill in; the questions read live names
  and options when the person may read the database, else as saved.
- A form that asks an email question may send each answer a copy
  (`look.copy`). Once the row is made, a timer of `automationDue` mails it
  as the app, so always from the shared mailbox an admin added OpenPages
  to, to the address of the first email question, in the language of the
  person answering (theirs as a member, the browser's as a visitor).
  The mail service lets one address get 25 copies a day; later answers are
  kept without one. Turning copies on sets a timer that checks a shared
  mailbox may send; with mail off or none, the app turns copies off and
  keeps why in `look.copyIssue`, which the form editor shows.
- An inline database is a `database` block in a page naming a database
  inside that page. `/Database – inline` makes the database and the block.
  On the web the block is the live database, as on its own page: the canvas
  reserves the block's place (`placeView`, ADR 0023) and the page draws
  `InlineDatabase` there, with the views as tabs, filters, sorts, new rows,
  cell editing, opening rows and "Open as full page". Someone who may not
  change the database gets it read-only, as on its page. Under the live
  view, and where no views are drawn (printing, the phone app), the block
  keeps the first rows from `databasePreviews` (the databases the page names
  and its newest twenty, only what the reader may read) with Open. If making
  the database fails, the block offers to try again. In markdown it is
  `[Title](/pages/<id> "database")`.
- A linked view (`linkedView` block, "/Linked view of data source") shows a
  database from anywhere the reader may read, picked by its title, through
  the same live view. Its views are its own: `views` records with `holder`
  `<page>:<block>`, left out of the database's own tabs, its copies and what
  is published; the first is made when the block is linked. Views of a
  database follow its rights, so someone who may only read the database
  sees its own views there, with their own filters. In markdown it is
  `[Title](/pages/<id> "linked")`; `databasePreviews` includes the databases
  linked that way.
- Conditional colour (Views menu): a view keeps up to ten rules
  (`display.colors`), each a filter as the view's own and a colour of the
  option palette; `queryView` returns the colour of each row it reads
  (`colors`), the first rule that matches. Every layout draws it in the
  rule's colour: tables (`rowTints`), lists, boards and galleries as a soft
  background, calendars and timelines as the entry's colour (`tint`).
- "Show vertical lines" in a table's view options draws lines between the
  columns (`display.verticalLines`).
- View options also show or hide the database title above an inline or
  linked view (`display.showTitle`) and the row icons (`display.showIcons`).
  "Copy link to view" in the Views menu copies `/pages/<database>/<view>`,
  which opens the database on that view.
- Customize page layout (the database's More menu, `setPageLayout`) is kept
  in the database's schema (`pageLayout`) and shared by every row: up to four
  properties at the top of a row's page, the rest in a Properties panel that
  may start closed, hidden properties left out, and empty ones set apart
  behind "N empty properties" when chosen. Named property sections
  (`sections`) sit under the Properties panel, properties added to the
  details panel (`details`) show in the row's Details panel, and a tabbed
  structure (`structure`, `tabs`) shows a Page tab and one tab per chosen
  relation property with its linked rows. A property sits in one place;
  layouts saved before these keys read as before.
- A template row's menu entry "Add shortcut to sidebar" keeps it among the
  person's favourites; the sidebar shows it as "New <title>", which makes a
  row from the template (`/new-row/<database>/<template>/<n>`).
- Sub-items and dependencies (the database's More menu, as in Notion) are
  relations of the database to itself, kept in `schema.subItems` and
  `schema.dependencies` with whether they are on. Turned on the first time,
  each makes its relation ("Parent item", "Blocked by", in the reader's
  language as the client names them); turned off, the relation and its values
  stay, and turned on again it takes the same relation back. Deleting the
  relation turns the feature off. While on, a parent takes one row, and
  neither relation may name the row itself or go round in a circle (checked
  over the rows the person may read, at most 500). The other direction
  (Sub-items, Blocking) is the rows naming a row, listed by `row` and shown
  beside the row's properties.
- Sub-items show nested in tables and lists (`display: 'nested'`) or each on
  its own (`flat`). Filters, search and sorts keep the rows they keep, in
  their order among their siblings; a sub-item whose parent the view leaves
  out stands at the top. A parent opens and closes its sub-items, and "Add
  sub-item" in a row's menu adds a row under it. Boards, galleries, calendars
  and timelines show every row on its own.
- A timeline draws dependencies as arrows from the end of the blocking bar to
  the start of the blocked one, and dragging the dot after a bar onto another
  row makes that row blocked by it. With "Shift the rows it blocks if dates
  overlap" (`shift: 'overlap'`, the default) moving a bar (`setCells` with
  `view`) moves each blocked row that now starts on or before its end to the
  day after, keeping its length, and so on down the chain, at most 100 rows;
  rows the person may not change, or that are locked, stay. "Do not shift"
  (`none`) leaves them. Changing dates elsewhere shifts nothing.
- "Shift and keep the time between items" (`keep`) moves every row a moved
  bar blocks by as many days as it moved, earlier or later, down the chain.
  "Avoid weekends" (`weekends`) moves a shifted start or end that lands on a
  Saturday or Sunday on to the next weekday in the direction of the shift.
- A view includes parents only, parents and sub-items, or sub-items only
  (`display.subItemFilter`): rows without a parent, every row, or rows with
  one, after the filters.
- Several data sources: a database lists other databases as its sources
  (`schema.sources`, up to five; `addDataSource` with an existing database the
  person may read, or a new one made beside it; `removeDataSource` leaves the
  database). The database page shows the views of its sources as tabs named
  after them (`dataSources`), and a source's tab shows that database. A
  view can show the rows of every source together (View options → Show rows
  of every data source, `display.mixed`): each source's rows come with their
  values put under this database's property of the same name and type
  (options by label, relations only to the same database), and the view's
  filters and sorts run over all of them. Rows of another source carry
  `source` and are changed on their own page.
- Page access rules (`setRowAccess`, `schema.rowAccess`, up to three): the
  people in a person or Created by property get view, comment, edit or full
  access to the row's page, written into its sharing fields, also when they
  may not open the database. The `cells` triggers follow every row as its
  people change; `pages.ruleGrants` keeps whom a rule added, so only they are
  taken off again.
- A feed card shows the latest three comments on its row and takes a comment
  (`addComment`).
- A relation cell of a table edits in place, picking from the first 50 rows
  of the linked database and the rows it links; Edit formula and Edit rollup
  in the column menu change a formula or rollup (`changeProperty`).
- Relation settings: Limit to one page (`limitOne`) and up to five
  properties of the linked database shown with each linked page on a row's
  page (`shows`, read through `relationChoices` with `properties`). Show on
  (`setTwoWay`) adds a relation on the linked database that lists the rows
  linking to each of its rows; both properties name each other (`pair`) and
  every write from either side (`setCell`, `setCells`, `addRow` and what
  calls them) adds or takes away the row on the other side. A write that
  would change a linked row the person may not change (no edit access,
  locked, the property read only for them) is refused as a whole; turning
  it on fills in the rows linked before through `continueWork`, skipping
  such rows. Off keeps both properties and their values. Not on sub-items
  or dependencies, which show both ways already. A URL
  property with Show full URL (`fullUrl`) wraps in the table.
- People and relation properties change type into text, number, date,
  select and the other plain types, from the names or titles they hold; not
  while they hold sub-items, dependencies or page access rules.
- A row's page has Edit properties: drag the properties into the order every
  page of the database shows them in (`moveProperty`), rename, duplicate and
  delete them. Files on a row's page are dragged into order
  (`moveCellFile`) and pictures open full screen.
- A gallery or board card can show the first picture of a chosen Files &
  media property (`display.cardFiles`).
- Forms have an icon, a cover, the text of the submit button and of the
  screen after sending; anonymous answers go through the app, which makes
  the row with no person on it; Access to the page an answer makes (view or
  edit) adds a member who may not add rows to that row and tells them.
- Buttons take formula variables (`{ kind: 'formula', formula }`), step
  values written as formulas of the pressed row, and @ mentions in a notify
  message, which notify the people mentioned.

### Automations

As Notion's database automations, kept to the rows of OpenPages databases.
OpenPages is no workflow tool: the only calls outside are the webhooks and
Slack notifications people set up, to origins a workspace admin allowed
(ADR 0032), and mail through the workspace's own mail service (ADR 0036).

- **Automations** in a database's toolbar lists its automations with on/off,
  edit, delete, when each last ran and, when it failed, why. Whoever may
  change the database makes and changes them (`saveAutomation`,
  `setAutomation`, `deleteAutomation`); whoever reads it reads them
  (`automations`). A database has at most 20.
- When: a row is added (`addRow`); a property is edited, any or one, and
  optionally only when it becomes a value (`setCell`, `setCells`, which a
  board, calendar or timeline move uses); every day, or every week on a day,
  at a time in the time zone of the person who saved it. Title edits,
  imports, type changes and template rows set nothing off.
- Only rows that pass filters of the same model a view takes.
- Up to four more triggers (`also`, only page added and property edited)
  combine as any of them or all of them (`match`); all of them means in the
  same change.
- A `variables` step names formulas of the page that set it off; later values
  take a `formula` (the page's properties and the variables) or `copy` a
  property of the page, converted to the property they set (options by
  label), and titles and messages fill in `{{name}}` of a variable or
  property. A locked database runs no row or timed automation.
- Does, in order: edit the row (set a value, clear it, set a date to today
  or people to the person who set it off), add a row to a database the
  person may change, notify people chosen and the people of a people
  property (`ctx.notify`, only those who may read the row are told), edit
  the rows linked through a relation, send a webhook, send a Slack
  notification, send mail (`mail`: typed addresses and the address in an
  email property of the row, a subject and a message, sent through
  `ctx.mail` from the mailbox of the person who set it off, or for a daily
  or weekly one from a shared mailbox an admin added OpenPages to; a failed
  send shows why and is not tried again).
- A webhook (`webhook`, an https address) posts `{ delivery, automation,
  database, rows: [{ id, title, properties: { name: value } }], sentAt }`
  with `x-openpages-delivery` and `x-openpages-signature: t=<unix>,v1=<hex
  HMAC-SHA256 of "<t>.<body>">`, keyed with the automation's `secret`
  (made with its first webhook, shown only to people who may change the
  database). A Slack notification (`slack`) posts `{ text }` with the
  automation's name, the database, the message and up to 10 row titles to
  a Slack incoming-webhook address (`https://hooks.slack.com/services/…`).
  Saving asks for the address's origin through `ctx.http.origins.request`
  with one purpose for both, and `automations` answers each origin's
  approval; until an admin approved it the run fails and says so.
  Addresses come back as their origin and `/…`; sending that back keeps the
  stored one. Timeouts, `rate_limited`, 408, 429 and 5xx are tried again by
  a timer of the `automationDue` trigger after one and ten minutes, three tries in all,
  as the app, with the row as it is then; other answers are not. A failed
  delivery does not stop the steps after it; the run shows why.
- "When a button is pressed" (`pressed`) runs only when a button property
  that names the automation (`button.automation`, an automation of the same
  database with this trigger) is pressed on a row: `pressButton` sets the
  `automate` timer for that row, which runs it as the person, after the
  values the button sets.
- A row change sets the `automate` timer with the properties whose values
  changed, keyed by the row's versions, so a retried action runs nothing
  twice; it runs as the person who made the change, with what they may
  change: an action they may not do fails the run and the automation shows
  why. A change an automation makes sets off others, never one already in
  the chain and at most three deep; the platform's trigger depth does not
  count timers, so this guard is the app's own.
- One at a time runs as the app (`automationDue`, a timer per automation set
  for its next time, moved on before each run, so a slot runs once). It edits
  the rows its filters keep (at most 100), adds rows only to its own
  database, notifies the people chosen once and the people of a property
  per row, sets nothing else off and takes no person; with filters and no
  row passing them it does nothing.

### On the web, AI and the phone

- `publishPage` puts a page, and with `children` the pages inside it (at
  most 50, no rows), on the web at `/p/<slug>` of the app's public address.
- The published site (`site`, one record visitors read, admins change
  under Pages on the web): a workspace domain such as `www.example.com`
  (`setSiteDomain` mounts OpenPages at `/` and returns the TXT and CNAME
  records to set at the DNS provider. OpenBase checks them automatically.
  `checkSiteDomain` runs an immediate check and mounts older domains if
  needed. Only verified live domains serve `/p/<slug>`), a home page the domain's `/`
  redirects to (a page on the web, only on that domain, so the app's own
  address keeps its home), and a banner of up to 200 characters with an
  optional https link above every published page, for visitors and in the
  page search engines read. A site icon (`setSiteIcon`, a PNG, ICO, GIF,
  JPEG or WebP picture up to 1 MB held in `site.icon`) goes into the head of
  every published page as `<link rel="icon">`; the public page keeps that
  head, so browsers show it in the tab. Visitors search the site from every
  published page (`searchSite`, a public action): every word must match the
  title or text of a page search engines may find (`listed`); pages that are
  on the web only by their address are never found.
  Only someone who may change the page publishes, and only admins once an
  admin turned off "Members may publish pages to the web" (`settings`,
  `setPublishSettings`); while it is off, only admins make share links and
  open forms to anyone with the link too. Turning it off ends every share
  link a member made, also on pages the admin may not change: it reads all
  links of the app (`ctx.links.list({ all: true })`) and ends them as admin. `indexed` lets search engines find it; a page they
  may not find gets an address with a random part nobody can guess.
- What visitors read is a `published` record per page: title, icon and a
  Markdown text written from the page without mentions of people, comments,
  HTML comments, page files, links to pages that are not published or the
  ids of pages, keeping only copies of the pictures the page shows (at most
  20, 10 MB each, png, jpeg, gif or webp), uploaded into `published` and held
  by its text, so exactly its readers open them; `publications.pictures`
  keeps which picture each copy came from, so a copy is made once. Only
  pictures the text shows count, not those in HTML comments or code; the
  page for search engines draws only the copies `published.copies` lists,
  and pictures written in a database's cells stay text. Of a
  database only the properties its first view shows,
  without people and relations, cut to fit. Visitors list only pages search
  engines may find (`listed`) and open others by their exact address
  through `publishedPage`; members read every page on the web, the same as
  visitors. Which page each one came from, who published it and how the
  pages above it were shared then sit in `publications`, which only the
  publisher, readers of the page and admins read.
- The published text keeps columns as `::::columns` / `:::column` directives
  (written from the page's content, since the page's stored text lists
  column blocks in order), equations as `$$…$$` and `$…$`, and an embed as a
  link titled `embed` to its provider's embed address. The shell's
  `RichText` draws them as the editor does, for visitors, members and on the
  phone, and frames only the origins in `canvas.frames`; the page for search
  engines writes columns side by side and equations as MathML.
- Publishing writes new pages off the web first and puts them on only once
  every text is written, the published page itself last; a failure puts
  back what was on the web. Right after, a timer running as the app keeps
  where each page sits and how it and every page above it are shared
  (`sealPublished`), including pages the publisher cannot read.
- `pageChanged` keeps the text current; a published database is written
  again a minute after its rows or views change (`republish`). Moving a published
  page, changing who may read it or a page above it, or deleting it takes it
  and the pages published inside it off the web and tells who published it;
  a page that cannot be written again goes off the web the same way.
- Whoever may change the page, who published it and workspace admins take
  it off the web (`unpublishPage`): every page published with it goes off at
  once, and a timer running as the app deletes them (`dropPublished`). Pages
  left on the web lose their links to pages taken off; admins see every page on the web at
  `/published`.
- A page made in a page published with the pages inside it
  (`publications.inside`), or moved into one from outside it, goes on the
  web with the pages inside it as the app (`pageCreated`, and the
  `extendPublished` timer `movePage` sets), once its title is not the
  default one: an untitled page waits in `webHolds` until it is named. The
  pages it brings are counted first; when they would take the published
  pages past 50, none go and whoever added them is told. Pages added at the
  same time are held apart by the version of the first publication, whose
  `size` keeps the count. Whoever made or moved the page in is its
  publisher and may take it, and the pages inside it, off alone; they and
  the publisher of the page above are told. The sidebar, the move dialog
  and the new page dialogs say so first (`tree` lists those places as
  `web`). A page the guard took off the web, because it moved or its
  sharing changed, is marked `taken` in `webHolds` and stays off, also when
  it moves back, until someone publishes it again. While publishing is off
  for members, nothing goes on the web that way. Only the new publications
  are sealed, so a pending or failed guard is never covered by a new
  baseline; `pageChanged` writes nothing again while its guard fails, and
  fails itself so it runs again.
- `writeWithAi` continues, summarizes, improves, proofreads, explains,
  reformats, changes as an instruction says, translates or answers a
  question about a page with a model (`ai` service), from the page the
  person may read and the text they selected, at most 30 times an hour per
  person (`aiCalls`). It returns the text and
  changes nothing; the editor's ✨ button and the `/AI` slash command open a
  dialog, and the answer goes below the block, or in place of the selected
  words, only when the person accepts it. In place takes the exact range
  selected in one block; when the words there changed meanwhile, or the
  range holds a mention or another inline part, the answer goes below and
  the person is told. A locked page, or one the person may no longer
  change, takes nothing.
- On the phone a page is edited as Markdown in a rich text field: headings,
  lists, numbered lists, to-dos and mentions picked from the list;
  `editPage` keeps the blocks Markdown cannot say where they were. A page
  too long to keep as text is read-only there. Rows are edited in their properties.

### Templates, synced blocks, buttons

- Any page can be marked a template (`setTemplate`, page menu "Use as
  template"). "New page from template" in the page menu, the slash menu and
  template buttons make a page from it with `fromTemplate` inside a place the
  person may change: what it says, its own copies of its pictures, its look,
  and on request the pages inside it. `@today` becomes the person's date and
  `@me` a mention of them, in the title, text and summary. The copy is no
  template.
- A row marked as a template is a template of its database: views and CSV
  exports leave it out (`cells.template`), "New row from template" starts a
  row from it with its values and text, and `setDefaultTemplate` makes it the
  one every new row starts from unless `addRow` is asked for `blank`.
- A synced block (`/Synced block`) shows one block of another page; the
  host page keeps only the source's page and block ids, never its title or
  text. In the
  source page "Copy as synced block" in the formatting toolbar keeps the
  block's link; the synced block takes it, or a pasted
  `/pages/<id>#<block>`. `pageSide` returns the blocks as they stand in
  their pages, re-read as the person: a source they may not read, or one that
  is gone, is the same "missing" either way. Edit here opens the block in
  an editor over the page for someone who may change the source page, and
  saves it there (`editSyncedBlock`): one block with the same id, refused
  while the source is locked or when the block changed since it was
  opened (`base`, a digest of the block as shown). "Open source" opens the
  page. In markdown it is
  `[synced](/pages/<id>#<block> "synced")`.
- A button (`/Button`) either adds the blocks indented under it after
  itself, with new ids, or makes a page from a template inside this page.
  "Set up" shows its blocks and settings; set up, they are hidden. Buttons
  and their blocks have no markdown form, so they stay where they are when a
  page changes as text, and stay out of search.
- Tabs (`/Tabs`, `src/canvas/tabs.tsx`) hold blocks in named tabs: a
  `tabs` layout block whose children are `tab` blocks (`title`), each
  holding any blocks but another set of tabs. The bar above shows one tab
  at a time: click or the arrow keys switch, double-click or F2 renames, +
  adds a tab, ⋯ renames, moves or deletes one, Alt+Shift+arrow and
  dragging a tab reorder them; deleting the last tab deletes the set.
  Which tab shows is each reader's own, and moving the cursor into a tab
  shows it. Read only, published and exported, a set reads as a `###`
  heading per tab with its blocks below, in Markdown, HTML and the
  shell's text.
- Suggest edits (page menu, the block menu, the selection bar, or
  Cmd+Shift+Option+X) turns typing into suggestions, as in Notion: added
  words carry `suggestAdd`, deleted words stay with `suggestDel` and a
  formatting change carries `suggestFormat` with the styles it replaced,
  each naming the person and drawn in their colour
  (`src/canvas/suggest.ts`). While suggesting, text blocks can also be
  added (all their words added) and removed (they stay, all their words
  deleted); accepting or rejecting such a whole block takes the block away
  once it is empty. Moving a block, turning a text block into another text
  type, adding a block without text (a picture, an embed) and removing one
  are kept instead as a suggestion of the whole block
  (`suggestBlockChange`, a `suggestions` record whose `content.change` holds
  the move, type, new block or removal, under the block id with `b-` in
  front): the page stays as it was, the suggestions list shows the change,
  and Accept makes it (`applyBlockChange`), Reject drops it.
  Deleting one's own suggested words takes them back. The marks live in the
  page like any style, so they survive editing together and saving; an
  older editor sees them as newer and turns read only. "N suggestions"
  lists them with Accept and Reject each and all; Accept and Reject also
  show when the cursor is in one. People who may edit accept and reject;
  whoever suggested may reject their own. Whoever may comment comments on a
  suggestion or reacts to it from the same places; the thread or reaction
  sits on the suggested words. The page's text for search,
  export and publishing leaves suggested words out and keeps suggested
  deletions (`shared/blocks/suggestions.ts`).
- Someone who may comment but not edit suggests in the same editor, which
  then saves nothing itself: it sends the blocks it changed to
  `suggestEdits`, which keeps them only if they differ from the stored page
  by that person's suggestions alone (the text with every suggestion
  rejected is unchanged, and no one else's suggestions changed), and the
  page itself does not change. A paragraph they add goes with the block it
  follows (`after`, kept in the record's `content`) and is placed there.
  The editor of someone who may edit (the
  one leading the room) takes a waiting suggestion into the page while its
  block still reads as it did, and settles it (`settleSuggestions`); one
  whose block changed meanwhile is listed as out of date to dismiss.
- Side-by-side columns are not built: BlockNote's multi-column package is
  GPL-3.0 or commercial.

### Export and import

- Export (page menu) saves a page as Markdown, HTML or PDF; with the pages inside
  it (up to 200), a `.zip` of folders. A database comes as CSV with its rows
  as pages in its folder, template rows left out. Synced blocks are written
  out as their source block where the person may read it and left out
  otherwise. Pictures and files sit in the folder of their page under names
  that never clash with a page, a folder or another file, and names made only
  of dots become "Untitled". A file past 20 MB stays out, since the archive is
  built in the browser; the page keeps its name. Links between exported pages point at each
  other. HTML writes equations as MathML, so the file needs no fonts or
  styles, columns side by side (one under the other on a narrow screen), and
  an embed as a sandboxed frame of its provider with the link below; Markdown
  keeps `$$…$$`, the link and the columns as `::::columns` / `:::column`
  directives, which reading Markdown turns back into columns. HTML escapes any HTML the text holds; a CSV cell that starts with
  `=`, `+`, `-`, `@`, a tab or a carriage return is written with a leading
  `'` so spreadsheets do not run it.
- PDF export (A4 or Letter, a scale from 50 to 200 percent, the pages inside
  on request) is one PDF: each page starts a new sheet, links between the
  exported pages jump inside the PDF, a database's rows come as a table
  after its page, and an embed is its link. The browser builds one HTML
  document with diagrams drawn as SVG and equations as MathML, names the
  page's pictures `file:<id>` (`exportPages` with `fileIds`), and uploads it
  for `pdfExports.source`; `exportPdf` hands it to the platform's
  `ctx.files.renderPdf`, which draws it without scripts or network
  (ADR 0019). The trigger `pdfRendered` keeps the PDF on the person's
  `pdfExports` record, and the page saves it where the person chooses once
  `pdfExport` says done. Only the person who started an export sees it.
- Workspace admins export the whole workspace under Pages on the web
  (`exportWorkspace`): every page they may read, in every space, as Markdown
  or HTML with databases as CSV and the files the pages show, up to 5,000
  pages; spaces that may not be exported are left out, and a page whose place
  they cannot read sits at the top. It runs in steps through `continueWork`:
  the first step plans every page's path in the archive (`workspaceExports.plan`),
  each next one exports 40 pages into a part (`exportParts`), so links between
  pages in different steps still point at each other. The browser puts the
  parts together into one archive once `workspaceExport` says done. Starting
  again replaces the last export; only the admin who started it sees it.
- HTML export draws Mermaid diagrams as pictures in the browser exporting
  them; a diagram that cannot be drawn keeps its code, and Markdown keeps
  the code. Pages on the web draw diagrams through the shell's `RichText`;
  the page for search engines shows their code, as the server has no
  browser to draw in.
- "Import a Notion export" takes the `.zip` Notion's "Markdown & CSV" export
  makes, or a zip or single file of Markdown, text, HTML, Word, CSV, TSV,
  Excel, ODS, Evernote, EPUB or OPML, up to 512 MB. An Excel or ODS sheet becomes a
  database, an EPUB book one page with its chapters in reading order, an
  OPML outline (such as WorkFlowy's) one page with a nested list, and the
  pages of a Confluence export sit under the page their breadcrumbs name. Of a Confluence page only its content, its "Created by" line and its attachments come in (not its breadcrumbs, title bar or footer); its panels become quotes, task lists checklists, expand sections toggles, status labels bold text, Jira issues links and code blocks keep their language, and the space overview (`index.html`) is left out; an archive holding one part `.zip` is read as that
  part, one holding several is refused (bring in each part). The client
  uploads it into `imports.archive`; `startImport` records the import as
  `planning`. A zip past 24 MB is cut in the browser into parts of at most
  24 MB and 3,000 files (`shared/zip-parts.ts`, copying each file's packed
  bytes as they are); the first goes into `imports.archive`, the others into
  `importItems.archive` on rows keyed `part:<n>`, and files past 20 MB unpacked are left out and
  named in `imports.skipped`. The parts are one import: its plan records
  which part holds each file, so links and files work across parts, and
  the caps over all steps grow with the number of parts (up to 60 parts, read one a step, and
  5,000 pages). Reading a part unpacks only its pages; the other files are
  checked as they are unpacked when their pages are filled. The first step reads the archive's own index,
  refuses files whose bytes overlap, unpacks every file once in 8 KB slices
  and counts what comes out: a file past 20 MB or 200 times its packed size,
  more than 100 MB in all, more than 3,000 files or 500 pages, a table with
  more than 77 columns or a line past 200,000 characters, a file whose CRC
  does not match, a path outside the archive, or a locked file stops it as
  failed. Sizes the archive states about itself are never used, and the
  input read is counted too. Paths lose invisible and direction-changing
  characters; of two paths that then match, the first is taken and the
  other reported. The pages it holds are worked out then and kept as
  `imports.plan`; later steps unpack only the files they need, with what
  they unpack and read counted on the import over all steps.
- An import takes its steps by itself on the server, one at a time, as the
  person who started it, and goes on by itself after a step that stopped for
  a passing reason (up to three times: after 30 s, 2 min and 10 min); when
  those tries run out, or the last one is cut off, it stops as failed and
  `resumeImport` takes it on. A step makes pages, then fills them with text,
  pictures and links, saving each page as soon as its text is ready (a few saves
  at once) and starting no new fetch after 45 s, so everything fetched is saved
  well inside a trigger run's two minutes. Each Confluence request and file
  download gets the time left in the step (at least 5 s); a file that runs
  out of time having started with at least 20 s of the step is left out and
  named in `skipped`, one started later is taken first in the next step. The
  next step starts where the last one stopped, read from its timer. Each page is claimed in `importItems` before it is
  made, so a retried step reuses it. Pages keep their nesting, a CSV becomes
  a database whose property types are guessed (select, multi-select, number,
  date, checkbox, URL, else text), its rows take the CSV's values and the
  text of their Markdown files, links between pages become `[[slug]]` and
  pictures and files become page files. Titles lose control characters.
  An import that stopped in a step goes on with `resumeImport`;
  `discardImport` deletes the pages it made. Only the person who started an
  import sees it. A step that stops between making a page and claiming it
  can leave that one page behind.

### Screens

- Opening the app goes to the last page the person opened, or to their
  private space the first time. The Library, like Notion's, has the tabs
  Recents, Favourites, Shared with me, Private, Spaces, All and Deleted, each
  filtered by title. Spaces is a table of the shared spaces with their
  description, what everyone may do and how many people and teams they are
  shared with; admins edit the description there (`describeSpace`). All lists
  the spaces and pages as a tree, with the pages the person visited last,
  search and the deleted pages. Deleted pages are searched by title and narrowed to who deleted
  them (`trashedBy`) and the space they came from; each is restored where
  it was or, with Restore to, into another place. Delete forever, on one
  page or the selected ones, erases a page with every page inside it, its
  revisions, comments, files and history, for people with full access and
  workspace admins. Pages left in the trash for 30 days, or the days
  workspace admins choose, are deleted forever by themselves.
- The app's navigation holds the page tree (`src/navigation.ts`, nested
  entries of SDK 1.55.0): Favourites, the spaces with their pages, the
  person's private pages, the pages shared with them from places they cannot
  read, and Deleted pages. The + on an entry adds an untitled page inside it.
  Dragging an entry before, after or into another moves it with `movePage`
  (`before` sets the order); on a phone, where there is no dragging, the
  entry's menu has Move to. The menu also keeps it as a favourite, copies it
  (a page with the pages and databases inside it, a database with its views,
  automations and rows), copies its link, opens it in a new tab, renames it
  (on the page, in its rename dialog) and deletes it. A database entry opens
  to its views. The first entry of a new workspace (`enter` with the
  person's language) puts the starter pages in its space.
- Shortcuts head the navigation, each person's own (`shortcuts`,
  `setShortcuts`, one `shortcuts` record per person): New page and New
  database until the person changes them, at most 25. The section's menu
  turns New page, New database and Library on and off and resets them; a
  page's menu adds it as a shortcut; entries are dragged, or moved up and
  down from their menu, to reorder. New page is also the navigation's main
  button. At most 3 database views are kept in the sidebar; views kept
  before the limit stay.
- A page has a compact header: Share, Comments, History and Favourite, and a
  menu with full width, small text, lock, new page inside, duplicate, move
  to, copy link, export as Markdown, bring in a file, details and delete.
  Comments, History and Details open as panels beside the page.
- Appearance and layout in the page menu holds the font, small text, full
  width, a floating table of contents (`floatingToc`: the headings as short
  marks at the side of the page that open into an outline on hover, marking
  the heading being read and scrolling to one pressed; not on narrow
  screens), inline comments (`inlineComments: false` stops highlighting the
  words comments and reactions are about) and, per page, how the pages linking here (backlinks) and the
  comments on the whole page show above what the page says: expanded,
  behind a button (popover) or off. Backlinks start behind a button and
  page comments expanded, as in Notion; whoever may change the page chooses
  for everyone. The page menu also copies the page's contents as Markdown,
  sets Notify me (all comments, replies and @mentions, off), starts with
  "Search actions…" that narrows it, submenus included, and has a footer
  with who edited the page last, when, and its word count (`pageView.edited`,
  from `edits` or the newest revision). The Share dialog says what each
  level allows and has Copy link.
- The History panel starts with the page's views for people who may change
  the page: how many people opened it each day over the last 30 or 90 days
  and who opened it last.
  Opening a page keeps one `pageViews` record per person and day. "Show
  view history" turns that off for one page (`setViewHistory`) and workspace
  admins turn it off for every page (`setWorkspaceViewHistory`): who views
  the page is then neither kept nor shown, and the views counted before stay
  in the chart.
- A database page shows its views (table, board, list, gallery, calendar,
  timeline, chart, form, feed) as tabs in the page header, with filters, search and sorting.
  Everyone who reads the database filters and sorts it, as in Notion only for
  themselves at first: a line says so, with Reset and, for whoever may
  change the database, Save for everyone. A Sort button lists the sorts to
  add, reorder and remove; Advanced filter edits rules and groups joined by
  and or or; while a view filters that way, its filter chips step aside.
  A view opens its rows (Views menu, "Open pages in") beside it, in the
  middle or as a full page; the peek has previous and next row buttons (also
  Mod+Shift+K and Mod+Shift+J), copies the row's link and opens it as a page;
  Escape closes it. A table's rows are selected with checkboxes: the bar
  that shows then edits one property of all of them, duplicates or deletes
  them. The row menu also duplicates a row and copies its link, the template
  menu duplicates a template, and the database's More menu duplicates the
  database with or without its rows, views, automations and templates.
  The Views menu also duplicates the view and sets its load limit, with
  Load more under the rows. Without sorts, table rows are dragged into
  their order (`movePage`). A column's menu inserts a property to its left
  or right.
  A calendar adds a row on the day clicked, and entries and timeline bars
  are dragged to new dates. In a table, whoever may change the database edits values in
  place (SDK 1.57.0), and columns are resized and moved; the view keeps their
  order and widths. The title column opens the row beside the view with its
  properties, and the row opens as a page with its properties above what it
  says: checkboxes, numbers in their currency, addresses, date ranges and
  relations picked by searching the linked database. New database is in the page
  menu and the sidebar entry menu.
- New database (the page menu, `/Database – inline`) opens Notion's dialog:
  "Describe what you want to build" sends the description to the model
  (`proposeDatabase`, the person's hourly limit of requests to the model
  and the app's AI budget) and shows the properties, options and views it
  proposes, which the person names and creates or goes back from; nothing
  is made before that. New empty database is the database as before. Import
  CSV makes the database from a CSV file in Files (`importCsv`: the file's
  name, the first column as titles, the other columns as properties of the
  type their values fit, as a Notion export's tables are read; up to 200
  rows and 40 columns). Suggested templates (Tasks tracker, Projects,
  Document hub, Meeting notes) are ready sets of properties, views and a
  default row template, named in the reader's language and made through
  `createDatabase`'s `setup`. Closing the dialog of an inline database
  leaves the empty database. A database that already exists is shown with
  `/Linked view` (below); the dialog points there.
- The Views menu adds or edits a view's description, shown above the view.
- The peek of a row (side or center) has, as Notion's: open as a full
  page, switch the peek mode (side peek, center peek, full page; saved on
  the view for whoever may change the database), previous and next row,
  copy link, favourite (`favorite`), and ⋯ with open, copy link, duplicate
  and delete. A row whose page is empty shows "Press Enter to continue with
  an empty page, or create a template", with buttons to open the page and to
  make a new template row (`row` says `empty`, `template` and `favorite`).
- Comments sit in a panel beside the page, open and resolved apart. Selecting
  text in the editor offers Comment in its toolbar; people who may only read
  the page get a 💬 on the block under the pointer. Either starts a thread on
  that block; selecting words while reading offers Comment over them too.
  The server keeps the selected words and where they start (`offset`,
  nearest where they were selected) only when the saved block says them,
  else the start of the block with no place. The editor marks the words of
  open threads by finding them again in their block, nearest that place, and
  keeps them out of the content file; words no longer in the block leave the
  thread on the whole block.
- Words selected across several blocks start one thread: it keeps the words
  from where the selection starts to the end of the first block, the last
  block and its words up to where the selection ends (`endBlock`,
  `endQuote`; kept only when the last block comes after the first in the
  saved page), and where the editor placed both ends as Yjs relative
  positions (`span`). While the editing session that made them lives, the
  editor marks the words from those positions, so typing before them, in
  them or in another person's editor moves the mark with the words. After
  that it finds the words again: from the start words to the end words,
  every block between them marked; when one end is gone, only what is left
  of the other.
- Blocks with open threads carry a marker in the
  margin that opens them, and Show in the page scrolls to the block. A thread is answered, resolved and opened again in the panel; an
  answer opens a resolved thread again.
- People who may comment react to a comment with an emoji, and take their
  reaction off by choosing it again; the panel counts each emoji and names
  who reacted (`reactions`). From keeps the threads someone wrote in.
- `@` in the editor mentions a person, a team or a page. People mentioned in
  a page's text are told once per page (`mentions`), when the text a person
  wrote is turned into the body, named after that person; the members of a
  team mentioned there are told through the platform (`ctx.notify` `teams`),
  also once per page, without the app learning who they are; a mention inside
  code does not count, and restoring a version tells nobody twice. A mention
  in a comment is told when the comment is sent. After @ a comment also
  offers the editor's dates (written out in full, so they stay true) and
  links to pages (`src/pages/comment-mentions.ts`).
- The page header shows who else has the page open (`usePresence`);
  pressing one scrolls to their cursor (their editor shares its person id
  with its cursor). To people who may change the page it also shows who
  opened it in the last 30 days, with when on hover (`pageSide`, from
  the page's view history and left out while that is off). And
  Follow. Making a page, writing in it, editing, renaming or restoring a
  version, or commenting follows it, unless the person stopped following it;
  moving, deleting, bringing back and the page look do not. Followers are
  told quietly about comments, and about changes once per page at most every
  half hour (one timer per page; the first notice waits five minutes to
  gather a session), each about the others who changed it. Updates in the
  navigation lists changes and comments by others on the pages the person
  follows and may still read.
- Quick find (Mod+P, and in the command palette) searches titles and what
  pages say, and shows recent pages before anything is typed. As Notion's
  search it has the chips Title only, Created by, In (a space or page) and
  Date (today, past week, past 30 days, past year), groups results by when
  the page last changed (today, past week, past 30 days, older) with each
  page's place, and Preview shows the chosen result beside the list with
  the start of what it says.
- Public pages (`/published`, in the navigation for admins) shows workspace
  admins what anyone outside the workspace can read: the pages on the web,
  the forms anyone with the link may answer and the pages with open share
  links, with how many links, until when and who made them, each with a way
  to open or manage it. Share links are noted in `linkShares` when they are
  made, so links made before it are not listed; a page the admin may not
  read shows without its title.

## Actions

Every action is a described contract, so the assistant can do what the screens do.

| Action | Effect | What it does |
|---|---|---|
| `readPage` | read | One page as markdown, with its other names and backlinks, by `page` or `title`; also `kind`, `parent`, the pages above it (`path`, outermost first) and the pages inside it (`children`). |
| `search` | read | Pages by what they say (`query`), best first, at most `limit` (10, up to 20), optionally `within` one page and the pages inside it, titles only (`titleOnly`), pages one person made (`by`) or pages changed since a time (`since`). Each hit: the page, its title and icon, who made it, when it last changed, the passage that matched and the titles of the pages above it. Deleted pages are left out; the pages above a hit are named only as far as the person may read them. |
| `listBacklinks` | read | Active pages linking to a page. |
| `pageView` | read | A page with links, backlinks, attachments and history (the page screen). |
| `pageBasics` | read | Just a page's content file, kind, status, title, look, layout, lock and the person's access, so the page screen can open the editor before `pageView` answers. |
| `revision` | read | One earlier state of a page. |
| `editPage` | write | A person's own text for a page; the previous state stays in the history. |
| `openPage` | write | Gets a page ready for the editor: writes its content from its text when it has none. |
| `attachAsset` | write | Keeps a picture or file placed on a page with that page. |
| `archivePage` | write | Deletes a page with every page inside it. |
| `restorePage` | write | Brings a deleted page back, with the pages deleted with it: where it was, or at the end of another place the person may change (`parent`). |
| `deletedPages` | read | The deleted pages the person may read, newest first, with who deleted each, the space and page it sat in and whether they may restore it or delete it forever; `query`, `by` and `space` narrow it. Also how many days pages stay in the trash. |
| `deleteForever` | write | Erases pages in the trash for good with every page inside them; people with full access and workspace admins only. |
| `setTrashDays` | write | Workspace admins set how many days deleted pages stay in the trash. |
| `renamePage` | write | Gives a page or space another title; the slug stays. |
| `enter` | write | Makes the person's private space on first use and names the space of the workspace. |
| `tree` | read | The spaces and pages the person may read, each with the place it sits in. |
| `createPage` | write | An empty page inside a space or page the person may change. |
| `importPage` | write | A drive file as a new page inside a place the person may change: its text read as markdown, the file name as title, the file attached. |
| `shareLinks` | read | A page's share links, revoked ones included, each with its level; for someone who may change the page. |
| `createShareLink` | write | A link to the page and the pages inside it: `level` `read` (anyone, without signing in, the default), `comment` or `write` (members who sign in); `expiresAt` ends it. Answers the address once. |
| `revokeShareLink` | write | Ends a share link at once. |
| `comments` | read | A page's comments, oldest first, with whether the person may remove each, and whether they may comment (`commenting`); the reactions on words apart (`onWords`). |
| `addComment` | write | A comment on a page the person may comment on (shared to comment or edit), on one of its blocks (`block`, `quote`) or answering a thread (`thread`); `@[Name](person:<id>)` mentions are told if they may read the page, followers quietly. |
| `resolveThread` | write | Resolves a thread or opens it again; the person who started it or someone who may change the page. |
| `follow` | write | Follows a page the person may read (`on`), or stops following it. |
| `updates` | read | Recent changes and comments on the pages the person follows and may still read. |
| `editComment` | write | Changes a comment; its author only. |
| `removeComment` | write | Removes a comment with its reactions; its author or someone who may change the page. |
| `reactToComment` | write | Puts the person's emoji on a comment, or takes it off when they reacted with it already; whoever may comment on the page. |
| `reactToWords` | write | Puts the person's emoji on words of a page (Add reaction in the selection menu), or takes it off again; reactions on the same words gather in one place, listed by `comments` as `onWords`. |
| `createSpace` | write | A space, with what everyone may do in it and a `description`. Admins only. |
| `spaces` | read | The shared spaces the person may read with description, what everyone may do and how many people and teams they are shared with. |
| `describeSpace` | write | The description of a shared space. Admins only. |
| `publicPages` | read | For admins: the pages on the web, the forms open to anyone and the pages with open share links. |
| `setSpaceAccess` | write | What everyone may do in a shared space: `none`, `view`, `comment`, `edit` or `full`. Admins only. |
| `moveBlocks` | write | Moves blocks the editor took out of one page (`from`) to the end of another (`to`), with the blocks inside them, their pictures and files and the comment threads about them; a block id the target already uses gets a new one (`renamed`). Needs the right to change both pages; not into a space or database, not blocks holding a page or database. |
| `movePage` | write | Moves a page with everything inside it, at the end or `before` a page there; within the same place it only changes the order. Needs the right to change the page and the new place. |
| `sharePage` | write | Sets the people and teams that may view, comment on, edit or fully access a page and everything inside it; on a database also who can edit content or create (`adders`, `everyoneCreates`) and `ownRows`; on a page that stops taking access from its place, also what everyone may do (`everyone`). Full access only. |
| `inviteToPage` | write | Shares a page by e-mail at a level (`full`, `edit`, `content`, `create`, `comment`, `view`): a member who signs in with the address, or a guest from outside the workspace who is sent an invitation. Full access only. |
| `setInherit` | write | Whether a page takes access from its place; stopping keeps everyone who reaches it now as its own access. Full access only; not on spaces or rows. |
| `revertPage` | write | Restores a page to an earlier revision, as a new revision. |
| `setPageLook` | write | The emoji or picture before the title and the cover, from pictures placed on the page; not while locked. |
| `setPageOptions` | write | Full width, small text, the font and the lock; the floating table of contents and inline comments (`floatingToc`, `inlineComments`); as Customize page, how backlinks and the comments on the whole page show above it (`showBacklinks`, `showDiscussions`: `expanded`, `popover` or `off`). |
| `duplicatePage` | write | Copies a page right after it under a new title, with its text, its own copies of its pictures and files and its look; `children` also copies the pages inside it in their order. More than 50 pages are refused before anything is made; a copy that fails halfway is deleted again. |
| `favorite` | write | Keeps a page among the person's favourites (`on`) or takes it out; taking out works also for a page they may no longer read. |
| `favorites` | read | The person's favourite pages in their order. |
| `visit` | write | Notes that the person opened a page, and, while view history is on, a view for the page's analytics. |
| `pageAnalytics` | read | How many people opened a page each day over the last 30 or 90 days and who viewed it last; for someone who may change the page. |
| `setViewHistory` | write | Keeps and shows who views a page, or stops; someone who may change the page. |
| `setWorkspaceViewHistory` | write | View history on or off for every page. Admins only. |
| `recent` | read | The pages the person opened last, newest first. |
| `createDatabase` | write | A database inside a space or page, with no properties and one table view, or ready made from a `setup` of properties, views and a row template. |
| `proposeDatabase` | write | A database the model proposes from a description, for the person to check before it is made. |
| `importCsv` | write | A database made from a CSV file in Files. |
| `addProperty` | write | A property of a type, in the first free slot of that type. |
| `changeProperty` | write | Renames a property or changes its options or number format; a removed option is taken off every row. |
| `deleteProperty` | write | Deletes a property with its values and takes it out of every view. |
| `setPropertyAccess` | write | Who may see or edit one property: a default and exceptions for people, teams and a person property; people with full access only. |
| `duplicateProperty` | write | Copies a property with its settings and its values in every row. |
| `addRow` | write | A row page with property values, from a template row, the default template, or `blank`; someone who can only create is named on the row they add. |
| `setTemplate` | write | Marks a page or row as a template, or takes it back. |
| `templates` | read | The page templates the person may read. |
| `fromTemplate` | write | A page made from a template, with @today and @me put in. |
| `rowTemplates` | read | A database's template rows and its default. |
| `setDefaultTemplate` | write | The template row new rows start from, or none. |
| `pageHistory` | read | The last 30 revisions and attachments of a page, newest first, read only when its history or details panel opens. |
| `pageSide` | read | What sits beside a page in one read: the blocks it shows from other pages (missing where the person may not read them), which of its blocks other pages show, the suggestions waiting on it, and who else opened it in the last 30 days (at most 8; empty for readers and while view history is off). |
| `exportPages` | read | A page and the pages inside it as Markdown, databases as CSV, and the files they show. |
| `exportWorkspace` | write | Starts an export of every page the admin may read, in steps; while one runs, returns it. |
| `workspaceExport` | read | The person's last workspace export: how far it is and, once done, its parts. |
| `setSiteIcon` | write | The icon browsers show in the tab of every published page, or none; admins only. |
| `searchSite` | read | Public: the published pages search engines may find that match every word. |
| `startImport` | write | Starts bringing in a Notion export after checking the archive. |
| `resumeImport` | write | Lets an import that stopped part way go on. |
| `discardImport` | write | Deletes the pages an import made and ends it. |
| `setCell` | write | One property value of a row, checked against its type. |
| `setCells` | write | Several values of one row at once, all or none; with a timeline `view`, shifts the rows it blocks as its dependencies say. |
| `editRows` | write | The same values on up to 100 rows at once; every row is checked first. |
| `archiveRows` | write | Deletes up to 100 rows at once. |
| `duplicateRows` | write | Copies rows, each right after itself, with values, relations, files and page. |
| `duplicateDatabase` | write | Copies a database right after it, with or without its views, automations, rows and templates; rows in steps. |
| `setSubItems` | write | Turns sub-items of a database on or off, nested or flat. |
| `setDependencies` | write | Turns dependencies of a database on or off, shifting or not, keeping the time between rows, avoiding weekends. |
| `setDashboard` | write | The tiles of a dashboard view: charts and numbers of other views, of this or another database, with their size. |
| `setTwoWay` | write | Shows a relation on the database it links to, kept in step both ways; off keeps both properties. |
| `suggestBlockChange` | write | A suggested move, turn, new block or removal of a whole block, for an editor to accept or reject. |
| `editSyncedBlock` | write | Edits a synced block where it is shown, saved to the page it comes from. |
| `dataSources` | read | A database's data sources with their views, for its tabs. |
| `addDataSource`, `removeDataSource` | write | Adds an existing or a new database as a data source, or takes one away. |
| `setRowAccess` | write | Page access rules: the people of a person property reach their rows' pages. |
| `setPageLayout` | write | How the page of every row of a database shows its properties: at the top, in the panel, hidden, empty ones hidden. |
| `row` | read | A row's properties and values, its database, its sub-items and the rows it blocks when those are on, and whether its page is empty, a template or a favourite of the person. |
| `queryView` | read | The rows of a database through a view, filtered, sorted and grouped, with the person's own filters and sorts when they set some (`personal`). |
| `setMyView` | write | The filters, groups and sorts of a view for the person only; anyone who may read the database. |
| `resetMyView` | write | Drops the person's own filters and sorts of a view. |
| `saveViewForEveryone` | write | Makes the person's own filters and sorts the view's, for everyone; whoever may change the database. |
| `createView` | write | A view of a database, or of a linked view block (`holder`). |
| `updateView` | write | Changes a view. |
| `deleteView` | write | Deletes a view; the last one stays. |
| `setForm` | write | The title, description, questions, audience and whether a form view's form takes answers. |
| `form` | read | A form to answer; public, people outside the workspace open only forms for anyone with the link. |
| `submitForm` | write | Answers a form; the answer becomes a row of its database. Public. |
| `duplicateView` | write | Copies a view right after it under a new name. |
| `databasePreviews` | read | The databases inside a page with their first rows as text, for inline databases. |
| `coverFromLink` | write | The picture of a web page (its Open Graph picture, through `ctx.web.preview`) as the cover; a link straight to a picture file gives none. |
| `pageUpdates` | read | The page's Updates, newest first: text changes with the words added and removed, title and icon changes, who and when, and the version each made. |
| `versionHistory` | read | The content versions of a page with who saved each, the current one and the names given to versions. |
| `versionDiff` | read | What a version changed against the one before (or `before`): blocks added or changed (outlined), blocks removed, the number of changes and the words added and removed. |
| `nameVersion` | write | Names (bookmarks) a version; an empty name takes it away. Whoever may change the page. |
| `myViewHistory`, `setMyViewHistory` | read, write | The person's own "Show your view history": when off, editors no longer see that they viewed pages. |
| `setThreadState` | write | Mark as unread and Mute replies on a thread, for the person only. |
| `translatePage` | write | AI translation of a page into a language, as a new page next to it or in place; each part of the page is one request within the hourly AI limit. |
| `turnIntoWiki` | write | Turns a page into a wiki: the pages inside it get an owner and a verification; with `database`, a wiki database with Owner, Verification and views holding them. |
| `setPageOwner`, `verifyPage`, `unverifyPage` | write | The owner and verification (until a time, or until taken back) of a page inside a wiki; verification runs out through the `expireVerification` timer of rows. |
| `customEmoji`, `addEmoji`, `removeEmoji`, `setEmojiSettings` | read, write | The workspace's custom emoji for page icons; admins choose whether only they add them. |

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
