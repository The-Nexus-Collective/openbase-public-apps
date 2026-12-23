# Teams

The native desktop program of the essential `openteams` (`../`, the web and phone app): channels,
direct messages and threads of an OpenBase.one workspace. The manifest says
`desktop: { name: 'Teams', program: true }`; the store builds it for macOS and Windows and the
OpenBase.one Launcher installs and updates it.

One Rust engine holds everything that is not drawing; each system draws it with its own toolkit,
so scrolling, text, menus, focus, accessibility and transitions are the system's own:

- **macOS**: SwiftUI and AppKit (`macos/`), macOS 14 or later.
- **Windows**: WinUI 3 with Mica (`windows/`), Windows 10 1809 or later.
- **iPhone and iPad**: SwiftUI for the shell, UIKit for the message list and the composer
  (`../ios/`), iOS 17 or later. Built with Xcode and uploaded to App Store Connect directly (no Expo).
- **Android phones and tablets**: Jetpack Compose with Material 3 (`../android/`), Android 10 or
  later. Built with Gradle; the engine is a shared library per ABI (arm64-v8a, x86_64), its Kotlin
  bindings call it through JNA.

The apps only draw what the engine hands them and tell it what the person did. The engine
(`engine/`, exposed through [UniFFI](https://mozilla.github.io/uniffi-rs/)) runs on its own thread,
does every network and disk access there, and after each change says which views changed
(account, sidebar, conversation, thread, search, browse, people, notice, activity). The app reads just those
again and redraws the rows whose content changed.

## What it does

- **Local first**: every workspace keeps its sidebar, people and recent messages in SQLite
  (`openteams-<server>.sqlite` in the app's data folder). A conversation opens at once from what
  was kept, and the server's newest page takes over when it arrives.
- **The Mac window** follows Finder on macOS 26: a floating glass sidebar, and a toolbar with back
  and forward, the conversation's name and topic, its people, huddle, meeting and assistant, and
  search at the end. `Package.swift` names the real SDK to the linker: SwiftPM otherwise stamps
  the binary with the deployment target (14.0) as its SDK, and macOS then draws the old look.
- **Workspaces**: on Windows a rail with each workspace's unread direct messages and mentions; on
  the Mac, as Finder lays out its sidebar, an account button at the foot of the sidebar (your
  picture and presence, the open workspace) whose system menu holds your status, the workspaces
  with their counts, *Add workspace* and signing out, and the Go menu switches with ⌘1 to ⌘9.
  Every workspace keeps its own connection, so switching is instant and badges stay current in the
  background. Teams checks the workspace list every five minutes and when the window returns to
  the front after a break. A refresh keeps workspaces added during the check, including those
  added in another desktop program. On the Mac only the other workspaces show their count, summed on the account button:
  the open one's is in Home, DMs and Activity. The Mac's Dock icon counts mentions and direct messages of all workspaces and
  shows a dot for any other unread, as Slack does. macOS draws it only while Teams may alert and
  badge its icon, so while either is off in System Settings a card under the sidebar says so and
  opens the app's page there; *Not now* hides it until the next start.
- **Signing out of one workspace**: with more than one, *Sign out of <workspace>* (a workspace's
  context menu in the rail on Windows, the account menu on both and the app menu; on the phones
  the workspace drawer and the account menu) signs out of that one and keeps the others
  (`Engine::sign_out_of`, `Desktop::sign_out_of`). Its token goes from the shared account, so every
  OpenBase.one program on the device leaves it; it stays out although another workspace's sign-in
  still lists it, until the person signs in to it again with *Add workspace*. The server hears that
  the person left and that this device takes no more of its notifications. It takes the device out
  of every workspace at once, so the engine registers it again in those that stay, and what was kept
  of the one left (messages, sidebar, outbox) is deleted. Signing out of the last workspace is *Sign out*.
- **Threads and Saved**, as in Slack: above the sidebar's sections, on the Mac under
  the heading *For you* (tiles on the phones' home). The
  engine shows either list in the main pane instead of the conversation (`show(Showing)`,
  `lists.rs`) and keeps it in the back and forward history; a thread opens beside its list, a click
  on a conversation's name shows the message there. Behind a list the conversation is not read. A
  message is saved from its menu and carries a bookmark.
- **Home, DMs and Activity**, as in Slack: three places choose what the sidebar column lists: on
  Windows in the rail under the workspaces, on the Mac as the sidebar's first rows (as Finder's
  Recents and Shared), and on the iPhone they are tabs. *Home* is the
  sidebar below; *DMs* lists every direct message and group, the newest first, with the time of its
  newest message (the assistant first, and on the Mac whether each person is here); *Activity* lists the person's notifications of the app (`_notifications`, the same
  the web's Activity page and the bell read), newest first, with *Unread only* and *Mark all as
  read*. Opening one opens its conversation or thread and marks it read. Reading a conversation
  marks its notifications read (group `channel:<id>`), as the web does, so the place's count and the
  bell agree on every device. Home shows the mentions in channels (a dot for anything new there),
  DMs the unread direct messages, Activity the unread notifications. On the Mac a mention counts
  once, in Activity, and Home shows only the dot; each notification there carries a small sign
  for why it came (a direct message, a channel, a thread), which the engine reads from its path.
- **Sidebar**: starred, channels, direct messages, unread in bold with counts; a context menu
  stars, mutes and leaves. *Neuer Kanal*, *Direktnachricht* and *Kanäle durchsuchen* open dialogs.
- **Back and forward** (⌘[ and ⌘] / Alt+← and Alt+→, and the arrows in the toolbar or title bar)
  through what the main pane showed, as in a browser: conversations and chats with the assistant,
  the last 50 of each workspace since the program started. Opening something else after going
  back ends the way forward. A thread or the assistant beside a conversation is not a step.
- **Conversation**: messages grouped by sender and time, day dividers, a *Neu* line at the first
  unread message, mentions, links with their previews, code, files, reactions (quick ones or the
  emoji picker), edit, delete, pin, a hover toolbar. The composer suggests people after `@`; Enter
  sends, Shift+Enter starts a new line. On the Mac the composer and the edit box show bold,
  italic, struck text, code, links and mentions as the message will look: the `**`, `_` and `~~`
  that carry them stay hidden, and a link's address shows only while the caret is in it. The
  text stays Markdown; the engine says where the marks are (`composer_marks`), so Windows and
  the phone can draw them the same way. As in Slack, a shortcode (`:tada:`) becomes its emoji as
  its closing `:` is typed and an emoticon (`:)`) at the space after it (`emoji_typed`); from the
  second letter after `:` the composer lists the emoji whose names hold what was typed, those
  that start with it first, the letters marked (`emoji_search`; ↑ ↓ choose, Enter or Tab or a
  click takes one). A sent or edited message goes out with any left swapped, outside code. The
  names are Slack's, in `shared/emoji-names.json`, which the server reads too; it is made by
  `shared/emoji-names.mjs`.
- **Profile**: the pointer resting on the picture or name of whoever wrote a message brings up
  a card: their picture, how they are reachable (online, away, busy, offline) and the status
  they wrote. A click (a tap on the phone) opens their whole profile, which also says their
  role in the workspace and has *Message* for the direct conversation with them: in the column
  at the right on the Mac, where a thread would be (Esc closes it, and a thread opened then
  takes the column), beside the name on Windows, as a sheet on the phone. The engine reads the
  person again when the profile opens (on the Mac also when the card does), so it shows the
  status of now. What an integration or a
  Slack app posted has no profile, and e-mail addresses are not shown: OpenBase.one gives apps
  none.
- **Links** in a message stand out in the system's link colour and open on a click, as in Slack.
  On the Mac (macOS 15 and later) a link underlines while the pointer is on it, all its lines
  together; Windows shades it. A right click on a link offers *Copy link* and *Open link*
  instead of the message's menu.
- **Own status**: *Set status* (in the account popover on the Mac, the account menu on Windows,
  the You menu, page and drawer on the phone) takes a text, *Busy*, and when both end: in an
  hour, tonight, at the end of Sunday, at a time the person picks (*until 08:00*), or when they
  change it. It is the person's status in OpenBase.one (`/api/status/me`), the same the profile
  menu on the web sets, so everyone sees it at once; the engine works out the end in the
  computer's time zone. On the Mac the dot on the person's picture turns red while they are busy.
- **A window, not the whole history**: an open conversation keeps at most 300 messages. Scrolling up
  pages older ones in, scrolling down pages them back, and *Zu den neuesten Nachrichten* jumps to
  the end. The message the person reads stays in place while messages above it come or go.
- **Outbox**: messages appear at once and are sent with an idempotency key, so a retry never posts
  twice. Until the server has them they are kept in the store and sent again when the connection is
  back, also after a restart. What the server refuses waits with *Erneut senden* and *Verwerfen*.
- **Threads** open beside the conversation with their own composer and typing line. On the Mac,
  *Also send to …* names the conversation that will receive a copy. It starts off each time a
  thread opens. Unsent text and mentions stay in memory separately for each account, workspace,
  conversation and thread. The sidebar marks conversation drafts and DMs show a preview.
- **Search** (⌘F on Mac, Ctrl+K on Windows) opens a message in its conversation or thread. On
  the Mac, filter by conversation, author, date, files or pins. Use ↑ and ↓ to select a result
  and Return to open it. ⌘K switches between conversations and assistant chats.
- **Channel details on Mac** open from the member count. *Pins* and *Files* show messages in
  that channel. *About* shows the topic and purpose. Members can edit the topic and admins can
  also change the name, purpose and privacy or archive and restore eligible channels.
- **Live**: the app's `_live` stream (resumed by cursor after a drop), presence and typing, read
  marks while the window is in front, *Jetzt besprechen* through the workspace's meeting provider.
- **Online, away, offline**: while the program runs, the engine tells every workspace once a
  minute that the person is here (`/api/status`, as the web and phone shells do), at once when
  that changes, and that they are gone when they sign out. Used in the last five minutes, they
  are online, otherwise away; three minutes without a word from any shell, offline. The Mac says
  how long the computer has not been touched (`set_idle`), so working in another program still
  counts; without it, as on the phone and Windows, the window in front counts. The person's own
  dot follows the same.
- **Slack apps**: slash commands and `/invite <App>` are sent from the composer, which suggests the
  commands after `/` on Mac and iPhone;
  buttons, menus and date pickers of their messages are drawn as controls, answers only the person
  sees carry *Only visible to you* with *Hide*, and a form an app opens comes up as a sheet
  (Mac, iPhone) or dialog (Windows). The engine (`engine/src/slack.rs`) turns Block Kit into
  `ControlView` and `FormView`; the server does the Slack side.
- **Assistant** (macOS, iPhone and iPad): the person's assistant of the workspace (`assistant`,
  `AssistantView`), first among the direct messages. Its chats open in the main pane on the Mac and
  on their own screen on the phone, with every chat searchable; beside a conversation (⌘J, or the
  conversation's menu on the phone, where it comes up as a sheet) it sees what is open there, and
  *Ask … about it* on a message starts a chat about that message. Changes it prepared wait for
  *Allow*; a reply it drafts goes into the composer for the person to send (on the phone the sheet
  steps aside for it).
- **Meetings in the program** (macOS, Windows, iPhone, iPad and Android): *Beitreten* opens the meeting in
  its own window (on the phone over the app), not in the browser. The engine (with the desktop SDK's call, `desktop/crates/openbase-call`, LiveKit's Rust SDK with WebRTC) asks the
  workspace's `meeting@1` holder to let the person in (`join`), waits in its lobby, connects, and
  reconnects with a fresh ticket after a drop; the window draws prejoin with device choice and
  preview, gallery and speaker layout, screen share (a whole screen or one window, chosen in a sheet
  with a picture of each on macOS and in a list on Windows), chat, people with raised hands (a short sound when
  someone else raises one, the same file as on the web), the lobby for
  moderators (admit, decline, mute, remove, end for everyone), recording and transcript notice,
  live captions recognised on the device, reactions, dial-in and the guest link. The camera blurs
  the background (Vision on macOS, MediaPipe's selfie segmentation on Windows). A small window
  floats above the others while the meeting window is hidden (mute, camera, share screen, leave),
  the Dock or taskbar shows the microphone and offers mute, camera and leave (the Dock also
  sharing), ⇧⌘M / Strg+Umschalt+M and the other meeting keys
  work in every window, and *Besprechung gestartet* notifications have *Beitreten*. When the same
  person is in the meeting elsewhere, the window says so. A holder without `join` opens the link in
  the browser; without a meeting app, the program says that none is installed. The phone draws the
  same call full screen with the front or back camera and the loudspeaker instead of device
  choice, chat and people as sheets and the rest in a menu; it neither shares its screen nor
  recognises its own speech for captions (the WebRTC audio unit holds the microphone), but shows
  the others' captions. Android's camera does not blur the background yet.
- **Huddles** (macOS, iPhone, iPad and Android; Windows has them in the engine, not yet in its window):
  every conversation's record has a meeting room, its huddle. The headphones in the header
  (`open_huddle`) start it at the prejoin pane, microphone on and camera off, where the person
  checks the microphone, camera and speaker and goes in with *Join now*; *Cancel* starts nothing.
  A running huddle's *Join*, a ring's *Join* and *Accept* go in at once, on the microphone and
  speaker the person chose for meetings (the system's without a choice), through the desktop SDK's
  `meet_room`, without the meeting app; the sidebar marks conversations with a huddle and the
  header shows who is in it and *Join* (`RowView::huddle`, `ConversationView::huddle`, kept by the
  app's meeting triggers). On the Mac the huddle runs in a smaller meeting window whose control
  bar picks the microphone, speaker and camera. A huddle's chat is the thread of its line in the
  conversation, as in Slack (`MeetingView::channel`, `open_huddle_thread`, from the conversation's
  `huddle_thread`): the chat button opens it beside the conversation, on the Mac in the main window
  with the call in the mini window, on the phone with the call in its bar, and it stays there after
  the call. The phone runs
  it itself (the engine is built with `media` for iOS and Android) on the same call screen as a
  meeting, camera included, with a bar above the app while the person reads elsewhere, and the
  sound keeps going when the phone locks (on Android a foreground service with an ongoing notice
  that reopens or leaves the call). A profile's *Huddle* (`huddle_with`) starts or joins the huddle of the direct
  conversation with that person, as the headphones do. A huddle someone starts in a direct message between the two of
  them rings, as in Slack (`ring`, `Topic::Ring`): on the Mac a small window at the bottom left of
  the app's window and above every app, on the phone a card above the app, both with who calls, a
  ringtone made on the device, *Not now* and *Join*, for 30 seconds or until it is answered on any
  device, the caller leaves or the person joins; never while the person is busy. *Not now* tells
  nobody. While the phone is locked or the app is in the background, the server's call rings
  instead, with the system's call screen (`ios/OpenTeams/Calls.swift`); once that rings, the card
  stays away. *Accept* there goes into the huddle (`answer_call`), *Decline* is *Not now*
  (`decline_call`), also when the call woke the app before its workspace loaded.

Teams talks only to the `openteams` app's own actions and data, the same ones the web app uses;
it needs the app installed in the workspace and says so when it is not.

## On the phone

On iOS and Android, Home shows all six shortcuts, including Saved. To keep personal notes,
open **You** in DMs or select just yourself in the recipient picker. Opening a group takes
you straight to the conversation, including when you select the same people again.

- In a conversation, use **More → Search** to start with that conversation selected. Filters
  also let you choose a sender, a starting date and messages with attachments.
- **More → Schedule meeting** sends the title and times to the workspace meeting app and
  posts a join card without starting a call. The camera button starts a meeting immediately.
- Use **+** beside the message field to record a voice message or video. Preview or discard
  the recording, or attach it to the draft and send it with the regular send button. Recording
  requires device permission and is unavailable while in a call.
- During search, catch-up and calls, ordinary message banners stay out of the way. A huddle’s
  chat opens its own thread, including in a direct conversation.

In the sample workspace, **Pause demo activity** in the account menu pauses scripted calls
and incoming messages. The sample channels, messages, statuses, bot and assistant use the
app language (see \`engine/src/sample_words.rs\`). Meeting cards join the simulated room.

The iPhone and iPad app is built for the feel of a native messenger, not of a web view:

- **Warm start**: the engine boots before the first frame from the store, with the account, the
  last open conversation and its messages, so the app opens where the person left it without a
  spinner. Unread conversations are loaded ahead in the background.
- **Message list in UIKit**: a collection view with a diffable data source keyed by the engine's
  stable message key; a pending message that is delivered keeps its cell, a changed message
  redraws only its own cell (SwiftUI inside, through `UIHostingConfiguration`), older messages
  arriving above keep the read position, and the list stays on the newest message while the
  keyboard moves (the composer is pinned to `keyboardLayoutGuide`, the keyboard closes with the
  scroll). Pictures are decoded off the main thread at the size they are drawn and prefetched.
- **Composer**: grows to six lines, `@` suggests people, photos and files (HEIC becomes JPEG),
  pasted pictures, a draft per conversation, editing the last message; a hardware keyboard's
  Return sends. As on the Mac it shows formatting as the message will look, its Markdown marks
  hidden (`composer_marks`; the text view runs on TextKit 1, whose layout can leave them out), and
  the selection's menu has *Format* (bold, italic, struck, code, link through `format_text`). A
  long press offers reactions, the thread, copy, pin, edit and delete. A long press on a
  reaction shows who gave it, as in Slack: a sheet with a tab per reaction (`ReactionView::who`).
- **DMs** show what was said last in each conversation ("Du: …" for the person's own, the
  author's first name in a group; `RowView::preview`). The app's `sidebar` reads the newest
  top-level message of each direct conversation when it is asked (`ChannelRow.last`), so an
  edit or a delete never leaves an old text in the list.
- **Search** first lists the conversations and people whose name matches (going there, or
  writing to them), then the messages. A huddle going on shows as a green *Join* in the header;
  the camera asks before it starts a meeting, which reaches everyone in the conversation.
- **Sign-in** in the system's sign-in sheet (`ASWebAuthenticationSession`, coming back to
  `openbase://openteams/signed-in`); the account stays in the keychain, shared with the share
  extension through a keychain group and readable after the first unlock. *Add workspace* in the
  workspace drawer signs in one more account the same way (`Engine::add_workspace_url`, `add=1`
  so the page asks for another person), so workspaces of a second email sit next to the first,
  as on the Mac and the web.
- **Push straight from OpenBase.one to Apple** (APNs, device kind `apns`, scoped to this app): the
  phone hears only Teams' notifications and its badge counts only those. A tap opens the
  conversation or thread at the message. While the app is in front, the live connection shows new
  messages as an in-app banner instead.
- **Background**: attachments go up in the system's background session (they go on when the app
  is closed). As on the desktop, a file starts uploading the moment it is in the composer; a
  message sent before its files are up shows at once and is posted when they are. Coming back to the front resumes the live connection from where it stopped and sends
  what waits.
- **Share extension**: *Teilen* from any app into a conversation, on the same store (App Group).
- **Appearance**: light, dark or as the system, chosen under *You* and in the menu of the person;
  the choice is set on the app's windows, so UIKit screens and sheets follow. Text follows the
  system's text size, Home included.

## On Android

The Android app has the phone's screens of the iPhone app, drawn with Compose: Home, DMs, Activity
and Search as tabs, the workspaces in the drawer, conversations and threads over them, the
composer with `@` and `/` suggestions, photos and files, formatting (`composer_marks`, drawn by a
`VisualTransformation`, the Markdown marks quieter but not hidden), reactions (a long press on one
shows who gave it) and the actions of a long press, search, profiles, the person's status, channels and members, the assistant (its
own screen, and a sheet beside a conversation), the Slack apps' controls and forms, sharing from
other apps (`ACTION_SEND`), and light, dark or as the system. What differs from the iPhone:

- **Sign-in** in a Custom Tab, coming back to `openbase://openteams/signed-in` (the activity's
  intent filter). The account is kept by the engine's `use_secret_store`: encrypted with an AES key
  of the Android Keystore that never leaves the device (`KeystoreSecrets.kt`). The app is not
  backed up, so neither the account nor the store goes to another device.
- **Push straight from OpenBase.one through Firebase** (device kind `fcm`, `Push.kt`), for the
  Firebase project the build names (`TEAMS_ANDROID_FIREBASE_*`; without it, no push). The
  messages carry data only and the app draws them: a message as a notification of its
  conversation (gone once the conversation is open), a huddle's call with the system's call
  style, on the full screen while locked, with *Answer* (`answer_call`) and *Decline*
  (`decline_call`), taken away when the server says the call ended. While the app is in front the
  live connection shows new messages as a banner and the ring card rings, so pushes show nothing.
- **Huddles and meetings run in the app**, as on the iPhone (`Call.kt`, `ui/CallScreen.kt`): the
  engine is built with `media`, and WebRTC's Java half ships as `app/libs/libwebrtc.jar`. The app
  loads the engine with `System.loadLibrary` before JNA opens it, so WebRTC gets the Java VM
  (`JNI_OnLoad` in `openbase-call`), then hands WebRTC its context (`ContextUtils.initialize`); the
  engine's `build.rs` keeps WebRTC's JNI symbols in the library. The microphone is asked for before
  a huddle starts (also on *Answer* of a pushed call), the camera (CameraX, frames in BGRA to
  `meeting_push_camera`) when it is turned on; `CallService` keeps the microphone while the screen
  is off. The loudspeaker gives way to a headset. No background blur yet.
- **Attachments** upload on the engine's own thread, not in a system background session.

Run it in the emulator with the sample workspace:

```sh
TEAMS_ANDROID_ABIS=arm64-v8a ../android/build.sh android-debug out
adb install -r out/openteams-*-android-debug.apk
adb shell am start -n one.openbase.teams/one.openbase.openteams.MainActivity --ez demo true
```

`../android/build.sh android out` builds the Play Store bundle and an installable APK, signed with
the upload key in `TEAMS_ANDROID_KEYSTORE` (the debug key without one).

The demo tour in the simulator (`screens.sh ios-simulator`) keeps screenshots and writes the time
from start to first frame and the late frames while it scrolls through the open conversation to `tour.txt`.

## Languages

The apps speak English, German, Polish and Norwegian (Bokmål), whichever the system asks for first,
and English otherwise. Each app keeps its words in tables keyed by the English text and looks them
up with `L("…")`, or `L(count: n, "…")` for words that change with a count (`|one`, `|few` for
Polish, `|other`, the form picked by the engine's `plural_form`):

- iOS: `../ios/Shared/<lang>.lproj/Localizable.strings` (app and share extension)
- macOS: `macos/Resources/<lang>.lproj/Localizable.strings`
- Windows: `windows/Strings.resx` (English) and `windows/Strings.<lang>.resx`; `OPENTEAMS_LANGUAGE`
  sets the language for a run
- Android: `../android/app/src/main/res/values-<lang>/strings.xml` (`values/` is English), as
  Android resources with `<plurals>` for counts; `language` in each file is what the engine is
  told

At start each app tells the engine the language it picked (`set_language`); the engine's own
words (dates, names, sections, errors, the assistant) live in `engine/src/lang.rs`. `check-words.py`
checks in CI that every key is in every language with the same places (`%@`, `%1$@`, on Android
`%1$s`). The sample
workspace and its tour stay in German, and so do its screenshots.

## Layout

| Path | What |
|---|---|
| `engine/` | The `openteams-engine` crate: `lib.rs` (the UniFFI surface), `core.rs` (the engine thread, accounts), `space.rs` (one workspace), `conv.rs` (the message window), `history.rs` (back and forward), `view.rs` (what the apps draw), `store.rs` (SQLite), `outbox.rs`, `backend.rs` (the app's routes), `secrets.rs` (the account in the program's secure store, on Android), `demo.rs` (a sample workspace). |
| `macos/` | The macOS app (Swift package). `build.sh` generates `Sources/OpenTeams/Engine/` and the FFI header. |
| `windows/` | The Windows app (`OpenTeams.csproj`). `build.sh` generates `Engine/` with uniffi-bindgen-cs. |
| `../ios/` | The iPhone and iPad app and its share extension (`project.yml` for XcodeGen). Its own `build.sh` generates `Engine/` (the engine as an XCFramework, its Swift bindings) and the Xcode project. |
| `../android/` | The Android app (Gradle, Jetpack Compose). Its own `build.sh` generates `app/src/main/jniLibs/` (the engine per ABI), `app/src/main/java/uniffi/` (its Kotlin bindings) and the licenses in `app/src/main/assets/licenses/`. |
| `brand/` | Icons (`render.sh` draws them from the store icon). |
| `packaging/` | macOS `Info.plist`, Windows installer (WiX v5). |
| `sdk.sh` | Puts the desktop SDK's `openbase-desktop` crate (sign-in, workspaces, the app's routes, updates) beside the engine. |
| `build.sh` | Builds one target into one package, as the desktop build machines call it (`openbase_guide("desktop")`), with the licenses inside. |

The app is called Teams wherever people see it. The desktop program's machine name follows
`desktop.name`: packages `teams-<version>-<target>`, bundle id `one.openbase.teams`, `teams.exe`.
The iPhone and Android files and the build artifacts follow it too (`teams-<build>-ios.ipa`,
`teams-<build>-android.aab`, the artifacts `teams-ios`, `teams-android`, `teams-<target>`).
The iPhone app has the same bundle id, the one its record in App Store Connect was made with, so
its App Group is `group.one.openbase.teams` and its share extension `one.openbase.teams.share`.
So has the Android app (`one.openbase.teams`), a Google Play app of its own; the earlier
`one.openbase.openteams` stays a separate app there, since a Play app's package never changes.
The rest keeps the earlier name, so push and links keep working: the web app's slug
(`openteams`), the data folders and the code's own names (folders, targets, the Kotlin
namespace `one.openbase.openteams`).

## Run it

The engine on any system, with its tests:

```sh
./sdk.sh
cd engine && cargo test
```

The apps, from a build (`build.sh macos-universal out` or `build.sh windows-x64 out`, which also
generates the bindings): `--demo` (or `OPENTEAMS_DEMO=1`) opens a sample workspace without an
account, with a busy channel of 10,000 messages and a colleague who keeps writing.
On the Mac, use *Demo workspace* in the sidebar to pause incoming sample messages or reset the
workspace. Restarting also clears changes. The people and assistant are simulated, and the demo
does not request notification permission. Sample messages use the app language. Channel names
stay the same across languages.
`OPENBASE_ORIGIN=http://localhost:3000` signs in at a local platform instead of openbase.one.

```sh
OPENTEAMS_ENGINE_LIB=$PWD/engine/target/universal swift run --package-path macos OpenTeams --demo
dotnet run --project windows -- --demo
```

The iPhone app: `../ios/build.sh ios-simulator out` builds it for the simulator (and leaves
`../ios/OpenTeams.xcodeproj` to open in Xcode, where the scheme's `--demo` argument can be switched
on). `../ios/build.sh ios out` archives the App Store build for `OPENTEAMS_IOS_TEAM`; the workflow
`openteams-ios.yml` does that on a hosted Mac and uploads it to TestFlight. The App Group
(`group.<bundle>`), the keychain group (`one.openbase.shared`) and push need to be enabled for
the bundle identifier in the Apple developer account, and the team needs at least one registered
device: Xcode signs the archive for development first and only signs for the App Store when it
exports it, and a development profile needs a device (the workflow's `device` input registers
one by its UDID). Both signings use the fixed Apple Development and Apple Distribution certificates
in the workflow's `OPENBASE_IOS_CERT_P12`, so a fresh runner never makes a certificate of its own
(the team would soon reach Apple's limit). OpenBase.one sends pushes with the APNs key
in `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID`.
