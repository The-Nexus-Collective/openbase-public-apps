import SwiftUI

enum Sheet: String, Identifiable {
    case newChannel, newDirect, browse
    var id: String { rawValue }
}

struct WorkspacePane: View {
    @Environment(AppModel.self) private var model
    @State private var sheet: Sheet?

    var body: some View {
        @Bindable var model = model
        NavigationSplitView {
            HStack(spacing: 0) {
                RailPane()
                Divider()
                Group {
                    // Switched at once, as in Slack: the column's list is replaced, never slid.
                    switch model.place {
                    case .home: SidebarPane(sheet: $sheet)
                    case .direct: DirectPane(sheet: $sheet)
                    case .activity: ActivityPane()
                    }
                }
                // An inset, not a row under the list: the list stays as tall as the window and
                // scrolls above the hint.
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if model.notificationsBlocked && !model.notificationsHintClosed {
                        NotificationsHint()
                    }
                }
            }
            .navigationSplitViewColumnWidth(min: 260, ideal: 300, max: 420)
            .modifier(TitleBarEdge())
            // Back and forward walk the sidebar's places, so they sit over the sidebar, at its
            // right edge where the system can put them (macOS 26), else after the sidebar button.
            // ToolbarSpacer exists only in the macOS 26 SDK (Swift 6.2); the release builds use an older one.
            .toolbar {
                #if compiler(>=6.2)
                if #available(macOS 26, *) {
                    ToolbarSpacer(.flexible)
                }
                #endif
                ToolbarItem(placement: .automatic) {
                    ControlGroup {
                        Button { model.engine.goBack() } label: { Label(L("Back"), systemImage: "chevron.left") }
                            .help(L("Back"))
                            .disabled(!model.sidebar.canGoBack)
                        Button { model.engine.goForward() } label: { Label(L("Forward"), systemImage: "chevron.right") }
                            .help(L("Forward"))
                            .disabled(!model.sidebar.canGoForward)
                    }
                    .controlGroupStyle(.navigation)
                }
            }
        } detail: {
            Group {
                switch model.assistant.place {
                case .chat: AssistantChatPane(beside: false).transition(.opacity)
                case .all: AssistantAllChats().transition(.opacity)
                case .hidden, .beside: ConversationPane()
                }
            }
            .animation(.easeOut(duration: 0.16), value: model.assistantInMain)
            .modifier(TitleBarEdge())
        }
        // On the split view, not in the detail column: the side column then gets a toolbar section of
        // its own, so the search centres over the conversation instead of running across its divider.
        .inspector(isPresented: $model.sideOpen) {
            Group {
                if model.profileOpen, let profile = model.profile {
                    ProfilePane(profile: profile)
                } else if model.assistant.place == .beside {
                    AssistantChatPane(beside: true)
                } else {
                    ThreadPane()
                }
            }
            .modifier(TitleBarEdge())
            // The column's edge starts under the title bar, which stays one band across the window.
            .overlay(alignment: .leading) { Rectangle().fill(.separator).frame(width: 1) }
            .background(QuietDivider())
            .inspectorColumnWidth(min: 320, ideal: 400, max: 640)
        }
        .toolbar {
            ToolbarItem(placement: .principal) { SearchField() }
        }
        // No bar of its own: each column's ground runs up under the title bar, so the search sits
        // on the conversation's page and the arrows on the sidebar.
        .toolbarBackground(.hidden, for: .windowToolbar)
        .sheet(isPresented: $model.shortcuts) { ShortcutsSheet() }
        .sheet(item: $sheet) { sheet in
            switch sheet {
            case .newChannel: NewChannelSheet()
            case .newDirect: NewDirectSheet()
            case .browse: BrowseSheet()
            }
        }
        .overlay(alignment: .top) {
            if let problem = model.account.problem {
                Banner(text: problem, symbol: "exclamationmark.triangle.fill")
            } else if !model.account.online && model.sidebar.loaded {
                Banner(text: L("No connection – what you write is sent as soon as it is back."), symbol: "wifi.slash")
            }
        }
        .overlay(alignment: .top) { SearchDropdown() }
        .overlay(alignment: .top) {
            if model.switcher {
                ZStack(alignment: .top) {
                    Color.black.opacity(0.18)
                        .ignoresSafeArea()
                        .onTapGesture { withAnimation(.snappy(duration: 0.18)) { model.switcher = false } }
                        .transition(.opacity)
                    Switcher()
                        .padding(.top, 70)
                        .transition(Motion.pop(0.95, anchor: .top))
                }
            }
        }
        .animation(.snappy, value: model.account.online)
    }
}

/// The system draws the side column's divider as a black line from the top of the window, through
/// the title bar; a page-coloured strip covers it, so the title bar stays one band and the column
/// draws its own edge below it. The strip lets clicks through, so the divider still drags.
private struct QuietDivider: NSViewRepresentable {
    func makeNSView(context: Context) -> Finder { Finder() }
    func updateNSView(_ view: Finder, context: Context) {}

