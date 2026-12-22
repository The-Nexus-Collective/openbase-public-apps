import AppKit
import SwiftUI

struct ConversationPane: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            if let conv = model.conversation {
                VStack(spacing: 0) {
                    // Another conversation takes the place at once: two lists fading over each
                    // other, each at its own place, read as the messages jumping.
                    MessageList(conv: conv, thread: false)
                        .id(conv.channel)
                    if conv.archived {
                        Text(L("This channel is archived")).foregroundStyle(.secondary).padding()
                    } else if conv.member {
                        Composer(thread: false, placeholder: conv.placeholder, destination: model.destination(conv.channel), kind: conv.kind, typing: conv.typing, lastMine: conv.lastMine, attachments: conv.attachments, commands: conv.commands)
                    } else {
                        JoinBar(channel: conv.channel, title: conv.title)
                    }
                }
                // In the window's toolbar, as Finder shows the folder: the name, the topic under
                // it, and what acts on the conversation at the right.
                .navigationTitle(title(conv))
                .navigationSubtitle(conv.topic)
                .sheet(item: Binding(get: { conv.form }, set: { if $0 == nil, let open = conv.form { model.engine.closeForm(form: open.id) } })) { form in
                    SlackFormSheet(form: form)
                }
            } else {
                ContentUnavailableView(L("No conversation open"), systemImage: "bubble.left.and.bubble.right", description: Text(L("Pick a channel or direct message on the left.")))
            }
        }
        .background(.page)
    }

    private func title(_ conv: ConversationView) -> String {
        switch conv.kind {
        case .channel, .private: return "#\(conv.title)"
        case .direct, .group: return conv.title
        }
    }
}

/// Who is in the open conversation: a toolbar button with their count, and the list under it.
struct MembersButton: View {
    @Environment(AppModel.self) private var model
    let conv: ConversationView
    @State private var peopleShown = false
    @State private var addingPeople = false
    @State private var details = false

    var body: some View {
        if conv.members > 0 {
            Button { peopleShown.toggle() } label: {
                Label {
                    Text("\(conv.members)").monospacedDigit()
                } icon: {
                    Image(systemName: "person.2")
                }
                .labelStyle(.titleAndIcon)
            }
            .help(L("Show %@ members", String(conv.members)))
            .accessibilityLabel(L("Show %@ members", String(conv.members)))
            .popover(isPresented: $peopleShown, arrowEdge: .bottom) {
                HStack {
                    if conv.kind == .channel || conv.kind == .private {
                        Button(L("About")) { peopleShown = false; details = true }
                    }
                    Button(L("Pins")) { showMessages(files: false) }
                    Button(L("Files")) { showMessages(files: true) }
                }
                .padding(.top, 12)
                MemberList(
                    people: conv.people,
                    me: model.account.person?.id,
                    admins: Set(conv.admins),
                    add: conv.canAddPeople ? { peopleShown = false; addingPeople = true } : nil,
                    manage: conv.canManageMembers
                        ? MemberActions(
                            setAdmin: { model.engine.setAdmin(channel: conv.channel, person: $0.id, admin: $1) },
                            remove: conv.canRemoveMembers ? { model.engine.removeMember(channel: conv.channel, person: $0.id) } : nil
                        )
                        : nil
                ) { person in
                    peopleShown = false
                    model.engine.openDirect(people: [person.id])
                }
            }
            .sheet(isPresented: $details) { ChannelDetails(conv: conv) }
            .sheet(isPresented: $addingPeople) { AddPeopleSheet(conv: conv) }
            .onReceive(NotificationCenter.default.publisher(for: .tourAddPeople)) { _ in addingPeople.toggle() }
            .onReceive(NotificationCenter.default.publisher(for: .tourPeople)) { _ in peopleShown.toggle() }
        }
    }

    private func showMessages(files: Bool) {
        peopleShown = false
        model.searchQuery = ""
        model.filters = SearchFilters(channel: conv.channel, files: files, pinned: !files)
        model.searchOpen = true
    }
}

/// A huddle and a meeting in the open conversation.
struct CallButtons: View {
    @Environment(AppModel.self) private var model
    let conv: ConversationView

    var body: some View {
        if conv.canHuddle {
            HuddleButton(people: conv.huddle) { model.meeting.huddle(channel: conv.channel) }
        }
        Button { model.engine.startMeeting() } label: { Label(L("Start meeting"), systemImage: "video") }
            .help(L("Start meeting"))
    }
}

/// The assistant beside the conversation, on and off.
struct AssistantToggle: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let on = model.assistant.place == .beside
        Toggle(isOn: Binding(get: { on }, set: { _ in model.engine.toggleAssistantBeside() })) {
            Label(L("Assistant"), systemImage: "sparkles").labelStyle(.titleAndIcon)
        }
        .toggleStyle(.button)
        .help(on ? L("Close assistant (⌘J)") : L("Ask %@ about this conversation (⌘J)", model.assistant.name))
    }
}

/// The conversation's huddle: headphones to start one, or who is in it and *Join* while it runs.
struct HuddleButton: View {
    let people: [PersonView]
    let action: () -> Void

    var body: some View {
        if people.isEmpty {
            Button(action: action) { Label(L("Start a huddle"), systemImage: "headphones") }
                .help(L("Start a huddle"))
        } else {
            Button(action: action) {
                HStack(spacing: 6) {
                    HStack(spacing: -5) {
                        ForEach(people.prefix(3), id: \.id) { Avatar(person: $0, size: 18) }
                    }
                    if people.count > 3 { Text("+\(people.count - 3)").monospacedDigit() }
                    Image(systemName: "headphones")
                    Text(L("Join"))
                }
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 8)
                .frame(height: 26)
                .background(Color.green, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(L("Join the huddle with %@", people.map(\.name).formatted(.list(type: .and))))
        }
    }
}

/// A quiet button that shows its shape on hover.
struct HeaderButton: ButtonStyle {
    @State private var hover = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(hover ? .primary : .secondary)
            .background(Color.primary.opacity(configuration.isPressed ? 0.12 : hover ? 0.07 : 0), in: RoundedRectangle(cornerRadius: 6))
            .onHover { hover = $0 }
            .animation(.easeOut(duration: 0.12), value: hover)
    }
}

/// What an admin of a channel may do to the other members; `remove` is missing where nobody is
/// removed (a channel everyone in the workspace is a member of).
struct MemberActions {
    let setAdmin: (PersonView, Bool) -> Void
    let remove: ((PersonView) -> Void)?
}

/// Who is in the conversation; a click on someone else opens the direct conversation with them.
/// With `add`, the person may add colleagues to it; with `manage`, they are an admin of it.
struct MemberList: View {
    let people: [PersonView]
    let me: String?
    var admins: Set<String> = []
    var add: (() -> Void)?
    var manage: MemberActions?
    let open: (PersonView) -> Void
    @State private var filter = ""
    @State private var hovered: String?

