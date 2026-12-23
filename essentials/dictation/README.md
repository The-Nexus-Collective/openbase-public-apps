# OpenDictate

Dictation into any program on the computer: press a key, speak, and the text appears at the cursor. The
design and its reasons are in [`docs/designs/dictation.md`](../../docs/designs/dictation.md).

## Two parts

- **The program** (`desktop/`) is a fork of [Handy](https://github.com/cjpais/Handy) v0.10.3 (MIT, Rust and
  Tauri 2) for macOS and Windows. It records, turns speech into text, inserts it and keeps the history, all on
  the computer. Speech becomes text either through OpenBase.one (`POST /api/transcribe`) or with a model on the
  computer; the person chooses at the first start.
- **The app** (`server/`, `src/`) holds what a team shares and what follows a person between computers: words,
  snippets and the style of the clean-up. Its `polish` action cleans up a dictated text.

## What goes where

| | Through OpenBase.one | On this computer |
|---|---|---|
| Recording | sent to the speech model, not stored by OpenBase.one | stays on the computer |
| Text, with clean-up on | sent to `openbase:fast`, not stored by OpenBase.one | the same |
| Text, with clean-up off | stays on the computer after the transcription | stays on the computer |
| History | on the computer | on the computer |

`/api/transcribe` refuses workspaces that keep their data in the EU only; there the program offers the model on
the computer.

## Access

Personal words, snippets and preferences are readable and changeable by their owner alone. Team words and
snippets are readable by every member; people with the role `editor` and admins change them. A personal entry
wins over the team's with the same word or cue.

## Tests

From the repository root:

```bash
scripts/essentials/test.sh dictation
```

The program is built for macOS and Windows by the desktop build in CI. It cannot be built for either on Linux.