    final class Finder: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            DispatchQueue.main.async { [weak self] in self?.quiet() }
        }

        private func quiet() {
            var column: NSView = self
            while let parent = column.superview {
                if let split = parent as? NSSplitView, split.arrangedSubviews.contains(column) {
                    let edge = column.frame.minX
                    for divider in split.subviews where !split.arrangedSubviews.contains(divider)
                        && divider.frame.width < 10 && abs(divider.frame.maxX - edge) < 6
                        && !divider.subviews.contains(where: { $0 is Cover }) {
                        let line = split.dividerThickness
                        let cover = Cover(frame: NSRect(x: edge - line - divider.frame.minX, y: 0, width: line, height: divider.bounds.height))
                        cover.autoresizingMask = [.height]
                        divider.addSubview(cover)
                    }
                    return
                }
                column = parent
            }
        }
    }

    final class Cover: NSView {
        override func draw(_ dirtyRect: NSRect) {
            NSColor.textBackgroundColor.setFill()
            bounds.fill()
        }

        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }
}

struct ShortcutsSheet: View {
    @Environment(\.dismiss) private var dismiss
    private let keys: [(String, String)] = [
        ("⌘K", L("Switch to a conversation")),
        ("⌘F", L("Search")),
        ("⌘[  ⌘]", L("Back / forward")),
        ("⌥↑  ⌥↓", L("Previous / next conversation")),
        ("⌥⇧↑  ⌥⇧↓", L("Previous / next unread conversation")),
        ("↩", L("Send")),
        ("⇧↩", L("New line")),
        ("↑", L("In the empty message field: edit your last message")),
        ("@", L("Mention someone")),
        ("⌘J", L("Assistant beside the conversation")),
        ("esc", L("Close thread")),
        ("⌘/", L("This overview")),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(L("Keyboard shortcuts")).font(.title2.weight(.bold))
            Grid(alignment: .leading, horizontalSpacing: 20, verticalSpacing: 10) {
                ForEach(keys, id: \.0) { key in
                    GridRow {
                        Text(key.0)
                            .font(.system(.callout, design: .rounded).weight(.semibold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 6))
                            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(.separator))
                        Text(key.1)
                    }
                }
            }
            HStack {
                Spacer()
                Button(L("Done")) { dismiss() }.keyboardShortcut(.defaultAction)
            }
        }
        .padding(24)
        .frame(width: 520)
    }
}

/// Your picture at the foot of the rail, as in Slack: a status emoji stands above it in a pill,
/// and the presence dot stays on the picture.
struct OwnAvatar: View {
    let person: PersonView
    let busy: Bool

    var body: some View {
        let emoji = person.statusEmoji
        VStack(spacing: 3) {
            if !emoji.isEmpty {
                Text(emoji)
                    .font(.system(size: 17))
                    .frame(height: 22)
                    .accessibilityHidden(true)
            }
            Avatar(person: person, size: 32)
                .overlay(alignment: .bottomTrailing) {
                    PresenceDot(color: busy ? .red : person.online ? .green : .secondary.opacity(0.5), size: 10)
                }
        }
        .padding(emoji.isEmpty ? 0 : 4)
        .background {
            if !emoji.isEmpty {
                RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Color.primary.opacity(0.1))
            }
        }
    }
}

/// Under the sidebar while macOS keeps OpenTeams from alerting or badging the Dock icon: only
/// the person can allow it, in System Settings, so the app asks for it as Slack does.
struct NotificationsHint: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(L("Notifications are off"), systemImage: "bell.slash.fill")
                .font(.callout.weight(.semibold))
            Text(L("Turn them on to see new messages as alerts and as a red dot on the OpenTeams icon in the Dock."))
                .font(.callout)
                .foregroundStyle(.secondary)
            HStack(spacing: 10) {
                Button(L("Open System Settings")) { Notifier.shared.openSettings() }
                    .buttonStyle(.borderedProminent)
                Button(L("Not now")) { model.notificationsHintClosed = true }
                    .buttonStyle(.borderless)
            }
            .controlSize(.small)
            .padding(.top, 2)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .padding(10)
    }
}

struct Banner: View {
    let text: String
    let symbol: String

    var body: some View {
        Label(text, systemImage: symbol)
            .font(.callout)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .background(.thinMaterial, in: Capsule())
            .padding(.top, 8)
            .transition(.move(edge: .top).combined(with: .opacity))
    }
}

struct RailPane: View {
    @Environment(AppModel.self) private var model
    @State private var accountShown = false
    @State private var editingStatus = false