    private var shown: [PersonView] {
        let f = filter.trimmingCharacters(in: .whitespaces).lowercased()
        return f.isEmpty ? people : people.filter { $0.name.lowercased().contains(f) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(L("Members")).font(.headline)
                Spacer()
                Text("\(people.count)").foregroundStyle(.secondary).monospacedDigit()
            }
            .padding(.horizontal, 14)
            .padding(.top, 12)
            if let add {
                Button(action: add) {
                    Label(L("Add people"), systemImage: "person.badge.plus")
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .contentShape(Rectangle())
                }
                .buttonStyle(HeaderButton())
                .padding(.horizontal, 6)
                .padding(.top, 8)
            }
            if people.count > 8 {
                TextField(L("Filter"), text: $filter)
                    .textFieldStyle(.roundedBorder)
                    .padding(.horizontal, 12)
                    .padding(.top, 8)
            }
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(shown, id: \.id) { person in
                        Button { if person.id != me { open(person) } } label: {
                            HStack(spacing: 10) {
                                Avatar(person: person, size: 26)
                                    .overlay(alignment: .bottomTrailing) { PresenceDot(person: person, size: 9) }
                                Text(person.name).lineLimit(1)
                                StatusEmoji(person: person)
                                if person.id == me { Text(L("you")).foregroundStyle(.secondary) }
                                Spacer()
                                if admins.contains(person.id) { Text(L("Admin")).font(.caption).foregroundStyle(.secondary) }
                                if hovered == person.id && person.id != me {
                                    Image(systemName: "bubble.left").foregroundStyle(.secondary)
                                    if manage != nil { Color.clear.frame(width: 18, height: 1) }
                                }
                            }
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(hovered == person.id ? Color.primary.opacity(0.07) : .clear, in: RoundedRectangle(cornerRadius: 6))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .overlay(alignment: .trailing) {
                            if let manage, hovered == person.id, person.id != me {
                                Menu { menu(person, manage) } label: { Image(systemName: "ellipsis") }
                                    .menuStyle(.borderlessButton)
                                    .menuIndicator(.hidden)
                                    .fixedSize()
                                    .padding(.trailing, 8)
                                    .help(L("More"))
                            }
                        }
                        .contextMenu {
                            if let manage, person.id != me { menu(person, manage) }
                        }
                        .onHover { inside in hovered = inside ? person.id : (hovered == person.id ? nil : hovered) }
                        .help(person.id == me ? "" : L("Direct message to %@", person.name))
                    }
                }
                .padding(6)
            }
            .frame(maxHeight: 360)
        }
        .frame(width: 280)
    }

    @ViewBuilder private func menu(_ person: PersonView, _ manage: MemberActions) -> some View {
        if admins.contains(person.id) {
            Button(L("Remove admin")) { manage.setAdmin(person, false) }
        } else {
            Button(L("Make admin")) { manage.setAdmin(person, true) }
        }
        if let remove = manage.remove {
            Divider()
            Button(L("Remove from channel"), role: .destructive) { remove(person) }
        }
    }
}

/// Someone's picture or name in a message: the pointer resting on it brings up their card, a
/// click opens their whole profile in the column at the right.
struct ProfileLink<Label: View>: View {
    @Environment(AppModel.self) private var model
    /// Whose card and profile, by id.
    let person: String
    /// The message whose picture (or the person whose mention) the tour opens the card from.
    var tour: String?
    @ViewBuilder let label: Label
    @State private var shown = false
    @State private var onLink = false
    @State private var onCard = false
    @State private var wait: Task<Void, Never>?

    var body: some View {
        Button {
            wait?.cancel()
            shown = false
            model.openProfile(person)
        } label: {
            label.underline(onLink).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(
            HoverCard(shown: shown, mark: tour) {
                if let card = model.card, card.person.id == person {
                    ProfileCard(profile: card) { shown = false }
                        .onHover { inside in
                            onCard = inside
                            settle()
                        }
                        .environment(model)
                }
            }
        )
        .onHover { inside in
            onLink = inside
            settle()
        }
        .accessibilityHint(L("Show profile"))
        // A card closed from inside it (Message) goes without the pointer ever leaving it.
        .onChange(of: shown) { _, now in if !now { onCard = false } }
        .onDisappear { wait?.cancel() }
        .onReceive(NotificationCenter.default.publisher(for: .tourProfile)) { note in
            if let tour, note.object as? String == tour { shown = !shown && model.showCard(person) }
        }
    }

    /// The card comes once the pointer has rested on the link and goes a moment after it left
    /// both the link and the card, so the way from one to the other keeps it up.
    private func settle() {
        wait?.cancel()
        let wanted = onLink || onCard
        guard wanted != shown else { return }
        wait = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(wanted ? 500 : 250))
            guard !Task.isCancelled else { return }
            shown = wanted && model.showCard(person)
        }
    }
}

/// A card beside (or above) the view it lies behind, up for as long as `shown` says. SwiftUI's own
/// popover closes on a click anywhere else and keeps that click, so a click on the name under its open
/// card would only close the card; this one leaves every click to the window.
private struct HoverCard<Card: View>: NSViewRepresentable {
    let shown: Bool
    /// Names the view for the tour, which clicks it as the person would.
    let mark: String?
    /// The side of the view the card comes out of.
    var edge: NSRectEdge = .maxX
    @ViewBuilder let card: () -> Card

    final class Coordinator {
        let popover = NSPopover()
        let host = NSHostingController(rootView: AnyView(EmptyView()))

        init() {
            host.sizingOptions = [.preferredContentSize]
            popover.behavior = .applicationDefined
            popover.contentViewController = host
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> NSView { NSView() }

    func updateNSView(_ view: NSView, context: Context) {
        view.identifier = mark.map { NSUserInterfaceItemIdentifier("profile:\($0)") }
        let popover = context.coordinator.popover
        if shown {
            context.coordinator.host.rootView = AnyView(card())
            if !popover.isShown, view.window != nil { popover.show(relativeTo: view.bounds, of: view, preferredEdge: edge) }
        } else if popover.isShown {
            popover.close()
        }
    }

    static func dismantleNSView(_ view: NSView, coordinator: Coordinator) {
        coordinator.popover.close()
    }
}

/// How someone is reachable: the dot and the word for it.
private struct Reachable: View {
    let profile: ProfileView

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(profile.person.online ? Color.green : Color.secondary.opacity(0.5)).frame(width: 9, height: 9)
            Text(profile.availability).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Who someone is at a glance: their picture, how they are reachable, the status they wrote,
/// and the ways to write or huddle with them.
struct ProfileCard: View {
    @Environment(AppModel.self) private var model
    let profile: ProfileView
    let close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Avatar(person: profile.person, size: 96)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(profile.person.name).font(.title3.weight(.semibold)).lineLimit(2)
                    if profile.me { Text(L("you")).foregroundStyle(.secondary) }
                }
                Reachable(profile: profile)
            }
            if !profile.status.isEmpty {
                Text(profile.status).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 8) {
                Button {
                    close()
                    model.engine.openDirect(people: [profile.person.id])
                } label: {
                    Label(L("Message"), systemImage: "bubble.left").frame(maxWidth: .infinity)
                }
                if !profile.me {
                    Button {
                        close()
                        model.meeting.huddle(with: profile.person.id)
                    } label: {
                        Label(L("Huddle"), systemImage: "headphones").frame(maxWidth: .infinity)
                    }
                    .help(L("Start a huddle with %@", profile.person.name))
                }
            }
            .controlSize(.large)
        }
        .padding(16)
        .frame(width: 240, alignment: .leading)
        .animation(.easeOut(duration: 0.2), value: profile)
    }
}

