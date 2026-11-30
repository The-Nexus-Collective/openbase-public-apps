# Ads

Paid campaigns per market, target audiences from Pipeline, Brain-grounded ad copy, captured ad clicks and the revenue they win, for **OpenGTM**.

- **Campaigns per market:** Google Ads, LinkedIn, Meta and TikTok campaigns per `Playbooks` `market@1` and `message@1`, with daily budgets and an append-only spend journal.
- **Target audiences:** built from `Pipeline` accounts and leads (`account@1`, `lead@1`); suppressed contacts are left out, and contacts suppressed since the last send are removed at the network on the next refresh. Emails leave the app only as SHA-256 of the trimmed, lower-cased address.
- **Ad clicks and won deals:** a signed click-tracking hook takes `gclid`, `li_fat_id`, `fbclid` and `ttclid` sign-ups into `lead@1.ingest`; when a `deal@1` of that account is won, its value goes to the network of the click. Every try is a journal entry; retries share an event ID, which the networks deduplicate by, and only the latest try counts in the totals.
- **Daily spend:** every morning the app reads yesterday's spend, impressions, clicks and conversions per campaign into the spend journal, matched by the network campaign ID or by name.

## How Ads reaches the networks

| Network | Connector | What Ads calls |
|---|---|---|
| Meta | `meta` (`ctx.connectors.request`, Graph `v23.0`) | `GET /me/permissions`, `/me/adaccounts`, `/act_{id}/adspixels`; Custom Audiences `POST /act_{id}/customaudiences`, `POST`/`DELETE /{audience}/users` (`EMAIL_SHA256`); Conversions API `POST /{pixel}/events` (`fbc` from the fbclid and click time, hashed `em`, `event_id`); `GET /act_{id}/insights` (campaign level, one day) |
| LinkedIn | `linkedin` (`ctx.connectors.request`, `LinkedIn-Version: 202607`) | `GET /rest/adAccounts`, `/rest/conversions`; Matched Audiences `POST /rest/dmpSegments`, `POST /rest/dmpSegments/{id}/users` (batch `ADD`/`REMOVE`, `SHA256_EMAIL`); Conversions API `POST /rest/conversionEvents` (`li_fat_id`, hashed email, `eventId`); `GET /rest/adAnalytics` and `/rest/adAccounts/{id}/adCampaigns` |
| Google Ads | none | nothing: OpenBase.one cannot connect Google Ads yet, so its data stays in the app and the app says so |
| TikTok Ads | none for ads | nothing: the `tiktok` connector publishes videos on `open.tiktokapis.com` and cannot reach the Marketing API |

The app never sees a token. An admin chooses per market which connected account, ad account and pixel or conversion to use; a workspace admin allows the origins `https://graph.facebook.com` and `https://api.linkedin.com`. The daily run acts as the app and reaches only workspace connections granted to Ads.

Every audience, won deal and daily report has a state: **not sent** (no connector, no ad account chosen, account gone), **waiting** (an admin has not allowed the origin yet; the daily run sends waiting won deals once allowed), **sent** with the network's audience ID or receipt, or **failed** with the network's reason.

### Known limits

- **Permissions.** The `meta` connector asks Meta for Page and Instagram permissions only, not `ads_management` / `ads_read`; the `linkedin` connector asks for posting permissions only, not `rw_dmp_segments`, `rw_conversions`, `r_ads` / `r_ads_reporting`. Until the OS adds an ads scope group to both connectors (and LinkedIn approves the Advertising and Conversions API products for the OpenBase.one app), every Meta and LinkedIn call ends as **failed** with the reason "does not include permission to manage ads". The app is ready for it; nothing in the app changes when the scopes arrive.
- **LinkedIn audience type.** The app creates `LIST_UPLOAD` segments and fills them through `/dmpSegments/{id}/users`. LinkedIn may require a streaming source platform for that endpoint; this can only be checked once the scopes above exist, and the audience then shows **failed** with LinkedIn's reason.
- **Google Ads** needs a connector that takes requests (`apiOrigins`), adds the `developer-token` and `login-customer-id` headers, and asks for the `adwords` scope.
- **TikTok Ads** needs a connector for `business-api.tiktok.com` with Marketing API scopes.
- Meta conversions in the daily report count the `lead` and `purchase` actions.
- An audience refresh removes contacts that are suppressed now; a contact who only moved out of the market or tier stays in the network audience.
- The app cannot link to the OS Connections page; it names it in words.