    var body: some View {
        VStack(spacing: 10) {
            ForEach(model.account.workspaces, id: \.id) { w in
                WorkspaceTile(workspace: w, selected: w.id == model.account.current)
                    .onTapGesture { model.engine.selectWorkspace(id: w.id) }
                    .help(w.name)
                    .contextMenu {
                        if !model.demo && model.account.workspaces.count > 1 {
                            Button(L("Sign out of %@", w.name)) { model.engine.signOutOf(workspace: w.id) }
                        }
                    }
            }
            if !model.demo && !model.account.workspaces.isEmpty {
                Button { model.engine.addWorkspace() } label: {
                    RoundedRectangle(cornerRadius: 12)
                        .strokeBorder(.secondary, lineWidth: 1.5)
                        .frame(width: 40, height: 40)
                        .overlay(Image(systemName: "plus").font(.system(size: 16, weight: .semibold)).foregroundStyle(.secondary))
                }
                .buttonStyle(Springy())
                .help(L("Add workspace"))
            }
            Divider().frame(width: 32).padding(.vertical, 2)
            // Mentions count once, in Activity; Home only marks that a channel has something new.
            PlaceButton(place: .home, title: L("Home"), symbol: "house", count: 0, dot: homeDot)
            PlaceButton(place: .direct, title: L("DMs"), symbol: "bubble.left.and.bubble.right", count: directCount, dot: false)
            PlaceButton(place: .activity, title: L("Activity"), symbol: "bell", count: model.activity.unread, dot: false)
            Spacer()
            if let person = model.account.person {
                Button {
                    editingStatus = false
                    accountShown = true
                } label: {
                    OwnAvatar(person: person, busy: model.account.status?.busy == true)
                }
                .buttonStyle(Springy())
                .help(person.name)
                .popover(isPresented: $accountShown, arrowEdge: .trailing) {
                    if editingStatus {
                        StatusEditor { accountShown = false }
                    } else {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(spacing: 10) {
                                Avatar(person: person, size: 40)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(person.name).font(.headline)
                                    Text(model.sidebar.workspace).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            Button { editingStatus = true } label: {
                                let line = model.account.status.map(statusLine) ?? ""
                                Label(line.isEmpty ? L("Set status") : line, systemImage: model.account.status?.busy == true ? "minus.circle" : "face.smiling")
                                    .lineLimit(2)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .help(L("Set status"))
                            if !model.demo {
                                Divider()
                                Button(L("Add workspace")) {
                                    accountShown = false
                                    model.engine.addWorkspace()
                                }
                                .buttonStyle(.link)
                                if model.account.workspaces.count > 1, let current = model.account.workspaces.first(where: { $0.id == model.account.current }) {
                                    Button(L("Sign out of %@", current.name)) {
                                        accountShown = false
                                        model.engine.signOutOf(workspace: current.id)
                                    }
                                    .buttonStyle(.link)
                                }
                                Button(L("Sign out")) {
                                    accountShown = false
                                    model.engine.signOut()
                                }
                                .buttonStyle(.link)
                            }
                        }
                        .padding(16)
                        .frame(minWidth: 220, alignment: .leading)
                    }
                }
            }
        }
        .padding(.vertical, 12)
        .frame(width: 68)
        .onReceive(NotificationCenter.default.publisher(for: .tourStatus)) { note in
            editingStatus = note.object as? Bool ?? false
            accountShown = note.object != nil
        }
    }
}

extension RailPane {
    private var channels: [RowView] { model.rows.filter { $0.kind == .channel || $0.kind == .private } }

    /// A channel with something new.
    private var homeDot: Bool { channels.contains(where: \.isNew) }
    private var directCount: UInt32 { model.sidebar.direct.reduce(0) { $0 + ($1.badge ?? 0) } }
}

/// Home, DMs or Activity in the rail: what the sidebar column lists, with what is new there.
struct PlaceButton: View {
    @Environment(AppModel.self) private var model
    let place: Place
    let title: String
    let symbol: String
    let count: UInt32
    let dot: Bool

    var body: some View {
        let chosen = model.place == place
        Button { model.place = place } label: {
            VStack(spacing: 3) {
                Image(systemName: chosen ? "\(symbol).fill" : symbol)
                    .font(.system(size: 16, weight: .medium))
                    .frame(width: 38, height: 32)
                    .background(chosen ? Color.primary.opacity(0.13) : .clear, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .overlay(alignment: .topTrailing) {
                        if count > 0 {
                            Badge(count: count).offset(x: 7, y: -5).transition(Motion.pop(0.4))
                        } else if dot {
                            Circle().fill(Color.red).frame(width: 8, height: 8)
                                .overlay(Circle().strokeBorder(.background, lineWidth: 1.5))
                                .offset(x: 2, y: -1)
                                .transition(Motion.pop(0.4))
                        }
                    }
                Text(title)
                    .font(.system(size: 10, weight: .semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(width: 64)
            .foregroundStyle(chosen ? .primary : .secondary)
            .contentShape(Rectangle())
        }
        .buttonStyle(Springy())
        .help(title)
        .accessibilityLabel(count > 0 ? "\(title), \(count)" : title)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .animation(Motion.spring(response: 0.3, damping: 0.6), value: count > 0 || dot)
    }
}

struct WorkspaceTile: View {
    let workspace: WorkspaceView
    let selected: Bool
    @State private var hover = false

    var body: some View {
        ZStack(alignment: .topTrailing) {
            RoundedRectangle(cornerRadius: selected ? 12 : 14, style: .continuous)
                .fill(Color(rgb: workspace.color).gradient)
                .frame(width: 40, height: 40)
                .overlay(Text(workspace.initials).font(.system(size: 15, weight: .bold)).foregroundStyle(.white))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(Color.primary.opacity(selected ? 0.85 : 0), lineWidth: 2)
                        .padding(-4)
                )
                .scaleEffect(hover && !selected ? 1.06 : 1)
            // The open workspace's counts are on Home, DMs and Activity below it: only another
            // workspace says what waits there.
            if workspace.attention > 0 && !selected {
                Badge(count: workspace.attention).offset(x: 6, y: -6).transition(Motion.pop(0.4))
            }
        }
        .frame(width: 48, height: 48)
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .animation(.snappy(duration: 0.18), value: hover)
        .animation(.snappy(duration: 0.18), value: selected)
        .animation(Motion.spring(response: 0.3, damping: 0.6), value: workspace.attention > 0 && !selected)
    }
}

/// The count of something new; it pops briefly when the count rises.
struct Badge: View {
    let count: UInt32
    @State private var bump = false

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(.system(size: 10, weight: .bold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.horizontal, 5)
            .frame(minWidth: 17, minHeight: 17)
            .background(Color.red, in: Capsule())
            .contentTransition(.numericText())
            .scaleEffect(bump ? 1.3 : 1)
            .animation(.snappy(duration: 0.2), value: count)
            .onChange(of: count) { old, new in
                guard new > old, !Motion.reduced else { return }
                withAnimation(.spring(response: 0.16, dampingFraction: 0.5)) { bump = true }
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(150))
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.55)) { bump = false }
                }
            }
    }
}