/// Someone's whole profile in the column at the right, where a thread would be: what the card
/// shows, larger, their role in the workspace, and the ways to write or huddle with them. Its content keeps one width and its place at
/// the top left, so nothing in it wraps or travels while the column is made wider or narrower.
struct ProfilePane: View {
    @Environment(AppModel.self) private var model
    let profile: ProfileView

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(L("Profile")).font(.headline)
                Spacer()
                Button { model.closeProfile() } label: { Image(systemName: "xmark") }
                    .buttonStyle(.borderless)
                    .help(L("Close profile (Esc)"))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Avatar(person: profile.person, size: 160)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text(profile.person.name).font(.title2.weight(.semibold)).textSelection(.enabled)
                            if profile.me { Text(L("you")).foregroundStyle(.secondary) }
                        }
                        if !profile.role.isEmpty { Text(profile.role).foregroundStyle(.secondary) }
                    }
                    Reachable(profile: profile)
                    if !profile.status.isEmpty {
                        Text(profile.status).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    }
                    HStack(spacing: 8) {
                        Button { model.engine.openDirect(people: [profile.person.id]) } label: {
                            Label(L("Message"), systemImage: "bubble.left").frame(maxWidth: .infinity)
                        }
                        if !profile.me {
                            Button { model.meeting.huddle(with: profile.person.id) } label: {
                                Label(L("Huddle"), systemImage: "headphones").frame(maxWidth: .infinity)
                            }
                            .help(L("Start a huddle with %@", profile.person.name))
                        }
                    }
                    .controlSize(.large)
                    if !profile.me {
                        if profile.blocked {
                            Text(L("Blocked: you don't see their messages and get no notifications from them."))
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        Button(profile.blocked ? L("Unblock") : L("Block"), role: profile.blocked ? nil : .destructive) {
                            model.engine.block(person: profile.person.id, blocked: !profile.blocked)
                        }
                    }
                }
                .frame(width: 288, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .background(.page)
        .transaction { $0.animation = nil }
    }
}

struct JoinBar: View {
    @Environment(AppModel.self) private var model
    let channel: String
    let title: String

    var body: some View {
        HStack {
            Text(L("You are reading #%@.", title)).foregroundStyle(.secondary)
            Spacer()
            Button(L("Join")) { model.engine.join(channel: channel) }.buttonStyle(.borderedProminent)
        }
        .padding(14)
        .background(.bar)
    }
}

struct ThreadPane: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let thread = model.thread {
            VStack(spacing: 0) {
                // Another thread starts over at its own top, not at the place the last one left.
                MessageList(conv: thread, thread: true)
                    .id(thread.thread)
                    .modifier(TopBar {
                        HStack {
                            VStack(alignment: .leading, spacing: 1) {
                                Text(L("Thread")).font(.headline)
                                Text(thread.topic).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button { model.engine.closeThread() } label: { Image(systemName: "xmark") }
                                .buttonStyle(.borderless)
                                .help(L("Close thread (Esc)"))
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                    })
                if !thread.archived {
                    Composer(thread: true, placeholder: thread.placeholder, destination: model.destination(thread.channel, parent: thread.thread), target: thread.topic, kind: thread.kind, typing: thread.typing, lastMine: thread.lastMine, attachments: thread.attachments, commands: thread.commands)
                        .id(model.destination(thread.channel, parent: thread.thread))
                }
            }
            .background(.page)
        } else {
            Color.clear
        }
    }
}

/// The messages of a conversation, newest at the bottom. It stays at the bottom while new ones
/// arrive, keeps the message in view in place while older ones are paged in above, and jumps
/// where the engine asks (a search hit, the newest after sending).
struct MessageList: View {
    @Environment(AppModel.self) private var model
    let conv: ConversationView
    let thread: Bool
    @State private var atBottom: Bool
    @State private var position: String?
    @State private var applied: UInt64 = 0
    /// The newest message seen at the bottom; what arrived after it while scrolled up is new.
    @State private var seen: String?
    @State private var stick: Bool
    @State private var settling: Task<Void, Never>?
    /// A thread opens at its top, so the jumps to the newest that come with opening it (the first
    /// look, the first page from the server) leave it there; later ones (after sending) move it.
    @State private var opening = true
    @State private var rebuilt = 0

    init(conv: ConversationView, thread: Bool) {
        self.conv = conv
        self.thread = thread
        _atBottom = State(initialValue: !thread)
        _stick = State(initialValue: !thread)
    }

    private var unseen: Int {
        guard let seen, let i = conv.messages.lastIndex(where: { $0.key == seen }) else { return 0 }
        return conv.messages[(i + 1)...].filter { !$0.mine && !$0.notice }.count
    }

    private var loading: Bool { !conv.fresh && conv.messages.isEmpty && conv.root == nil }

