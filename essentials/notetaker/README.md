# Notetaker

Meeting notes plugin for OpenMeet (`essentials/meet`). Notetaker asks for `meeting@1`, renders a `record:meeting@1` surface inside Meet (meeting tab and in-call panel), captures speaker-labelled transcripts according to workspace settings, and turns them into structured notes: summary, decisions, action items with owners and due dates, and open questions.

## How it works

- **Workspace settings (`settings`)** — Workspace admins configure the capture mode (`off` by default, `optIn`, `participants`, or `always`), the maximum sharing scope (`host` by default, `participants`, or `workspace`), and an optional free-text instruction added to generated notes. Tightening the sharing limit removes viewers above the new limit from existing notes.
- **Meet permission check (`checkMeetAccess`)** — When notes are enabled (or on demand via `checkMeetAccess`), Notetaker queues an app-scoped timer (`probeMeetAccess`) that probes `meeting@1` `occurrence` as the app and stores whether Meet allows or refuses Notetaker on `settings.meetAccess`, returned as `access` (`allowed`, `denied`, or `unknown`) on `settings` and `panel`.
- **Starting captures** — In `always` mode, Notetaker listens to `meeting@1` `started` (`as: 'app'`) and starts an audio-only transcript capture unless the host opted out for that session. The host can start and stop notes from the in-call panel whenever notes are enabled.
- **Participant starts** — Allow Notetaker in Meet settings, then choose **When anyone in the call starts them** in Notetaker settings. In the web call, a signed-in workspace member can choose **Notes → Take notes**. Meet checks presence as the member and checks the same member and session again when the approved app starts capture. Guests and invitees outside the call cannot start. A host stop blocks further participant starts for that call. The host owns the note and chooses who sees it.
- **Transcript polling and generation** — On `meeting@1` `ended`, Notetaker polls `meeting@1` `occurrence` (`as: 'app'`) with backoff (5 s at first, then a fifth of the time waited so far up to 60 min, giving up after 6 hours) until the transcript finishes, is skipped (`budget` / `residency`), or fails (`not_allowed` / `error`). Once done, it stores its own copy of the plain-text transcript and speaker passages JSON, claims generation with `expectedVersion` and a fresh `generation` token, and generates structured notes in the language spoken in the meeting via `ctx.ai.text`. Stale generation results are dropped if the note was edited or regenerated in the meantime.
- **Access and sharing** — Note access is derived strictly from the note's `host` (owner) and `viewers`, never from the meeting room. Hosts edit any section (`editNote`), regenerate from the stored transcript (`regenerate`, preserving `done` state on matching action items), and share within the admin limit (`share`). Action-item owners who can read the note may tick or untick their own items (`tickAction`).
- **Notifications and recap mail** — Notifications and recap mails are sent in each recipient's language (`en`, `de`, `pl`, `nb`) with a link to `/n/<id>` and never the transcript, using per-recipient idempotency keys (`recap:<noteId>:<personId>`) and `ctx.mailboxes.send` (`toPeople`, workspace `noreply`).

## Tests

From the repository root:

```bash
npm run build -w @openbase/app-sdk
export DATABASE_URL=postgres://postgres:postgres@localhost:55439/apps_core_test
npx tsx scripts/essentials/test.ts notetaker
```