struct Avatar: View {
    let person: PersonView
    var size: CGFloat = 36

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
        let photo = person.image.flatMap(Previews.image)
        shape
            .fill(Color(rgb: person.color).gradient)
            .frame(width: size, height: size)
            .overlay(
                Text(person.initials)
                    .font(.system(size: size * 0.4, weight: .semibold))
                    .foregroundStyle(.white)
                    .opacity(photo == nil ? 1 : 0)
            )
            .overlay {
                if let photo {
                    Image(nsImage: photo)
                        .resizable()
                        .interpolation(.high)
                        .scaledToFill()
                        .frame(width: size, height: size)
                        .clipShape(shape)
                        .overlay(shape.strokeBorder(.black.opacity(0.08), lineWidth: 0.5))
                        .transition(.opacity)
                }
            }
            .animation(Motion.reduced ? nil : .easeOut(duration: 0.25), value: photo != nil)
            .accessibilityLabel(person.name)
    }
}

/// The picture of an app that writes into a conversation: a square with an app's sign, never a
/// person's picture, so a message of an app is not taken for one of the person who added it.
struct AppAvatar: View {
    let name: String
    var size: CGFloat = 36

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.22, style: .continuous)
            .fill(Color.gray.gradient)
            .frame(width: size, height: size)
            .overlay(
                Image(systemName: "puzzlepiece.extension.fill")
                    .font(.system(size: size * 0.46))
                    .foregroundStyle(.white)
            )
            .accessibilityLabel(name)
    }
}

/// The emoji of someone's status after their name, as in Slack: on the picture it would be too small
/// to read and would hide the presence dot.
struct StatusEmoji: View {
    let person: PersonView
    var size: CGFloat = 13

    var body: some View {
        if !person.statusEmoji.isEmpty {
            Text(person.statusEmoji)
                .font(.system(size: size))
                .accessibilityHidden(true)
        }
    }
}

struct SidebarPane: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: Sheet?
    /// The ids of the folded sections, joined by commas.
    @AppStorage("sidebarFolded") private var foldedIds = ""
    @AppStorage(AssistantSidebarRows.expandedKey) private var chatsExpanded = false

    private var folded: Set<String> { Set(foldedIds.split(separator: ",").map(String.init)) }

    private func fold(_ id: String) {
        let ids = folded.symmetricDifference([id])
        withAnimation(Motion.reduced ? nil : .snappy(duration: 0.2)) { foldedIds = ids.sorted().joined(separator: ",") }
    }

    var body: some View {
        let selection = Binding<String?>(
            get: { AssistantSidebarRows.shown(model.selection, expanded: chatsExpanded, assistant: model.assistant) },
            set: { id in if let id, id != AssistantSidebarRows.shown(model.selection, expanded: chatsExpanded, assistant: model.assistant) { model.select(id) } }
        )
        VStack(alignment: .leading, spacing: 0) {
            ColumnTitle(title: model.sidebar.workspace)
            List(selection: selection) {
                ForEach(model.sidebar.sections, id: \.id) { section in
                    let isFolded = folded.contains(section.id)
                    let foldLabel = isFolded ? L("Expand %@", section.title) : L("Collapse %@", section.title)
                    // A row of its own, not a Section's header: a sidebar Section brings the
                    // system's chevron, which only shows under the pointer and pushes the + aside.
                    HStack(spacing: 5) {
                        Image(systemName: section.id == "channels" ? "number" : section.id == "direct" ? "bubble.left" : "star")
                            .frame(width: 18)
                            .accessibilityHidden(true)
                        Text(section.title)
                            .accessibilityAddTraits(.isHeader)
                        Spacer()
                        if section.id == "channels" {
                            Menu {
                                Button(L("New channel …")) { sheet = .newChannel }
                                Button(L("Browse channels …")) { sheet = .browse }
                            } label: {
                                Image(systemName: "plus")
                            }
                            .menuStyle(.button)
                            .buttonStyle(.plain)
                            .menuIndicator(.hidden)
                            .fixedSize()
                            .help(L("Create or browse channels"))
                        } else if section.id == "direct" {
                            Button { sheet = .newDirect } label: { Image(systemName: "plus") }
                                .buttonStyle(.borderless)
                                .help(L("New direct message"))
                        }
                        Button { fold(section.id) } label: {
                            Image(systemName: "chevron.right").rotationEffect(.degrees(isFolded ? 0 : 90))
                        }
                        .buttonStyle(.borderless)
                        .help(foldLabel)
                        .accessibilityLabel(foldLabel)
                    }
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.secondary)
                    // One height for every header: the channels' + is a Menu, taller than the
                    // other sections' buttons, and would push its rows further down.
                    .frame(height: 18)
                    .padding(.top, section.id == model.sidebar.sections.first?.id ? 0 : 8)
                    .selectionDisabled()
                    if !isFolded {
                        if section.id == "direct" && model.assistant.available {
                            AssistantSidebarRows()
                        }
                        ForEach(section.rows, id: \.id) { row in
                            SidebarRow(row: row).tag(row.id)
                        }
                    }
                }
            }
            .listStyle(.sidebar)
            .overlay {
                if !model.sidebar.loaded {
                    ProgressView().controlSize(.small)
                }
            }
        }
        .navigationTitle(model.sidebar.workspace)
        .animation(.snappy(duration: 0.2), value: model.sidebar.sections)
    }
}