    var body: some View {
        // The list a marker belongs to: the one a rebuild replaced may say it left after the new
        // one said it arrived, and must not take the bottom away from it.
        let generation = rebuilt
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if conv.hasOlder {
                        ProgressView()
                            .controlSize(.small)
                            .frame(maxWidth: .infinity)
                            .padding(12)
                            .onAppear { model.engine.loadOlder(thread: thread) }
                    } else if loading {
                        SkeletonRows().transition(.opacity)
                    } else if !thread {
                        ConversationStart(conv: conv)
                    }
                    if thread, let root = conv.root {
                        MessageRow(message: root, thread: thread, isRoot: true)
                            .equatable()
                        ThreadDivider(count: conv.messages.count)
                    }
                    ForEach(conv.messages, id: \.key) { message in
                        MessageRow(message: message, thread: thread, isRoot: false)
                            .equatable()
                            .id(message.key)
                            .transition(Motion.rise)
                    }
                    if conv.hasNewer {
                        ProgressView()
                            .controlSize(.small)
                            .frame(maxWidth: .infinity)
                            .padding(12)
                            .onAppear { model.engine.loadNewer(thread: thread) }
                    }
                    // It reaches the end of the list, so a scroll to it ends where the person's
                    // own scrolling does, and the one that comes with following moves nothing.
                    // In a ForEach the lazy list knows it before laying it out: a single view
                    // is found only once laid out, so after rows that grew below the view (files
                    // and pictures arriving for the messages kept on the computer) every scroll
                    // to it moved nothing and the list stayed above the newest message.
                    ForEach(["bottom"], id: \.self) { _ in
                        Color.clear
                            .frame(height: 12)
                            .onAppear { setBottom(true) }
                            .onDisappear { if generation == rebuilt { setBottom(false) } }
                    }
                }
                .scrollTargetLayout()
            }
            .id(rebuilt)
            // While it follows the newest message the list holds its bottom, so a row that grows or
            // a narrower column (a thread opens) moves what is above; while the person reads
            // further up it holds the top, so older messages paged in above move nothing in view.
            .scrollPosition(id: $position, anchor: stick ? .bottom : .top)
            .defaultScrollAnchor(thread && rebuilt == 0 ? .top : .bottom)
            .modifier(FollowsPerson { setStick($0, moving: false) })
            .modifier(KeepsBottom(on: stick && !conv.hasNewer))
            .animation(.snappy(duration: 0.22), value: conv.messages.last?.key)
            .animation(.easeOut(duration: 0.2), value: loading)
            // Only the changes above move the rows. Anything else that comes with an animation
            // (a change of width, of what is around the list) lays them out at once, else every
            // row re-wraps in motion, fades its text and pulls the list off its place.
            .transaction { $0.animation = nil }
            .onChange(of: conv.scroll) { _, target in jump(proxy, target) }
            .onChange(of: conv.messages.last?.key) { _, last in
                if (atBottom || stick) && !conv.hasNewer {
                    seen = last
                    withAnimation(.snappy(duration: 0.22)) { proxy.scrollTo("bottom", anchor: .bottom) }
                } else if seen == nil {
                    seen = last
                }
            }
            // Rows that grow (files, previews, reactions), a narrower column (a thread opens) or a
            // lower one (the composer grows with a draft) push the bottom out of view before the
            // marker below can tell; the list follows it here.
            .onChange(of: conv.messages) { _, _ in follow(proxy) }
            .background(GeometryReader { g in Color.clear.onChange(of: g.size) { _, _ in follow(proxy) } })
            .onAppear {
                seen = conv.messages.last?.key
                jump(proxy, conv.scroll)
            }
            .overlay(alignment: .bottom) {
                if !atBottom || conv.hasNewer {
                    Button {
                        model.engine.showNewest(thread: thread)
                        setStick(true)
                        position = "bottom"
                        // A lazy list scrolled into an empty region after its rows were replaced
                        // does not come back with scrollTo; a fresh one opens at its bottom.
                        rebuilt += 1
                    } label: {
                        NewerPill(unseen: unseen)
                    }
                    .buttonStyle(Springy())
                    .padding(.bottom, 12)
                    .help(L("Jump to the newest messages"))
                    .transition(Motion.reduced ? .opacity : .move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(.snappy(duration: 0.2), value: atBottom)
            .animation(.snappy(duration: 0.2), value: unseen)
        }
    }

    private func follow(_ proxy: ScrollViewProxy) {
        guard stick && !conv.hasNewer else { return }
        proxy.scrollTo("bottom", anchor: .bottom)
        // Lazy rows settle their height a frame or two after they appear; scroll again once they
        // have. A newer call starts over, so a stream of changes ends in one settling, not in late
        // moves left over from each of them.
        settling?.cancel()
        settling = Task { @MainActor in
            for wait in [80, 170, 350] {
                try? await Task.sleep(for: .milliseconds(wait))
                if Task.isCancelled { return }
                proxy.scrollTo("bottom", anchor: .bottom)
            }
        }
    }

    /// What the scroll position holds changes in the same update as the side it is held at: the
    /// place at the bottom, or, from the next scroll on, the message at the top (none until then).
    /// The position names the message at the side held so far; with the other side it would move
    /// that message there, almost a screen away. Where the person let go near the bottom, the list
    /// stays where they left it (`moving: false`).
    private func setStick(_ value: Bool, moving: Bool = true) {
        guard stick != value else { return }
        stick = value
        position = value && moving ? "bottom" : nil
    }

    private func setBottom(_ value: Bool) {
        atBottom = value
        if value { seen = conv.messages.last?.key }
        // From macOS 15 only the person's scrolling decides: the lazy list lays the marker out a
        // little before it scrolls into view, so it would take the bottom while the person is still
        // scrolling toward it.
        if !FollowsPerson.available { setStick(value) }
        // The list another conversation replaced says it left after the new one said it arrived;
        // the engine would take that for the conversation open now and stop marking it read.
        if shown { model.engine.setAtBottom(thread: thread, atBottom: value) }
    }

    /// Whether the engine still has this list's conversation open, not one that replaced it.
    private var shown: Bool {
        thread ? model.thread?.thread == conv.thread : model.conversation?.channel == conv.channel
    }

    private func jump(_ proxy: ScrollViewProxy, _ target: ScrollTarget) {
        guard target.serial != applied else { return }
        applied = target.serial
        if thread && target.message == nil && opening {
            opening = !conv.fresh
            return
        }
        opening = false
        DispatchQueue.main.async {
            if let id = target.message {
                let key = conv.messages.first { $0.id == id }?.key ?? id
                setStick(false)
                withAnimation(.snappy) { proxy.scrollTo(key, anchor: .center) }
            } else {
                setStick(true)
                // The conversation opens at its newest message already; a scroll on top of that
                // lands by estimated row heights and moves it away again.
                if thread || !atBottom { proxy.scrollTo("bottom", anchor: .bottom) }
            }
        }
    }
}

/// Back to the newest messages; it says how many arrived while the person read further up.
struct NewerPill: View {
    let unseen: Int

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "arrow.down").font(.system(size: 11, weight: .bold))
            if unseen > 0 {
                Text(L(count: Int(unseen), "%@ new messages"))
                    .contentTransition(.numericText())
                    .transition(.opacity)
            }
        }
        .font(.system(size: 12, weight: .semibold))
        .foregroundStyle(unseen > 0 ? Color.white : Color.primary)
        .padding(.horizontal, unseen > 0 ? 14 : 10)
        .frame(height: 30)
        .background {
            if unseen > 0 { Capsule().fill(Color.accentColor) } else { Capsule().fill(.regularMaterial) }
        }
        .overlay(Capsule().strokeBorder(.separator.opacity(unseen > 0 ? 0 : 1)))
        .shadow(color: .black.opacity(0.14), radius: 8, y: 3)
    }
}

struct ConversationStart: View {
    let conv: ConversationView

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(conv.kind == .direct || conv.kind == .group ? conv.title : "#\(conv.title)")
                .font(.title.weight(.bold))
            Text(conv.kind == .direct || conv.kind == .group
                ? L("This is the beginning of your direct messages.")
                : L("This is the beginning of %1$@. %2$@", "#" + conv.title, conv.topic))
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 20)
        .padding(.top, 28)
        .padding(.bottom, 12)
    }
}

struct ThreadDivider: View {
    let count: Int

    var body: some View {
        HStack(spacing: 8) {
            Text(L(count: Int(count), "%@ replies")).font(.caption).foregroundStyle(.secondary)
            VStack { Divider() }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }
}

struct DayDivider: View {
    let label: String

    var body: some View {
        HStack(spacing: 10) {
            VStack { Divider() }
            Text(label)
                .font(.caption.weight(.semibold))
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(.page, in: Capsule())
                .overlay(Capsule().strokeBorder(.separator))
            VStack { Divider() }
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 6)
    }
}

struct UnreadDivider: View {
    var body: some View {
        HStack(spacing: 8) {
            Rectangle().fill(Color.red.opacity(0.7)).frame(height: 1)
            Text(L("New")).font(.caption.weight(.bold)).foregroundStyle(.red)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
    }
}

struct MessageRow: View, Equatable {
    @Environment(AppModel.self) private var model
    let message: MessageView
    let thread: Bool
    let isRoot: Bool
    /// In Threads or Saved, where the viewer has no conversation to step through.
    var listed = false
    @State private var hover = false
    @State private var picking = false

    private var editing: Bool { model.editing == message.id }

    static func == (a: MessageRow, b: MessageRow) -> Bool {
        a.message == b.message && a.thread == b.thread && a.isRoot == b.isRoot
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let day = message.day { DayDivider(label: day) }
            if message.unreadAbove { UnreadDivider() }
            row
        }
    }

