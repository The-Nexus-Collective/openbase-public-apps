# Signals

Market, account, intent and PLG intelligence engine for the **OpenGTM** suite (`essentials/bundles/gtm.json`).

- **Waterfall TAM enrichment:** Combines admin-approved firmographic APIs (`ctx.http.fetch`), live website crawling (`ctx.web.read`) and `Brain` (`knowledge@1`) into structured ICP dossiers in batched timer chains (`BATCH = 20`).
- **Community, social, job & champion listening:** Monitors communities, forums, job boards and former-champion role changes via `ctx.web.search`, separating genuine buying intent from noise and routing social replies through the central `Pipeline` approval queue (`lead@1.propose`).
- **PLG & session-replay bridges:** Captures self-serve product milestones (PQA) and privacy-masked session-replay friction links via signed `ctx.hooks` plus OS-governed statistics consent snippets (`ctx.hosting.snippets.set`), enriching `account@1` and `lead@1` records directly.