/// The title over the sidebar column, with what acts on its list at the right.
struct ColumnTitle<Accessory: View>: View {
    let title: String
    @ViewBuilder var accessory: Accessory

    var body: some View {
        HStack(spacing: 8) {
            Text(title)
                .font(.system(size: 15, weight: .bold))
                .lineLimit(1)
                .contentTransition(.opacity)
            Spacer(minLength: 4)
            accessory
        }
        .padding(.leading, 18)
        .padding(.trailing, 12)
        .padding(.top, 14)
        .padding(.bottom, 8)
    }
}

extension ColumnTitle where Accessory == EmptyView {
    init(title: String) {
        self.init(title: title) { EmptyView() }
    }
}

/// Slack's DMs: every direct message and group, the newest first, with when it last moved.
struct DirectPane: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: Sheet?

    var body: some View {
        // Every chat with the assistant marks its one row here.
        let shown = AssistantSidebarRows.shown(model.selection, expanded: false, assistant: model.assistant)
        let selection = Binding<String?>(
            get: { shown },
            set: { id in if let id, id != shown { model.select(id) } }
        )
        VStack(alignment: .leading, spacing: 0) {
            ColumnTitle(title: L("Direct messages")) {
                Button { sheet = .newDirect } label: { Image(systemName: "square.and.pencil") }
                    .buttonStyle(.borderless)
                    .help(L("New direct message"))
                    .accessibilityLabel(L("New direct message"))
            }
            List(selection: selection) {
                if model.assistant.available {
                    AssistantDirectRow().tag(AppModel.assistantTag(nil))
                }
                ForEach(model.sidebar.direct, id: \.id) { row in
                    DirectRow(row: row).tag(row.id)
                }
            }
            .listStyle(.sidebar)
            .overlay {
                if !model.sidebar.loaded {
                    ProgressView().controlSize(.small)
                } else if model.sidebar.direct.isEmpty {
                    ContentUnavailableView {
                        Label(L("No direct messages yet"), systemImage: "bubble.left.and.bubble.right")
                    } description: {
                        Text(L("Write to someone in your workspace."))
                    } actions: {
                        Button(L("New direct message")) { sheet = .newDirect }
                    }
                }
            }
        }
        .navigationTitle(model.sidebar.workspace)
    }
}

/// Whether someone is here, on the corner of their picture. `size` is the coloured part; the ring
/// that cuts it out of the picture lies outside it, so a small dot still shows its colour.
struct PresenceDot: View {
    let color: Color
    var size: CGFloat = 7

    init(person: PersonView, size: CGFloat = 7) {
        color = person.online ? .green : .secondary.opacity(0.5)
        self.size = size
    }

    init(color: Color, size: CGFloat = 7) {
        self.color = color
        self.size = size
    }

    var body: some View {
        let ring = max(1.5, size * 0.2)
        Circle()
            .fill(color)
            .frame(width: size, height: size)
            .padding(ring)
            .background(Circle().fill(.background))
            .offset(x: size * 0.3, y: size * 0.3)
            .animation(.easeInOut(duration: 0.4), value: color)
    }
}

/// The assistant first among the direct messages, as in the sidebar: where its chats open.
struct AssistantDirectRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let a = model.assistant
        HStack(spacing: 10) {
            AssistantMark(size: 28)
            VStack(alignment: .leading, spacing: 1) {
                Text(a.name).fontWeight(a.waiting > 0 ? .semibold : .regular).lineLimit(1)
                Text(L("Your assistant")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 4)
            if a.waiting > 0 { WaitingBadge(count: a.waiting) }
        }
        .padding(.vertical, 2)
        .contextMenu {
            Button(L("New chat")) { model.engine.newAssistantChat() }
            Button(L("All chats …")) { model.engine.allAssistantChats() }
        }
    }
}

struct DirectRow: View {
    @Environment(AppModel.self) private var model
    let row: RowView

