# Essentials

First-party apps built like any builder's app: against the public SDK
(`@openbase/app-sdk`), with tests through `createTestClient`, published
through the builder pipeline into the App Store. They live here so CI checks
them against the SDK of the same commit.

| App | What it is |
|---|---|
| [`brain`](brain/README.md) | What the workspace knows, as pages; holds `knowledge@1`; preinstalled |
| [`pdf`](pdf/README.md) | PDFs of the workspace in PdfCraft, on the web and as OpenPDF on the computer; preinstalled |

An app folder has the template's layout (`openbase.app.ts`, `server/`, `src/`,
`tests/`, `store/`); an app with a desktop program keeps it in `desktop/`
(`openbase_guide("desktop")`). Its `package.json` depends on the SDK and CLI with
`file:../../packages/...`; publishing replaces these with the tarballs the
platform serves, as in every builder's app.

## Test

```bash
npm run build -w @openbase/app-sdk
node --experimental-strip-types packages/db/scripts/migrate.ts
DATABASE_URL=postgres://... npx tsx scripts/essentials/test.ts [app...]
```

`scripts/essentials/test.ts` bundles each app's backend as the builder does,
serves it in place of the runtime, and sends its platform calls to the
platform's own capability code against a fresh test environment in Postgres,
with scripted model answers and the fixture embedder. Then it runs the app's
`tests/` with vitest, as `openbase test` does. CI runs it in the
`Essential apps (Postgres)` job, after typechecking every app.

## Publish

```bash
npx tsx scripts/essentials/publish.ts --dry-run [app...]
OPENBASE_URL=... OPENBASE_ESSENTIALS_KEY=... DATABASE_URL=... npx tsx scripts/essentials/publish.ts [app...]
```

`--dry-run` needs no platform: it stages the app's tracked files with locally
packed SDK and CLI, installs them, runs the builder's build script
(`services/app-builder/assets/ob-build.mjs`) and checks (`runChecks`), and
reads the store page. It also runs the platform's design check on
`design.json` and looks, by name, for a test that calls each action and
transition and a test named `[S…]` for each scenario, and fails on what the
publish gate would refuse. CI runs it too.

A real publish, per app:

1. Creates the app in the Openbase.one workspace if it is not there and submits its `design.json`; stops unless the platform answers it `confirmed`. Then clones its repository, replaces its contents with the staged files and pushes.
2. Waits for the builder's build and checks.
3. Starts a test run of that build on the platform and waits for it to pass.
4. Publishes the build into the App Store.
5. Marks the listing official (publisher Openbase.one, listed under Essentials) and preinstalled.

Then the backfill installs every preinstalled app into existing workspaces
that neither have nor declined it; new workspaces get it when they are created.

| Variable | What |
|---|---|
| `OPENBASE_URL` | The platform (app-platform) base URL |
| `OPENBASE_ESSENTIALS_KEY` | A workspace-wide builder key of the Openbase.one workspace, allowed to create, push, test and publish apps. Git reads it from the environment through a credential helper; it never appears in a command line or config file |
| `DATABASE_URL` | The system database, for the operator switches (official, preinstalled) and the backfill |

An app without screenshots in `store/<locale>/` gets a plain placeholder
cover in each language when it is staged; replace it with real screenshots
by adding `1.png` … to the app's store folders.