    private var row: some View {
        HStack(alignment: .top, spacing: 10) {
            if message.compact {
                Text(message.time)
                    .font(.system(size: 10))
                    .monospacedDigit()
                    .foregroundStyle(.tertiary)
                    .frame(width: 36, alignment: .trailing)
                    .padding(.top, 3)
                    .opacity(hover ? 1 : 0)
            } else if message.notice {
                // A notice names who did it in its own words ("Ben started a huddle"): a small
                // picture, no name above it to say the same twice.
                Avatar(person: message.author, size: 20)
                    .frame(width: 36, alignment: .trailing)
            } else if message.bot == nil {
                ProfileLink(person: message.author.id, tour: message.id) { Avatar(person: message.author, size: 36) }
            } else {
                AppAvatar(name: message.bot ?? "", size: 36)
            }
            VStack(alignment: .leading, spacing: 4) {
                if !message.compact && !message.notice { header }
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 16)
        .padding(.top, message.compact ? 2 : 8)
        .padding(.bottom, 2)
        .background(background)
        .overlay(alignment: .topTrailing) {
            // The emoji picker hangs from the toolbar: it stays while the picker is open, else the
            // way of the pointer into the picker leaves the row and takes the picker with it.
            if (hover || picking) && !editing && !message.deleted && !message.pending && !message.onlyMe {
                Toolbar(message: message, thread: thread, isRoot: isRoot, edit: { model.editingThread = thread; model.editing = message.id }, picking: $picking)
                    .offset(x: -16, y: -14)
                    .transition(Motion.pop(0.96, anchor: .topTrailing))
            }
        }
        .animation(hover ? .easeOut(duration: 0.14).delay(0.05) : .easeOut(duration: 0.1), value: hover)
        .onHover { hover = $0 }
        .opacity(sending ? 0.55 : 1)
        .animation(.easeOut(duration: 0.3), value: sending)
        .help(message.when)
    }

    private var sending: Bool {
        switch message.delivery {
        case .sending, .waiting: return true
        case .delivered, .failed: return false
        }
    }

    private var failed: Bool {
        if case .failed = message.delivery { return true }
        return false
    }

    private var background: some View {
        Group {
            if failed { Color.red.opacity(0.07) }
            else if message.marked { Color.yellow.opacity(0.18) }
            else if hover { Color.primary.opacity(0.04) }
            else { Color.clear }
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if let bot = message.bot {
                Text(bot).font(.system(size: 13, weight: .semibold))
            } else {
                ProfileLink(person: message.author.id) { Text(message.author.name).font(.system(size: 13, weight: .semibold)) }
                StatusEmoji(person: message.author)
            }
            if message.bot != nil {
                Text(L("App")).font(.caption2.weight(.semibold)).padding(.horizontal, 4).background(.quaternary, in: RoundedRectangle(cornerRadius: 3))
            }
            Text(message.time).font(.caption).foregroundStyle(.secondary).monospacedDigit()
            if message.pinned { Image(systemName: "pin.fill").font(.caption2).foregroundStyle(.orange) }
            if message.saved { Image(systemName: "bookmark.fill").font(.caption2).foregroundStyle(.tint).help(L("Saved")).accessibilityLabel(L("Saved")) }
        }
    }

    @ViewBuilder private var content: some View {
        if editing {
            EditBox(text: markup(spans: message.spans), save: { new in
                if new != markup(spans: message.spans) { model.engine.edit(message: message.id, text: new) }
                model.editing = nil
            }, cancel: { model.editing = nil })
        } else if message.deleted {
            Text(L("This message was deleted.")).italic().foregroundStyle(.secondary)
        } else {
            HStack(alignment: .lastTextBaseline, spacing: 4) {
                RichText(spans: message.spans)
                    .foregroundStyle(message.notice ? .secondary : .primary)
                if message.edited { Text(L("(edited)")).font(.caption).foregroundStyle(.tertiary) }
                if message.notice { Text(message.time).font(.caption).foregroundStyle(.tertiary).monospacedDigit() }
            }
        }
        if let reference = message.meeting {
            Button {
                model.engine.openMeeting(workspace: nil, meeting: reference, link: message.meetingUrl, title: model.conversation?.title ?? L("Meeting"))
            } label: { Label(L("Join"), systemImage: "video.fill") }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
        } else if let url = message.meetingUrl, let link = URL(string: url) {
            Link(destination: link) { Label(L("Join"), systemImage: "video.fill") }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
        }
        ForEach(message.files, id: \.id) { file in
            FileCard(file: file) {
                if file.image && file.preview != nil && !listed {
                    model.viewing = ImageViewing(file: file.id, thread: thread)
                } else {
                    model.engine.openFile(id: file.id, name: file.name)
                }
            }
        }
        ForEach(message.links, id: \.url) { link in LinkCard(link: link) }
        if !message.controls.isEmpty { SlackControls(message: message) }
        if message.onlyMe { OnlyYou(message: message) }
        if !message.reactions.isEmpty { Reactions(message: message) }
        if message.replies > 0 && !thread {
            Button { model.engine.openThread(message: message.id) } label: {
                HStack(spacing: 6) {
                    ForEach(message.repliers.prefix(3), id: \.id) { p in Avatar(person: p, size: 18) }
                    Text(L(count: Int(message.replies), "%@ replies"))
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                    if let last = message.lastReply { Text(last).font(.caption).foregroundStyle(.secondary) }
                }
                .padding(.vertical, 3)
                .padding(.trailing, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(L("Open thread"))
            .padding(.top, 2)
        }
        if let echo = message.echoOf, !thread {
            Button(L("View in thread")) { model.engine.openThread(message: echo) }
                .buttonStyle(.link)
                .font(.caption)
        }
        delivery
    }

    @ViewBuilder private var delivery: some View {
        switch message.delivery {
        case .delivered, .sending: EmptyView()
        case .waiting:
            Label(L("Sends as soon as you are connected"), systemImage: "clock").font(.caption).foregroundStyle(.secondary)
        case .failed(let reason):
            HStack(spacing: 8) {
                Label(reason, systemImage: "exclamationmark.circle.fill").foregroundStyle(.red)
                Button(L("Send again")) { model.engine.retry(key: message.id) }.buttonStyle(.link)
                Button(L("Discard")) { model.engine.discard(key: message.id) }.buttonStyle(.link)
            }
            .font(.caption)
        }
    }
}

struct Toolbar: View {
    @Environment(AppModel.self) private var model
    let message: MessageView
    let thread: Bool
    let isRoot: Bool
    let edit: () -> Void
    @Binding var picking: Bool
    @Environment(\.colorScheme) private var scheme
    @State private var overMore = false

    var body: some View {
        HStack(spacing: 0) {
            ForEach(quickReactions().prefix(3), id: \.self) { emoji in
                ToolButton(help: L("React with %@", emoji)) { Text(emoji) } action: {
                    model.engine.react(message: message.id, emoji: emoji)
                }
            }
            ToolButton(help: L("Add reaction")) { Image(systemName: smileySymbol(scheme)) } action: { picking = true }
                .popover(isPresented: $picking, arrowEdge: .top) {
                    EmojiPicker { emoji in
                        model.engine.react(message: message.id, emoji: emoji)
                        picking = false
                    }
                }
            if !thread {
                ToolButton(help: L("Reply in thread")) { Image(systemName: "bubble.left") } action: {
                    model.engine.openThread(message: message.id)
                }
            }
            ToolButton(help: message.saved ? L("Remove from saved") : L("Save for later")) { Image(systemName: message.saved ? "bookmark.fill" : "bookmark") } action: {
                model.engine.save(message: message.id, saved: !message.saved)
            }
            Menu {
                Button(L("Copy text")) {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(message.spans.map(\.text).joined(), forType: .string)
                }
                Button(message.saved ? L("Remove from saved") : L("Save for later")) { model.engine.save(message: message.id, saved: !message.saved) }
                Button(message.pinned ? L("Unpin") : L("Pin")) { model.engine.pin(message: message.id, pinned: !message.pinned) }
                if model.assistant.available && !message.notice {
                    Button(L("Ask %@ about it", model.assistant.name)) { model.engine.askAssistantAbout(message: message.id) }
                }
                if message.mine && !message.notice {
                    Divider()
                    Button(L("Edit"), action: edit)
                    Button(L("Delete"), role: .destructive) { model.engine.delete(message: message.id) }
                }
                if !message.mine && !message.notice && message.bot == nil {
                    Divider()
                    Button(L("Report"), role: .destructive) { report(message.id, engine: model.engine) }
                }
            } label: {
                ToolLabel(hover: overMore) { Image(systemName: "ellipsis") }
            }
            // A plain button draws the label as it is; the borderless menu drew its own, smaller and bolder dots.
            .menuStyle(.button)
            .buttonStyle(.plain)
            .menuIndicator(.hidden)
            .fixedSize()
            .onHover { overMore = $0 }
        }
        .padding(2)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(.separator))
        .shadow(color: .black.opacity(0.1), radius: 4, y: 1)
    }
}

/// Asks for an optional reason, then reports the message to the workspace admins.
@MainActor
func report(_ message: String, engine: Engine) {
    let alert = NSAlert()
    alert.messageText = L("Report message?")
    alert.informativeText = L("Your workspace's admins see the message, who wrote it and your reason. The person who wrote it is not told.")
    let reason = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    reason.placeholderString = L("Reason (optional)")
    alert.accessoryView = reason
    alert.addButton(withTitle: L("Report")).hasDestructiveAction = true
    alert.addButton(withTitle: L("Cancel"))
    alert.window.initialFirstResponder = reason
    if alert.runModal() == .alertFirstButtonReturn {
        engine.report(message: message, reason: reason.stringValue)
    }
}

struct ToolButton<Label: View>: View {
    let help: String
    @ViewBuilder let label: () -> Label
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) { ToolLabel(hover: hover, label: label) }
            .buttonStyle(.plain)
            .onHover { hover = $0 }
            .help(help)
    }
}

/// How one action of the message toolbar is drawn: the emoji in colour, every symbol as an outline
/// of one size and weight, grey until the pointer is over it.
struct ToolLabel<Label: View>: View {
    let hover: Bool
    @ViewBuilder let label: () -> Label