    var body: some View {
        HStack(spacing: 10) {
            Group {
                if let person = row.person {
                    Avatar(person: person, size: 28)
                        .overlay(alignment: .bottomTrailing) { PresenceDot(person: person, size: 9) }
                } else {
                    Image(systemName: "person.2").font(.system(size: 14)).foregroundStyle(.secondary)
                        .frame(width: 28, height: 28)
                        .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(row.title)
                    .fontWeight(row.isNew ? .semibold : .regular)
                    .foregroundStyle(row.muted ? .secondary : .primary)
                    .lineLimit(1)
                if !row.when.isEmpty {
                    Text(row.when).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            if row.huddle {
                Image(systemName: "headphones")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.green)
                    .help(L("Huddle going on"))
                    .accessibilityLabel(L("Huddle going on"))
            }
            if let count = row.badge {
                Badge(count: count).transition(Motion.pop(0.4))
            }
        }
        .padding(.vertical, 2)
        .contextMenu {
            Button(row.starred ? L("Unstar") : L("Star")) { model.engine.star(channel: row.id, starred: !row.starred) }
            Button(row.muted ? L("Unmute") : L("Mute")) { model.engine.mute(channel: row.id, muted: !row.muted) }
        }
    }
}

/// Slack's Activity: the person's notifications here, the newest first; a click opens what one
/// is about and marks it read.
struct ActivityPane: View {
    @Environment(AppModel.self) private var model
    @AppStorage("activityUnreadOnly") private var unreadOnly = false

    var body: some View {
        let items = model.activity.items.filter { !unreadOnly || $0.unread }
        VStack(alignment: .leading, spacing: 0) {
            ColumnTitle(title: L("Activity")) {
                Button { model.engine.readAllNotices() } label: { Image(systemName: "checkmark.circle") }
                    .buttonStyle(.borderless)
                    .help(L("Mark all as read"))
                    .accessibilityLabel(L("Mark all as read"))
                    .disabled(model.activity.unread == 0)
            }
            Toggle(L("Unread only"), isOn: $unreadOnly)
                .toggleStyle(.checkbox)
                .font(.callout)
                .padding(.horizontal, 18)
                .padding(.bottom, 6)
            List {
                ForEach(items, id: \.id) { notice in
                    NoticeRow(notice: notice) { model.engine.openNotice(id: notice.id) }
                }
            }
            .listStyle(.sidebar)
            .overlay {
                if !model.activity.loaded {
                    ProgressView().controlSize(.small)
                } else if items.isEmpty {
                    ContentUnavailableView(
                        L("No activity"),
                        systemImage: "bell",
                        description: Text(L("Mentions, replies in your threads and direct messages show up here."))
                    )
                }
            }
        }
        .navigationTitle(model.sidebar.workspace)
    }
}

struct NoticeRow: View {
    let notice: NoticeView
    let open: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: open) {
            HStack(alignment: .top, spacing: 10) {
                Group {
                    if let sender = notice.sender {
                        Avatar(person: sender, size: 28)
                    } else {
                        Image(systemName: "bell").foregroundStyle(.secondary).frame(width: 28, height: 28)
                    }
                }
                .overlay(alignment: .bottomTrailing) { reason.offset(x: 4, y: 4) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(notice.when).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    Text(notice.title)
                        .fontWeight(notice.unread ? .semibold : .regular)
                        .foregroundStyle(Color.primary)
                        .lineLimit(2)
                    if !notice.body.isEmpty {
                        Text(notice.body)
                            .font(.callout)
                            .foregroundStyle(Color.secondary)
                            .lineLimit(2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, 5)
            .padding(.horizontal, 6)
            .background(
                RoundedRectangle(cornerRadius: 7, style: .continuous)
                    .fill(hover ? Color.primary.opacity(0.07) : notice.unread ? Color.accentColor.opacity(0.09) : .clear)
            )
            .overlay(alignment: .leading) {
                if notice.unread {
                    Circle().fill(Color.accentColor).frame(width: 6, height: 6).offset(x: -6).accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .accessibilityLabel(notice.unread ? L("Unread: %@", notice.title) : notice.title)
    }

    /// Why it came, as a small sign on the sender's picture.
    private var reason: some View {
        let (symbol, label): (String, String) = switch notice.reason {
        case .direct: ("bubble.left.fill", L("Direct message"))
        case .thread: ("arrowshape.turn.up.left.fill", L("Thread"))
        case .channel: ("number", L("Channel"))
        }
        return Image(systemName: symbol)
            .font(.system(size: 7, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: 15, height: 15)
            .background(Color.gray, in: Circle())
            .overlay(Circle().strokeBorder(.background, lineWidth: 1.5))
            .help(label)
            .accessibilityLabel(label)
    }
}

/// How a conversation shows what is new, the same in the sidebar, the switcher and the jump to
/// the next unread: a muted conversation only for mentions; a channel bold, with a count only
/// for mentions; a direct message or group with its count.
extension RowView {
    var isNew: Bool { mentions > 0 || (unread > 0 && !muted) }

    var badge: UInt32? {
        if mentions > 0 { return mentions }
        return unread > 0 && !muted && (kind == .direct || kind == .group) ? unread : nil
    }
}

struct SidebarRow: View {
    @Environment(AppModel.self) private var model
    let row: RowView
    /// How far rows sit right of their section's header, as in Slack: a row's icon lines up
    /// under the header's title.
    static let indent: CGFloat = 13

    var body: some View {
        HStack(spacing: 8) {
            icon.frame(width: 20)
            Text(row.title)
                .fontWeight(row.isNew ? .bold : .regular)
                .foregroundStyle(tone)
                .lineLimit(1)
            if let person = row.person { StatusEmoji(person: person, size: 12) }
            Spacer(minLength: 4)
            if row.huddle {
                Image(systemName: "headphones")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(.green)
                    .help(L("Huddle going on"))
                    .accessibilityLabel(L("Huddle going on"))
            }
            if let count = row.badge {
                Badge(count: count).transition(Motion.pop(0.4))
            }
        }
        .padding(.leading, Self.indent)
        .animation(Motion.spring(response: 0.3, damping: 0.6), value: row.mentions + row.unread > 0)
        .animation(.easeOut(duration: 0.2), value: row.unread > 0)
        .contextMenu {
            Button(row.starred ? L("Unstar") : L("Star")) { model.engine.star(channel: row.id, starred: !row.starred) }
            Button(row.muted ? L("Unmute") : L("Mute")) { model.engine.mute(channel: row.id, muted: !row.muted) }
            if row.kind == .channel || row.kind == .private {
                Divider()
                Button(L("Leave channel"), role: .destructive) { model.engine.leave(channel: row.id) }
            }
        }
    }

    /// As in Slack, what is read steps back so the unread stands out at a glance: unread bright,
    /// read dimmed, muted dimmer still. The open conversation stays bright.
    private var tone: HierarchicalShapeStyle {
        if row.isNew || model.selection == row.id { return .primary }
        return row.muted ? .tertiary : .secondary
    }

    @ViewBuilder private var icon: some View {
        switch row.kind {
        case .channel: Image(systemName: "number").fontWeight(row.isNew ? .bold : .regular).foregroundStyle(tone)
        case .private: Image(systemName: "lock").fontWeight(row.isNew ? .bold : .regular).foregroundStyle(tone)
        case .group: Image(systemName: "person.2").fontWeight(row.isNew ? .bold : .regular).foregroundStyle(tone)
        case .direct:
            if let person = row.person {
                Avatar(person: person, size: 18)
                    .overlay(alignment: .bottomTrailing) { PresenceDot(person: person) }
            } else {
                Image(systemName: "person").foregroundStyle(tone)
            }
        }
    }
}

// What is typed and whether results are open live on the model, read only here and in the
// dropdown: when the workspace or this toolbar item redraws its structure (a view coming or going,
// a popover attached), AppKit gets a new text field and the typing stops after the first letter.
struct SearchField: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            // The field sits on the page now, not on a grey bar, where the field's own prompt is too faint.
            TextField(L("Search (⌘F)"), text: $model.searchQuery, prompt: Text(""))
                .textFieldStyle(.plain)
                .background(alignment: .leading) {
                    Text(L("Search (⌘F)")).foregroundStyle(.secondary).allowsHitTesting(false)
                        .opacity(model.searchQuery.isEmpty ? 1 : 0)
                }
                .onSubmit { run() }
                .onExitCommand { model.searchOpen = false }
            Button { model.searchQuery = "" } label: { Image(systemName: "xmark.circle.fill") }
                .buttonStyle(.borderless)
                .foregroundStyle(.secondary)
                .opacity(model.searchQuery.isEmpty ? 0 : 1)
                .disabled(model.searchQuery.isEmpty)
                .accessibilityHidden(model.searchQuery.isEmpty)
        }
        .padding(.horizontal, 8)
        .frame(minWidth: 240, idealWidth: 380, maxWidth: 420)
        .frame(height: 26)
        .background(Color.primary.opacity(0.09), in: RoundedRectangle(cornerRadius: 7))
        .onChange(of: model.searchQuery) { _, asked in
            Task {
                try? await Task.sleep(for: .milliseconds(220))
                if asked == model.searchQuery { run() }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourSearch)) { note in
            model.searchQuery = note.object as? String ?? ""
            if model.searchQuery.isEmpty { model.searchOpen = false }
        }
        .onChange(of: model.searchHere) { _, _ in run() }
    }

    private func run() {
        model.engine.search(query: model.searchQuery, here: model.searchHere)
        model.searchOpen = !model.searchQuery.trimmingCharacters(in: .whitespaces).isEmpty
    }

    /// ⌘F hands first responder to the field itself, from the menu rather than through the view:
    /// SwiftUI focus does not reach a field in the title bar, the composer's text view keeps first
    /// responder until AppKit is told otherwise, and a toolbar item may not be listening yet.
    static func focus() {
        guard let window = NSApp.keyWindow ?? NSApp.mainWindow else { return }
        let field = window.toolbar?.items.lazy.compactMap { $0.view }.compactMap { editableField(in: $0) }.first
        if let field { window.makeFirstResponder(field) }
    }

    private static func editableField(in view: NSView) -> NSTextField? {
        if let field = view as? NSTextField, field.isEditable { return field }
        return view.subviews.lazy.compactMap { editableField(in: $0) }.first
    }
}

/// The search results, dropped down in the window under the title bar; a click beside them closes them.
struct SearchDropdown: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        if model.searchOpen {
            ZStack(alignment: .top) {
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture { model.searchOpen = false }
                SearchResults(here: $model.searchHere, close: { model.searchOpen = false; model.searchQuery = "" })
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.separator))
                    .shadow(color: .black.opacity(0.2), radius: 16, y: 6)
                    .padding(.top, 6)
            }
        }
    }
}

