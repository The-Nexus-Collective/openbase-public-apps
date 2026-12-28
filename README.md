# OpenBase.one apps

The apps OpenBase.one is shipped with, as source. Each one is an ordinary
OpenBase.one app: it is built against the public SDK (`@openbase/app-sdk`),
it runs in an isolate with no network and no credentials of its own, and it
reaches the platform only through the capabilities its manifest asks for. There
is nothing in here that a builder outside this repository could not write.

They live under [`essentials/`](essentials/), one folder per app;
[`essentials/README.md`](essentials/README.md) says what each of them is.

## Using one

An app folder is self-contained. To work on one:

```bash
cd essentials/<app>
npm install
npx openbase dev
```

`npm install` fetches the SDK and the CLI from the platform
(`https://build.openbase.one/sdk/`). `openbase dev` needs a workspace of your
own and a builder key; a workspace is free, and `openbase` can make a temporary
project for you without one. The builder guide — the same one the platform
serves at `openbase guide` — explains the manifest, collections, actions,
triggers, contracts and the UI components.

## Testing

Tests run on the platform, against a preview build of your own app:

```bash
npx openbase deploy
npx openbase test
```

Every test file gets an empty environment of its own, as it does for the apps
here. `CONTRIBUTING.md` says what a change needs before it is proposed.

## What is not here

Two apps are kept private, because they are OpenBase.one's own back office
rather than software for a workspace: the publisher's admin app and the sales
inbox. Nothing else about the platform — the kernel, the gateway, the
publishing pipeline, the shell — is in this repository either; these are apps,
and they only ever see the public SDK.

## Licence

MIT, see [LICENSE](LICENSE). Apps built on someone else's work carry their
upstream notices in the app folder (`THIRD-PARTY-NOTICES.md`); those terms apply
to that app's upstream parts.