    var body: some View {
        label()
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(hover ? .primary : .secondary)
            .frame(width: 28, height: 26)
            .background(hover ? Color.primary.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
    }
}

/// The smiley as an outline. In the dark the system draws `face.smiling` filled and its inverse as
/// the outline, so next to the other outlined symbols the name follows the colour scheme.
func smileySymbol(_ scheme: ColorScheme) -> String {
    scheme == .dark ? "face.smiling.inverse" : "face.smiling"
}

struct Reactions: View {
    let message: MessageView

    var body: some View {
        FlowLayout(spacing: 4) {
            ForEach(message.reactions, id: \.emoji) { r in
                ReactionChip(message: message.id, reaction: r)
                    .transition(Motion.pop(0.6))
            }
        }
        .animation(.snappy(duration: 0.18), value: message.reactions)
        .padding(.top, 2)
    }
}

/// One reaction under a message: a click adds or takes back the own one, the pointer resting on
/// it shows who gave it, as in Slack. A card and not a tooltip: the reaction's tooltip never came
/// up under the row's own (its date), and a tooltip comes only after a long wait.
private struct ReactionChip: View {
    @Environment(AppModel.self) private var model
    let message: String
    let reaction: ReactionView
    @State private var shown = false
    @State private var wait: Task<Void, Never>?

    var body: some View {
        Button { model.engine.react(message: message, emoji: reaction.emoji) } label: {
            HStack(spacing: 4) {
                Text(reaction.emoji)
                Text("\(reaction.count)").font(.caption.weight(.semibold)).monospacedDigit().contentTransition(.numericText())
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(reaction.mine ? Color.accentColor.opacity(0.16) : Color.primary.opacity(0.05), in: Capsule())
            .overlay(Capsule().strokeBorder(reaction.mine ? Color.accentColor.opacity(0.7) : Color.clear))
        }
        .buttonStyle(Springy())
        .background(HoverCard(shown: shown, mark: nil, edge: .maxY) { Reacted(reaction: reaction) })
        .onHover { inside in
            wait?.cancel()
            guard inside else {
                shown = false
                return
            }
            wait = Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(250))
                if !Task.isCancelled { shown = true }
            }
        }
        .onDisappear { wait?.cancel() }
        .accessibilityValue(reaction.people)
        .onReceive(NotificationCenter.default.publisher(for: .tourReaction)) { note in
            if note.object as? String == "\(message) \(reaction.emoji)" { shown.toggle() }
        }
    }
}

/// Who gave a reaction: the reaction large, the names under it.
private struct Reacted: View {
    let reaction: ReactionView

    var body: some View {
        VStack(spacing: 6) {
            // A reaction may be a few words; only a single emoji is drawn large.
            Text(reaction.emoji)
                .font(reaction.emoji.count == 1 ? .system(size: 34) : .system(size: 15, weight: .semibold))
            Text(reaction.people)
                .font(.callout)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 240)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}

/// Shrinks a little while pressed and springs back, so a click is felt.
struct Springy: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !Motion.reduced ? 0.88 : 1)
            .animation(.spring(response: 0.22, dampingFraction: 0.55), value: configuration.isPressed)
    }
}

/// An attachment of a message: clicking it opens it; Save, on the card and in its menu, asks
/// where to put it.
struct FileCard: View {
    @Environment(AppModel.self) private var model
    let file: FileView
    let open: () -> Void

    var body: some View {
        Group {
            if file.image {
                Button(action: open) { ImagePreview(image: file.preview.flatMap(Previews.image), name: file.name) }
                    .buttonStyle(.plain)
                    .help(file.name)
            } else {
                card
            }
        }
        .contextMenu {
            Button(L("Open")) { model.engine.openFile(id: file.id, name: file.name) }
            Button(L("Save")) { save() }
        }
    }