struct SearchResults: View {
    @Environment(AppModel.self) private var model
    @Binding var here: Bool
    let close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Toggle(L("Only in this conversation"), isOn: $here).toggleStyle(.checkbox)
                Spacer()
                if model.search.busy { ProgressView().controlSize(.small) }
                else { Text(L(count: Int(model.search.total), "%@ results")).foregroundStyle(.secondary).font(.caption) }
            }
            .padding(12)
            Divider()
            if let error = model.search.error {
                Text(error).foregroundStyle(.secondary).padding()
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(model.search.hits, id: \.id) { hit in
                        Button {
                            model.engine.reveal(message: hit.id)
                            close()
                        } label: {
                            HitRow(hit: hit)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .frame(width: 520, height: 460)
    }
}

struct HitRow: View {
    let hit: HitView
    @State private var hover = false

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Avatar(person: hit.author, size: 28)
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(hit.author.name).fontWeight(.semibold)
                    Text(hit.channelTitle).foregroundStyle(.secondary)
                    if hit.thread != nil { Text(L("in the thread")).foregroundStyle(.secondary) }
                    Spacer()
                    Text(hit.when).foregroundStyle(.tertiary).font(.caption)
                }
                RichText(spans: hit.spans).lineLimit(3)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(hover ? Color.accentColor.opacity(0.12) : .clear)
        .contentShape(Rectangle())
        .onHover { hover = $0 }
    }
}

