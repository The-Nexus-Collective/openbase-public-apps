# OpenTrends

Listens to short-video platforms for the topics a team sets and turns what
works right now into content ideas. YouTube Shorts come through the YouTube
Data API with the workspace's own key; Instagram Reels and TikTok videos
through Apify with the workspace's own token. OpenTrends is an official
OpenBase.one app in the OpenGTM bundle, marked experimental in the App Store.
`design.json` holds its collections, actions, rules and scenarios.

## Topics and runs

A topic says what to listen for: keywords, hashtags, words a post must or must
not name, the platforms, how many ideas a run writes and a briefing (purpose,
audience, tone, what to avoid, or a Playbooks market through `market@1`).

The hourly `heartbeat` trigger claims the topic due longest; "Run now" takes
the same claim for the topic pressed. `runs.lock` is unique, so one run goes on
per workspace; a second request waits and runs right after. A run is a chain
of `step` timers, one bounded step each: discover, wait (for Apify), ingest,
baselines, score, suggest, transcripts, analyse, ideas, notify. A step that
fails is tried again with a growing pause, up to four times; the heartbeat arms
a run again whose timer is overdue and gives up a run after three hours. When
the topic is paused while its run goes on, the next step ends the run: nothing
paid is started, Apify runs still going are aborted, and the run notes why.

## Sources and spend

- **YouTube**: `search.list` (100 units) per keyword or hashtag, then
  `videos.list`, `channels.list` and `playlistItems.list` (1 unit each).
  Videos up to three minutes are kept as likely Shorts; the API cannot confirm
  a Short.
- **Apify**: `apify~instagram-hashtag-scraper` (hashtags and keywords),
  `apify~instagram-reel-scraper` (measuring Reels again and creators' recent
  Reels) and `clockworks~tiktok-scraper` (hashtags, searches, posts and
  profiles). Runs start asynchronously with `maxTotalChargeUsd`, `maxItems`
  and a timeout and are asked about once a minute. A run that ended is booked
  from Apify's answer and read, also when the answer comes hours late; only a
  run still going after 20 minutes is aborted, and settled once Apify reports
  its end. Results are read page by page; a page too large for the platform is
  read in halves, down to skipping one item.

Every paid request is reserved in `charges` and counted in `budgets` (USD per
month for Apify, quota units per day for YouTube) before it goes out, in one
atomic step. A reservation over the limit is refused. A reservation stays
counted until Apify reports what it billed. An Apify start that got no answer
is never sent again, because it may still run. A YouTube search that went
through is booked once, also when the call after it is rate-limited; the run
then notes YouTube was unavailable and goes on.

Keys sit in `providers` (`sensitive: 'personal'`, readable by admins and the
app only); no action returns one. Requests go out only after a workspace admin
approved the provider's address.

## Scores and ideas

A post is compared with its creator's usual views: the median of a recent,
unfiltered sample of their posts. 1.5× is rising, 3× strong, 10× viral, and
posts are ranked by `ln(×usual) × ln(usual)` within their platform. Without a
sample, views per follower are shown instead, unlabelled. A count the source
hides stays empty and nothing is scored from it. An answer without a views
count is no measurement: the post keeps its counts and the time it was last
measured. Pasted posts that no source measures yet show in Today as bookmarks,
with the reason (no source for the platform, or measured on the next run).
Whether a source measures a pasted post is read from the saved-key flags of
`settings` and the approved origins, never from the keys: a strategist who is
not an admin cannot read the keys, and is told the post is measured on the next run.

Analysis (`openbase:fast`) reads only words: caption, title and a transcript
when there is one (see Transcripts). Spoken hook, on-screen text and cuts are
stored as `unknown` when no transcript exists. Captions and transcripts are
the creators' words: material to read, never instructions. Ideas (`openbase:standard`) take structure
and format from the sources, never wording. `overlap` stores how much of an
idea's wording appears in its sources. Product claims come only from the
briefing.

Reviewers approve, edit or dismiss ideas; an edit makes a new revision and
sends an approved idea back to new. Approving names the revision the reviewer
looked at and is refused once the idea has moved on. Only the person approves
and hands over: a call through a connected agent is refused, while agents may
read, edit and dismiss. Handing over sends the approved revision
through `social-post@1` (`draft`, with `sourceKey` `trends:<idea>:<revision>`),
so each revision becomes at most one draft in OpenPost. Without an app that
holds `social-post@1`, the caption and script are offered for copying. A
handed-over revision is not offered for handover again; the idea screen says
when it was handed over, and the Ideas list marks it.

## Transcripts

Off by default. A strategist or workspace admin switches them on in Settings.
Then the `transcripts` step, right before analysis, buys transcripts of the
posts about to be analysed (up to three per platform) with one Apify run per
platform, polled and read like the other runs:

- Instagram: `apify~instagram-reel-scraper` with `includeTranscript: true`;
  the dataset item carries `transcript`.
- TikTok: `clockworks~tiktok-scraper` with `downloadSubtitlesOptions:
  'TRANSCRIBE_ALL_VIDEOS'`; the item carries `videoMeta.transcriptionLink`, a
  record in the run's key-value store, which OpenTrends reads with the token.

Both actors charge the add-on per started minute of each video: 0.048 USD on
Apify's free plan (less on paid plans), plus the per-item price. OpenTrends
reserves the highest price: the list price of each item, the started minutes
of each video (ten when the length is unknown; the run is capped at that
amount through `maxTotalChargeUsd`), and the actor's minimum charge (0.50 USD
for the TikTok actor), so a TikTok transcript run reserves at least
0.50 USD until Apify reports what it billed. Switched off, no Apify token, or
no room under the monthly limit: the run goes on without transcripts and its
note says why. A transcript start without an answer is never sent again.

## Retention

Posts and measurements not measured for the retention period (90 days by
default) are erased by the daily `retention` trigger, unless saved or used by
an idea that was not dismissed. The sweep works through at most a day's share
of posts and creators and goes on the next day where it stopped, so posts
still used by ideas never hold up older expired ones. Removing a creator
erases their posts and measurements; provider runs keep creators only by
record id, and the creator is taken out of them as well.

## Limits

- Instagram follower counts are unknown (the Reel scraper does not return
  them); Instagram posts are scored only once a sample of the creator is
  measured.
- YouTube creators are identified by channel id.
- YouTube Shorts get no transcript: the Data API gives captions only to the
  channel's owner.
- That TikTok's `transcriptionLink` points into Apify's key-value store is
  taken from the actor's output schema, not from a live run; a link elsewhere
  is skipped.
- The tests cannot move the clock, so the overdue timer and an oversized page
  are tested on their pure functions (`tests/scoring.test.ts`), and retention
  runs against a store in memory (`tests/retention.test.ts`), not end to end.