    private var card: some View {
        HStack(spacing: 4) {
            Button(action: open) {
                HStack(spacing: 10) {
                    Image(systemName: file.contentType.hasPrefix("image/") ? "photo" : "doc.text")
                        .font(.title2)
                        .foregroundStyle(Color.accentColor)
                        .frame(width: 36, height: 36)
                        .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(file.name).fontWeight(.medium).lineLimit(1)
                        Text(file.size).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(L("Open"))
            Button(action: save) {
                Image(systemName: "arrow.down.to.line")
                    .font(.body.weight(.medium))
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .help(L("Save"))
            .accessibilityLabel(L("Save"))
        }
        .padding(8)
        .frame(maxWidth: 360, alignment: .leading)
        .background(.background.secondary, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.separator))
    }

    private func save() {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = file.name
        panel.begin { [engine = model.engine, id = file.id] answer in
            guard answer == .OK, let to = panel.url else { return }
            engine.saveFile(id: id, to: to.path)
        }
    }
}

/// The images of the conversation, read from disk once.
@MainActor
enum Previews {
    private static let cache = NSCache<NSString, NSImage>()

    static func image(_ path: String) -> NSImage? {
        if let hit = cache.object(forKey: path as NSString) { return hit }
        guard let image = NSImage(contentsOfFile: path) else { return nil }
        cache.setObject(image, forKey: path as NSString)
        return image
    }
}

/// An image in its own shape, within 360 points each way and never larger than it is; until it is
/// here a 16:10 frame holds its place. Very long or very wide images are cut to 1:4 or 4:1.
struct ImagePreview: View {
    let image: NSImage?
    let name: String
    @State private var hover = false

    private static let most: CGFloat = 360

    /// The size it is drawn at, at most; a narrower column shrinks it in the same shape.
    private var size: CGSize {
        guard let image, image.size.width > 0, image.size.height > 0 else { return CGSize(width: Self.most, height: 225) }
        let ratio = min(max(image.size.width / image.size.height, 0.25), 4)
        let width = min(image.size.width, Self.most, Self.most * ratio)
        return CGSize(width: width, height: width / ratio)
    }

    var body: some View {
        // The frame decides the size; the image only fills it, so a wide image never widens the row.
        Rectangle()
            .fill(.quaternary.opacity(0.5))
            .overlay {
                if let image {
                    Image(nsImage: image)
                        .resizable()
                        .interpolation(.high)
                        .scaledToFill()
                        .transition(.opacity)
                } else {
                    ProgressView().controlSize(.small)
                }
            }
        .aspectRatio(size.width / size.height, contentMode: .fit)
        .frame(maxWidth: size.width, maxHeight: size.height)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(.separator))
        .brightness(hover ? -0.04 : 0)
        .shadow(color: .black.opacity(hover ? 0.12 : 0), radius: 8, y: 3)
        .animation(.easeOut(duration: 0.22), value: image != nil)
        .animation(.easeOut(duration: 0.12), value: hover)
        .onHover { hover = $0 }
        .help(name)
    }
}

struct LinkCard: View {
    let link: LinkView

    var body: some View {
        Button {
            if let url = URL(string: link.url) { NSWorkspace.shared.open(url) }
        } label: {
            HStack(spacing: 0) {
                Rectangle().fill(Color.accentColor.opacity(0.6)).frame(width: 3)
                VStack(alignment: .leading, spacing: 2) {
                    if !link.site.isEmpty { Text(link.site).font(.caption).foregroundStyle(.secondary) }
                    Text(link.title).fontWeight(.semibold).foregroundStyle(Color.accentColor).lineLimit(2)
                    if !link.description.isEmpty { Text(link.description).font(.callout).foregroundStyle(.secondary).lineLimit(3) }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
            }
            .frame(maxWidth: 480, alignment: .leading)
        }
        .buttonStyle(.plain)
    }
}

/// Changing a sent message, in the composer's editor: formatting and mentions show as they will
/// look, not as the Markdown that carries them.
struct EditBox: View {
    @State var text: String
    let save: (String) -> Void
    let cancel: () -> Void
    @State private var height: CGFloat = 20
    @State private var focused = false
    @State private var editor = EditorHandle()

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            ComposerEditor(
                text: $text, height: $height, focused: $focused, placeholder: "", handle: editor,
                key: { key in
                    switch key {
                    case .send(newline: false): save(text)
                    case .escape: cancel()
                    default: return false
                    }
                    return true
                },
                upload: {}, files: { _ in }
            )
            .frame(height: height)
            .padding(8)
            .background(.page, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.accentColor))
            HStack {
                Button(L("Cancel"), action: cancel)
                Button(L("Save")) { save(text) }.buttonStyle(.borderedProminent)
            }
            .controlSize(.small)
        }
        .onAppear { editor.focus() }
    }
}

/// A message's text from the engine's styled runs; code blocks stand apart in boxes.
struct RichText: View {
    let spans: [Span]

    private enum Block {
        case text([Span])
        case code(String)
    }

    var body: some View {
        let blocks = Self.blocks(spans)
        if blocks.count == 1, case .text(let runs) = blocks[0] {
            paragraph(runs)
        } else {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(blocks.indices, id: \.self) { index in
                    switch blocks[index] {
                    case .text(let runs): paragraph(runs)
                    case .code(let code): CodeBox(code: code)
                    }
                }
            }
        }
    }

    private func paragraph(_ runs: [Span]) -> some View {
        Paragraph(pieces: Self.pieces(runs))
    }

    private static func blocks(_ spans: [Span]) -> [Block] {
        var out: [Block] = []
        var runs: [Span] = []
        for span in spans {
            if span.kind == .codeBlock {
                while runs.last?.kind == .break { runs.removeLast() }
                if !runs.isEmpty { out.append(.text(runs)) }
                runs = []
                out.append(.code(span.text))
            } else if span.kind == .break, runs.isEmpty, case .code = out.last {
                continue
            } else {
                runs.append(span)
            }
        }
        if !runs.isEmpty || out.isEmpty { out.append(.text(runs)) }
        return out
    }

    /// A paragraph's styled text, cut where a mention of someone or a link starts and ends so
    /// each can lead to whom or where it points.
    struct Piece {
        var text = AttributedString()
        var person: String?
        var link: URL?
    }

    private static func pieces(_ spans: [Span]) -> [Piece] {
        var out = [Piece()]
        var quoted = false
        for span in spans {
            var part = AttributedString(span.kind == .break ? "\n" : span.text)
            switch span.kind {
            case .text:
                if quoted { part.foregroundColor = Color.secondary }
            case .break:
                quoted = false
            case .bold: part.font = .body.bold()
            case .italic: part.font = .body.italic()
            case .strike: part.strikethroughStyle = .single
            case .code, .codeBlock:
                part.font = .system(.body, design: .monospaced)
                part.backgroundColor = Color.primary.opacity(0.07)
                part.foregroundColor = Color.pink
            case .quote:
                quoted = true
                part = AttributedString("▍ ")
                part.foregroundColor = Color.secondary.opacity(0.6)
            case .bullet:
                part = AttributedString("  •  ")
                part.foregroundColor = Color.secondary
            case .mention:
                part.foregroundColor = Color.accentColor
                part.backgroundColor = Color.accentColor.opacity(0.12)
                part.font = .body.weight(.medium)
            case .mentionMe, .everyone:
                part.foregroundColor = Color.orange
                part.backgroundColor = Color.yellow.opacity(0.3)
                part.font = .body.weight(.semibold)
            case .link:
                part.foregroundColor = Color(nsColor: .linkColor)
            case .match:
                part.font = .body.weight(.semibold)
                part.backgroundColor = Color.yellow.opacity(0.35)
            }
            if (span.kind == .mention || span.kind == .mentionMe) && !span.target.isEmpty {
                out.append(Piece(text: part, person: span.target))
                out.append(Piece())
            } else if span.kind == .link, let url = URL(string: span.target) {
                out.append(Piece(text: part, link: url))
                out.append(Piece())
            } else {
                out[out.count - 1].text.append(part)
            }
        }
        return out
    }
}