struct NewChannelSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var topic = ""
    @State private var isPublic = true

    var body: some View {
        Form {
            Section(L("New channel")) {
                TextField(L("Name"), text: $name)
                if !name.isEmpty { Text("#\(channelName(raw: name))").foregroundStyle(.secondary) }
                TextField(L("Topic (optional)"), text: $topic)
                Toggle(L("Public – anyone in the workspace can join"), isOn: $isPublic)
            }
        }
        .formStyle(.grouped)
        .frame(width: 440)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(L("Create")) {
                    model.engine.createChannel(name: name, topic: topic, public: isPublic)
                    dismiss()
                }
                .disabled(channelName(raw: name).isEmpty)
            }
        }
    }
}

struct NewDirectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: [PersonView] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L("Direct message")).font(.title3.weight(.semibold))
            PeoplePicker(chosen: $chosen)
            HStack {
                Spacer()
                Button(L("Cancel")) { dismiss() }
                Button(L("Open")) {
                    model.engine.openDirect(people: chosen.map(\.id))
                    dismiss()
                }
                .buttonStyle(.borderedProminent)
                .disabled(chosen.isEmpty)
            }
        }
        .padding(20)
        .frame(width: 440)
    }
}

/// Adds colleagues to a channel, as the channel details do on the web.
struct AddPeopleSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conv: ConversationView
    @State private var chosen: [PersonView] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L("Add people to %@", "#\(conv.title)")).font(.title3.weight(.semibold))
            PeoplePicker(chosen: $chosen, excluded: Set(conv.people.map(\.id)))
            HStack {
                Spacer()
                Button(L("Cancel")) { dismiss() }
                Button(L("Add")) {
                    model.engine.addMembers(channel: conv.channel, people: chosen.map(\.id))
                    dismiss()
                }
                .buttonStyle(.borderedProminent)
                .disabled(chosen.isEmpty)
            }
        }
        .padding(20)
        .frame(width: 440)
    }
}

/// Searches the people of the workspace and collects the ones picked; `excluded` are not offered.
struct PeoplePicker: View {
    @Environment(AppModel.self) private var model
    @Binding var chosen: [PersonView]
    var excluded: Set<String> = []
    @State private var query = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !chosen.isEmpty {
                HStack {
                    ForEach(chosen, id: \.id) { p in
                        Button { chosen.removeAll { $0.id == p.id } } label: {
                            Label(p.name, systemImage: "xmark")
                        }
                        .buttonStyle(.bordered)
                    }
                }
            }
            TextField(L("Search names"), text: $query)
                .textFieldStyle(.roundedBorder)
                .onChange(of: query) { _, q in model.engine.findPeople(query: q) }
            let offered = model.found.filter { p in !excluded.contains(p.id) && !chosen.contains { $0.id == p.id } }
            List(offered, id: \.id) { p in
                Button {
                    chosen.append(p)
                    query = ""
                } label: {
                    HStack { Avatar(person: p, size: 24); Text(p.name) }
                }
                .buttonStyle(.plain)
            }
            .overlay {
                if offered.isEmpty { Text(L("Nobody found")).foregroundStyle(.secondary) }
            }
            .frame(height: 220)
        }
        .onAppear { model.engine.findPeople(query: "") }
    }
}

struct BrowseSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(L("Browse channels")).font(.title3.weight(.semibold))
            TextField(L("Search channels"), text: $query)
                .textFieldStyle(.roundedBorder)
                .onChange(of: query) { _, q in model.engine.browse(query: q) }
            List(model.browse, id: \.id) { row in
                HStack {
                    VStack(alignment: .leading) {
                        Text("#\(row.name)").fontWeight(.medium)
                        if !row.topic.isEmpty { Text(row.topic).foregroundStyle(.secondary).lineLimit(1) }
                    }
                    Spacer()
                    Text("\(row.members)").foregroundStyle(.secondary)
                    if row.joined {
                        Button(L("Open")) { model.engine.open(channel: row.id); dismiss() }
                    } else {
                        Button(L("Join")) { model.engine.join(channel: row.id); model.engine.open(channel: row.id); dismiss() }
                            .buttonStyle(.borderedProminent)
                    }
                }
            }
            .frame(height: 320)
            HStack { Spacer(); Button(L("Done")) { dismiss() }.keyboardShortcut(.defaultAction) }
        }
        .padding(20)
        .frame(width: 520)
        .onAppear { model.engine.browse(query: "") }
    }
}
