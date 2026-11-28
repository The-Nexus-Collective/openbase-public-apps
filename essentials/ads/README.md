# Ads

Multi-network paid search & social campaigns, SHA-256 privacy-hashed ABM audience sync, Brain-grounded creative lab and closed-loop offline revenue conversions for **OpenGTM**.

- **Market-scoped paid campaigns:** Runs Google Ads, LinkedIn, Meta and TikTok campaigns per `Playbooks` `market@1` and `message@1` with explicit daily caps and append-only spend/conversion journals.
- **Privacy-hashed ABM audience sync:** Syncs target accounts and leads from `Pipeline` (`account@1`, `lead@1`) as SHA-256 hashed matched audiences over `ctx.http.fetch` while automatically excluding globally suppressed contacts.
- **Click-ID capture & offline revenue loop:** Captures `gclid`, `li_fat_id`, `fbclid` and `ttclid` via signed webhooks into `lead@1.ingest` and uploads verified deal revenue back to ad networks when `deal@1` enters `won`.
