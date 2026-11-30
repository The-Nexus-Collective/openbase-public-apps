# OpenPost

Plans and publishes the workspace's social media posts on LinkedIn, Facebook, Instagram, Threads, X, Bluesky, Mastodon, TikTok, YouTube and Pinterest. One post has one text, images and videos, a time and its channels, and per channel its own version: text, kind (post, reel, story, video, short, pin), title, link and audience. Before a post is planned it must fit every channel; the composer shows what does not fit while it is written. Posts go out at a chosen time, right away, or on the next free posting time of their channel. On channels that need approval, posts by people without the publisher role wait for a publisher.

OpenPost is an official OpenBase.one app that workspaces install from the App
Store, marked experimental there. `design.json` holds its collections,
actions, rules and scenarios.

## Channels

A channel is one connected account and who it posts as there: a profile, a
Facebook Page, an Instagram business account, a LinkedIn company page or a
Pinterest board.

- **Workspace accounts** are connected by an admin under Settings,
  Connections, and granted to OpenPost. Publishers add them as channels; anyone
  in the workspace writes posts for them. They publish as the app, so a post
  goes out even when its author has left.
- **Own accounts** are connected by each person for themselves. They become a
  channel only for that person, who alone posts on it; posts publish as them.

Before OpenPost reaches a network, a workspace admin approves its address under
Admin, Outgoing requests. OpenPost asks for it the first time someone looks for
channels on that network.

## Publishing

Publishing runs in timer triggers (`publish` for workspace channels as the
app, `publishOwn` for own channels as their owner) through the OS connector
requests, so the app never sees an access token. Each run does a bounded step:
one upload part of a large video, one check whether the network finished
processing. It then sets the timer again for the next step and keeps how far
it got in the post's version for that channel. A rate limit only delays
publishing; when the network refuses, the reason is kept and the author is
told. Instagram and Threads fetch images and videos from a link, so they need
file storage that hands out public links.

`server/networks.ts` holds one adapter per network; `shared/openpost.ts` the
limits per network and the checks the server and the composer share.

## Drafts from other apps

OpenPost holds `social-post@1` on `posts`. Its `draft` action (`draftPost`)
makes a draft without channels from a text and a `sourceKey`; the same key
always returns the same draft, so an app that sends its handover twice still
gets one post. OpenTrends uses it to hand over approved content ideas.