/// A paragraph of a message. Where the system can say where its mentions and links are drawn
/// (macOS 15 and later), each mention is a ProfileLink like the author's name: the person's card
/// while the pointer rests on it, their profile on a click. Each link underlines while the pointer
/// is on it, opens on a click and has a menu to copy or open it, as in Slack.
private struct Paragraph: View {
    @Environment(AppModel.self) private var model: AppModel?
    let pieces: [RichText.Piece]
    @State private var places: [TextPlace] = []
    /// The places the pointer is on, by id; a link over two lines underlines on both.
    @State private var hovering: Set<Int> = []

    var body: some View {
        if #available(macOS 15, *), pieces.contains(where: { $0.link != nil || ($0.person != nil && model != nil) }) {
            Text(pieces.reduce(into: AttributedString()) { $0.append($1.text) })
                .lineSpacing(2.5)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
                // Selectable text is not drawn through a TextRenderer, so an unseen copy of the
                // same text at the same width finds where the mentions and links lie.
                .background(alignment: .topLeading) {
                    tagged
                        .lineSpacing(2.5)
                        .fixedSize(horizontal: false, vertical: true)
                        .textRenderer(Places { found in
                            DispatchQueue.main.async { if found != places { places = found } }
                        })
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                }
                .overlay(alignment: .topLeading) {
                    // Its own stack: the overlay's would centre the places on one another.
                    ZStack(alignment: .topLeading) {
                        ForEach(places) { place in
                            if pieces.indices.contains(place.piece) { mark(place, pieces[place.piece]) }
                        }
                    }
                }
                .onChange(of: places) { hovering = [] }
                .onReceive(NotificationCenter.default.publisher(for: .tourLink)) { note in
                    hovering = Set(places.filter { pieces.indices.contains($0.piece) && pieces[$0.piece].link?.absoluteString == note.object as? String }.map(\.id))
                }
        } else {
            // Before macOS 15 the text opens its links itself.
            Text(pieces.reduce(into: AttributedString()) { all, piece in
                var text = piece.text
                text.link = piece.link
                all.append(text)
            })
            .lineSpacing(2.5)
            .fixedSize(horizontal: false, vertical: true)
            .tint(Color(nsColor: .linkColor))
            .textSelection(.enabled)
        }
    }

    @available(macOS 15, *)
    @ViewBuilder private func mark(_ place: TextPlace, _ piece: RichText.Piece) -> some View {
        let name = String(piece.text.characters)
        if let url = piece.link {
            let underlined = hovering.contains { places.indices.contains($0) && places[$0].piece == place.piece }
            LinkHover(url: url, size: place.rect.size, baseline: place.baseline - place.rect.minY, underlined: underlined) { inside in
                if inside { hovering.insert(place.id) } else { hovering.remove(place.id) }
            }
            .accessibilityLabel(name)
            .offset(x: place.rect.minX, y: place.rect.minY)
        } else if let person = piece.person, model != nil {
            ProfileLink(person: person, tour: "mention:\(person)") {
                MentionHover(size: place.rect.size)
            }
            .accessibilityLabel(name)
            .offset(x: place.rect.minX, y: place.rect.minY)
        }
    }

    /// The same text with each mention and link marked with which piece it is.
    @available(macOS 15, *)
    private var tagged: Text {
        pieces.indices.reduce(Text(verbatim: "")) { all, index in
            let text = Text(pieces[index].text)
            guard pieces[index].person != nil || pieces[index].link != nil else { return all + text }
            return all + text.customAttribute(PieceTag(piece: index))
        }
    }
}

/// What lies over a mention: nothing until the pointer is on it, then a shade that deepens
/// the mention's own highlight, whatever its colour, as Slack does.
@available(macOS 15, *)
private struct MentionHover: View {
    let size: CGSize
    @State private var hovered = false

    var body: some View {
        RoundedRectangle(cornerRadius: 3)
            .fill(Color.primary.opacity(hovered ? 0.1 : 0))
            .frame(width: size.width, height: size.height)
            .onHover { hovered = $0 }
            .pointerStyle(.link)
    }
}

/// What lies over a link: an underline while the pointer is on it, a click opens it, and a
/// right click offers to copy or open it, as Slack does.
@available(macOS 15, *)
private struct LinkHover: View {
    @Environment(\.openURL) private var openURL
    let url: URL
    let size: CGSize
    /// How far below the top the line the link stands on lies.
    let baseline: CGFloat
    let underlined: Bool
    let hover: (Bool) -> Void

    var body: some View {
        Button { openURL(url) } label: {
            Color.clear
                .frame(width: size.width, height: size.height)
                .overlay(alignment: .topLeading) {
                    if underlined {
                        Rectangle()
                            .fill(Color(nsColor: .linkColor))
                            .frame(width: size.width, height: 1)
                            .offset(y: baseline + 1.5)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover(perform: hover)
        .pointerStyle(.link)
        .contextMenu {
            Button(L("Copy link")) {
                let item = NSPasteboardItem()
                item.setString(url.absoluteString, forType: .URL)
                item.setString(url.absoluteString, forType: .string)
                NSPasteboard.general.clearContents()
                NSPasteboard.general.writeObjects([item])
            }
            Button(L("Open link")) { openURL(url) }
        }
        .accessibilityAddTraits(.isLink)
    }
}

/// Where a mention or link is drawn in its paragraph, one per line it runs over.
private struct TextPlace: Identifiable, Equatable {
    let id: Int
    /// Which of the paragraph's pieces it is.
    let piece: Int
    var rect: CGRect
    /// Where the line it stands on lies, in the same space as `rect`.
    let baseline: CGFloat
}

@available(macOS 15, *)
private struct PieceTag: TextAttribute {
    let piece: Int
}

/// Draws nothing; tells where the paragraph's mentions and links came to lie.
@available(macOS 15, *)
private struct Places: TextRenderer {
    let found: ([TextPlace]) -> Void

    func draw(layout: Text.Layout, in ctx: inout GraphicsContext) {
        var places: [TextPlace] = []
        for line in layout {
            for run in line {
                guard let tag = run[PieceTag.self] else { continue }
                let bounds = run.typographicBounds
                // A piece drawn in more than one run on a line is one place.
                if let last = places.last, last.piece == tag.piece, abs(last.baseline - bounds.origin.y) < 1, abs(last.rect.maxX - bounds.rect.minX) < 1 {
                    places[places.count - 1].rect = last.rect.union(bounds.rect)
                } else {
                    places.append(TextPlace(id: places.count, piece: tag.piece, rect: bounds.rect, baseline: bounds.origin.y))
                }
            }
        }
        found(places)
    }
}

/// A block of code, monospaced in a quiet box that keeps its lines.
struct CodeBox: View {
    let code: String

    var body: some View {
        Text(code)
            .font(.system(.callout, design: .monospaced))
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Color.secondary.opacity(0.25)))
    }
}

/// Lays its children out in rows, wrapping like text.
struct FlowLayout: Layout {
    var spacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width { y += row + spacing; x = 0; row = 0 }
            x += size.width + spacing
            row = max(row, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: widest, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX { y += row + spacing; x = bounds.minX; row = 0 }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }
}
