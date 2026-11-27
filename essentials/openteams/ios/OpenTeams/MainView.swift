import SwiftUI
import UIKit

enum Sheet: String, Identifiable {
    case search, newChannel, newDirect, browse
    var id: String { rawValue }
}

enum PhoneTab: Hashable {
    case home, direct, activity, you, search
}

/// The conversations: on an iPad beside the open one, on an iPhone in tabs (home, direct
/// messages, activity, the person, search), each with its own stack, the way Slack's app is laid out. The
/// workspaces slide in from the leading edge on both.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var size
    @State private var sheet: Sheet?
    @State private var drawer = false

    var body: some View {
        Group {
            if size == .regular {
                SplitLayout(sheet: $sheet, drawer: $drawer)
            } else {
                PhoneLayout(sheet: $sheet, drawer: $drawer)
            }
        }
        .overlay { WorkspaceDrawer(open: $drawer) }
        .sheet(item: $sheet) { sheet in
            Group {
                switch sheet {
                case .search: SearchSheet(inTab: false)
                case .newChannel: NewChannelSheet()
                case .newDirect: NewDirectSheet()
                case .browse: BrowseSheet()
                }
            }
            .environment(model)
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourSheet)) { note in
            let name = note.object as? String
            if name == Sheet.search.rawValue && size != .regular { return }
            sheet = name.flatMap(Sheet.init(rawValue:))
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourDrawer)) { _ in drawer = true }
    }
}

/// The iPad: the lists beside the open conversation. The list's selection is the screen's own.
struct SplitLayout: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: Sheet?
    @Binding var drawer: Bool
    @State private var selection: String?
    @State private var columns = NavigationSplitViewVisibility.all

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            HomeList(selected: selection, sheet: $sheet, drawer: $drawer) { selection = $0 }
        } detail: {
            NavigationStack {
                if selection == AppModel.assistantRoute {
                    AssistantScreen()
                } else if let selection, model.conversation?.channel == selection {
                    ConversationScreen(thread: false)
                        .id(selection)
                } else if selection != nil {
                    Color(uiColor: .systemBackground)
                } else {
                    EmptyConversation()
                }
            }
        }
        .navigationSplitViewStyle(.balanced)
        .onAppear { selection = model.sidebar.selected }
        .onChange(of: model.sidebar.selected) { _, new in
            if let new, new != selection { selection = new }
        }
        .onChange(of: selection) { old, new in
            if new == AppModel.assistantRoute {
                if !model.assistantInMain { model.engine.openAssistant(chat: nil) }
                return
            }
            if old == AppModel.assistantRoute && model.assistantInMain { model.engine.closeAssistant() }
            if let new, new != model.sidebar.selected || model.conversation?.channel != new { model.engine.open(channel: new) }
        }
        .onChange(of: model.assistantInMain) { _, inMain in
            if inMain { selection = AppModel.assistantRoute } else if selection == AppModel.assistantRoute { selection = model.sidebar.selected }
        }
    }
}

/// The iPhone: it starts on the home tab, as Slack does, and shows a conversation opened from
/// elsewhere (a push, a banner, a search hit) in the tab it is in.
struct PhoneLayout: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: Sheet?
    @Binding var drawer: Bool
    @State private var tab: PhoneTab = .home
    @State private var homePath: [String] = []
    @State private var directPath: [String] = []
    @State private var activityPath: [String] = []

    var body: some View {
        TabView(selection: $tab) {
            Tab(L("Home"), systemImage: "house.fill", value: PhoneTab.home) {
                NavigationStack(path: $homePath) {
                    HomeList(selected: nil, sheet: $sheet, drawer: $drawer) { open($0, in: .home) }
                        .navigationDestination(for: String.self) { ConversationHost(id: $0) }
                }
            }
            .badge(Int(homeCount))
            Tab(L("DMs"), systemImage: "bubble.left.and.bubble.right.fill", value: PhoneTab.direct) {
                NavigationStack(path: $directPath) {
                    DirectList(sheet: $sheet) { open($0, in: .direct) }
                        .navigationDestination(for: String.self) { ConversationHost(id: $0) }
                }
            }
            .badge(Int(directCount))
            Tab(L("Activity"), systemImage: "bell.fill", value: PhoneTab.activity) {
                NavigationStack(path: $activityPath) {
                    ActivityList { openNotice($0) }
                        .navigationDestination(for: String.self) { ConversationHost(id: $0) }
                }
            }
            .badge(Int(model.activity.unread))
            Tab(L("You"), systemImage: "person.crop.circle", value: PhoneTab.you) {
                NavigationStack { YouView() }
            }
            Tab(value: PhoneTab.search, role: .search) {
                SearchSheet(inTab: true, active: tab == .search)
            }
        }
        .onChange(of: model.shown) { _, shown in
            if let shown { follow(shown.channel) }
        }
        .onChange(of: model.assistantInMain) { _, inMain in
            if inMain {
                showAssistant()
            } else {
                let route = AppModel.assistantRoute
                homePath.removeAll { $0 == route }
                directPath.removeAll { $0 == route }
                activityPath.removeAll { $0 == route }
            }
        }
        .onChange(of: homePath) { _, _ in assistantLeft() }
        .onChange(of: directPath) { _, _ in assistantLeft() }
        .onChange(of: activityPath) { _, _ in assistantLeft() }
        .onReceive(NotificationCenter.default.publisher(for: .tourSheet)) { note in
            if (note.object as? String) == Sheet.search.rawValue {
                tab = .search
            } else if tab == .search {
                tab = .home
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourHome)) { _ in
            tab = .home
            homePath = []
            directPath = []
            activityPath = []
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourActivity)) { _ in tab = .activity }
    }

    private var homeCount: UInt32 {
        model.rows.filter { $0.kind == .channel || $0.kind == .private }.reduce(0) { $0 + $1.mentions }
    }

    private var directCount: UInt32 {
        model.rows.filter { ($0.kind == .direct || $0.kind == .group) && !$0.muted }.reduce(0) { $0 + max($1.unread, $1.mentions) }
    }

    private func open(_ id: String, in tab: PhoneTab) {
        if tab == .direct { directPath = [id] } else { homePath = [id] }
        if id == AppModel.assistantRoute {
            if !model.assistantInMain { model.engine.openAssistant(chat: nil) }
        } else if model.sidebar.selected != id || model.conversation?.channel != id {
            model.engine.open(channel: id)
        }
    }

    /// The assistant took the main screen (from its row, or opened large from over a
    /// conversation): its screen goes on top of the tab in front, so Back returns to where it was.
    private func showAssistant() {
        let route = AppModel.assistantRoute
        switch tab {
        case .direct: if directPath.last != route { directPath.append(route) }
        case .activity: if activityPath.last != route { activityPath.append(route) }
        case .home: if homePath.last != route { homePath.append(route) }
        case .you, .search:
            tab = .direct
            directPath = [route]
        }
    }

    /// The person went back from the assistant's screen: it leaves the main screen in the engine too.
    private func assistantLeft() {
        let route = AppModel.assistantRoute
        if model.assistantInMain && ![homePath, directPath, activityPath].contains(where: { $0.contains(route) }) {
            model.engine.closeAssistant()
        }
    }

    /// The engine opens what the notification is about; the conversation is pushed on this tab.
    private func openNotice(_ notice: NoticeView) {
        if let channel = notice.channel {
            activityPath = [channel]
        } else {
            model.awaitingPush = true
        }
        model.engine.openNotice(id: notice.id)
    }

    private func follow(_ id: String) {
        switch tab {
        case .direct:
            if directPath.last != id { directPath = [id] }
        case .activity:
            if activityPath.last != id { activityPath = [id] }
        case .home:
            if homePath.last != id { homePath = [id] }
        case .you, .search:
            tab = .home
            if homePath.last != id { homePath = [id] }
        }
    }
}

/// A conversation pushed on a tab's stack; it shows once the engine has it open.
struct ConversationHost: View {
    @Environment(AppModel.self) private var model
    let id: String

    var body: some View {
        if id == AppModel.assistantRoute {
            AssistantScreen()
        } else if model.conversation?.channel == id {
            ConversationScreen(thread: false).id(id)
        } else {
            Color(uiColor: .systemBackground)
                .toolbar(.hidden, for: .tabBar)
        }
    }
}

struct EmptyConversation: View {
    var body: some View {
        ContentUnavailableView(L("No conversation selected"), systemImage: "bubble.left.and.bubble.right", description: Text(L("Pick a channel or direct message on the left.")))
    }
}

// MARK: Home

private struct RowGroup: Identifiable {
    let id: String
    let title: String
    let rows: [RowView]
}

/// The workspace's conversations as in Slack's home: what is unread on top, then the sections,
/// each folding away on a tap of its title.
struct HomeList: View {
    @Environment(AppModel.self) private var model
    let selected: String?
    @Binding var sheet: Sheet?
    @Binding var drawer: Bool
    let open: (String) -> Void
    @State private var folded: Set<String> = []

    var body: some View {
        List {
            QuickTiles(sheet: $sheet, open: open)
                .listRowInsets(EdgeInsets())
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            if !model.account.online || model.account.problem != nil {
                Label(model.account.problem ?? L("Offline – messages go out as soon as you are connected"), systemImage: "wifi.slash")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .listRowSeparator(.hidden)
            }
            ForEach(groups) { group in
                Section {
                    if !folded.contains(group.id) {
                        if group.id == "direct" && model.assistant.available {
                            AssistantRow(size: 24) { open(AppModel.assistantRoute) }
                                .listRowBackground(selected == AppModel.assistantRoute ? Color.accentColor.opacity(0.15) : nil)
                        }
                        ForEach(group.rows, id: \.id) { row in
                            HomeRow(row: row, selected: row.id == selected) { open(row.id) }
                        }
                        if group.id == "channels" {
                            Menu {
                                Button { sheet = .newChannel } label: { Label(L("New channel"), systemImage: "plus") }
                                Button { sheet = .browse } label: { Label(L("Browse channels"), systemImage: "number") }
                            } label: {
                                AddRow(title: L("Add channel"))
                            }
                            .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                            .listRowSeparator(.hidden)
                            .listRowBackground(Color.clear)
                        } else if group.id == "direct" {
                            Button { sheet = .newDirect } label: { AddRow(title: L("Write a direct message")) }
                                .buttonStyle(.plain)
                                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                                .listRowSeparator(.hidden)
                                .listRowBackground(Color.clear)
                        }
                    }
                } header: {
                    SectionHeader(title: group.title, folded: folded.contains(group.id)) {
                        Haptics.pick()
                        withAnimation(.snappy(duration: 0.22)) {
                            if folded.contains(group.id) { folded.remove(group.id) } else { folded.insert(group.id) }
                        }
                    }
                }
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(.compact)
        .environment(\.defaultMinListRowHeight, 36)
        .overlay {
            if !model.sidebar.loaded && model.sidebar.sections.isEmpty { ProgressView() }
        }
        .overlay(alignment: .bottomTrailing) { ComposeButton(sheet: $sheet) }
        .refreshable { model.engine.wake() }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { WorkspaceButton(drawer: $drawer, title: title) }
            ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1) }
            ToolbarItem(placement: .topBarTrailing) { YouMenu() }
        }
        .animation(.snappy(duration: 0.2), value: model.sidebar.sections)
    }

    private var title: String {
        model.sidebar.workspace.isEmpty ? "OpenTeams" : model.sidebar.workspace
    }

    private var groups: [RowGroup] {
        let unread = model.rows.filter { !$0.muted && ($0.unread > 0 || $0.mentions > 0) && $0.id != selected }
        let moved = Set(unread.map(\.id))
        var out: [RowGroup] = []
        if !unread.isEmpty { out.append(RowGroup(id: "unread", title: L("Unread"), rows: unread)) }
        for section in model.sidebar.sections {
            out.append(RowGroup(id: section.id, title: section.title, rows: section.rows.filter { !moved.contains($0.id) }))
        }
        return out
    }
}

private struct SectionHeader: View {
    let title: String
    let folded: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .rotationEffect(.degrees(folded ? 0 : 90))
                Spacer()
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .textCase(nil)
        .accessibilityLabel(title)
        .accessibilityValue(folded ? L("Collapsed") : L("Expanded"))
    }
}

private struct AddRow: View {
    let title: String
    @ScaledMetric(relativeTo: .body) private var iconWidth: CGFloat = 26

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "plus")
                .font(.body.weight(.medium))
                .frame(width: iconWidth)
            Text(title).font(.body)
            Spacer()
        }
        // Set here, not inherited: as a menu's label the row would otherwise be drawn paler.
        .foregroundStyle(Color.secondary)
        .padding(.vertical, 6)
        .contentShape(Rectangle())
    }
}

/// Shortcuts above the lists: catching up opens the next unread conversation.
private struct QuickTiles: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: Sheet?
    let open: (String) -> Void

    var body: some View {
        let unread = model.rows.filter { !$0.muted && ($0.unread > 0 || $0.mentions > 0) }
        let mentioned = model.rows.filter { $0.mentions > 0 }
        let mentions = mentioned.reduce(0) { $0 + Int($1.mentions) }
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                Tile(icon: "tray.full", title: L("Catch up"), detail: unread.isEmpty ? L("All read") : L("%@ new", String(unread.count)), lit: !unread.isEmpty) {
                    if let first = unread.first { open(first.id) }
                }
                Tile(icon: "at", title: L("Mentions"), detail: mentions == 0 ? L("None new") : L("%@ new", String(mentions)), lit: mentions > 0) {
                    if let first = mentioned.first { open(first.id) }
                }
                Tile(icon: "number", title: L("Channels"), detail: L("Browse"), lit: false) { sheet = .browse }
                Tile(icon: "person.2", title: L("People"), detail: L("New message"), lit: false) { sheet = .newDirect }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
        }
    }
}

private struct Tile: View {
    let icon: String
    let title: String
    let detail: String
    let lit: Bool
    let action: () -> Void
    @ScaledMetric(relativeTo: .subheadline) private var width: CGFloat = 112

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Button {
            Haptics.tap()
            action()
        } label: {
            VStack(alignment: .leading, spacing: 8) {
                Image(systemName: icon)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Color.primary)
                    .overlay(alignment: .topTrailing) {
                        if lit { Circle().fill(Color.accentColor).frame(width: 7, height: 7).offset(x: 5, y: -3) }
                    }
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.subheadline.weight(.semibold))
                    Text(detail).font(.footnote).foregroundStyle(.secondary)
                }
            }
            .lineLimit(1)
            .frame(width: width, alignment: .leading)
            .padding(12)
            .background(shape.fill(Color(uiColor: .secondarySystemBackground)))
            .overlay(shape.strokeBorder(Color.primary.opacity(0.12)))
        }
        .buttonStyle(Pressable())
    }
}

/// Shrinks a little under the finger.
struct Pressable: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
            .opacity(configuration.isPressed ? 0.85 : 1)
            .animation(.spring(response: 0.2, dampingFraction: 0.7), value: configuration.isPressed)
    }
}

/// A row that darkens under the finger, across the row's whole width.
private struct RowPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(Color.primary.opacity(configuration.isPressed ? 0.08 : 0).padding(.horizontal, -20))
    }
}

private struct ComposeButton: View {
    @Binding var sheet: Sheet?

    var body: some View {
        Menu {
            Button { sheet = .newDirect } label: { Label(L("New direct message"), systemImage: "person.badge.plus") }
            Button { sheet = .newChannel } label: { Label(L("New channel"), systemImage: "number") }
            Button { sheet = .browse } label: { Label(L("Browse channels"), systemImage: "list.bullet") }
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 24, weight: .regular))
                .foregroundStyle(Color.primary)
                .frame(width: 58, height: 58)
                .composeBackground()
        }
        .accessibilityLabel(L("New"))
        .padding(.trailing, 18)
        .padding(.bottom, 18)
    }
}

struct WorkspaceButton: View {
    @Environment(AppModel.self) private var model
    @Binding var drawer: Bool
    let title: String

    var body: some View {
        Button {
            Haptics.tap()
            drawer = true
        } label: {
            HStack(spacing: 10) {
                Group {
                    if let current = model.account.workspaces.first(where: { $0.id == model.account.current }) {
                        WorkspaceTile(workspace: current, size: 30)
                    } else {
                        Image("Logo").resizable().frame(width: 30, height: 30).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
                .overlay(alignment: .topTrailing) {
                    if otherAttention > 0 {
                        Circle().fill(Color.red).frame(width: 10, height: 10)
                            .overlay(Circle().strokeBorder(Color.white, lineWidth: 1.5))
                            .offset(x: 3, y: -3)
                    }
                }
                Text(title)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                    .frame(maxWidth: 230, alignment: .leading)
            }
        }
        .accessibilityLabel(L("Workspaces"))
    }

    private var otherAttention: UInt32 {
        model.account.workspaces.filter { $0.id != model.account.current }.reduce(0) { $0 + $1.attention }
    }
}

struct YouMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            if let me = model.account.person {
                Section(me.name) {
                    Button { model.editingStatus = true } label: { StatusButtonLabel() }
                    Button { openNotificationSettings() } label: { NotificationSettingsLabel() }
                }
            }
            AppearancePicker()
            if !model.demo {
                Button(role: .destructive) { model.engine.signOut() } label: {
                    Label(L("Sign out"), systemImage: "rectangle.portrait.and.arrow.right")
                }
            }
        } label: {
            if let me = model.account.person {
                Avatar(person: me, size: 30)
                    .overlay(alignment: .bottomTrailing) { Presence(online: model.account.online, size: 10) }
            } else {
                Image(systemName: "person.crop.circle")
            }
        }
        .accessibilityLabel(L("You"))
    }
}

@MainActor
func openNotificationSettings() {
    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
}

/// The way to the system's notification settings for the app. A plain bell, not one with a dot:
/// it leads out of the app, it does not hold anything new.
struct NotificationSettingsLabel: View {
    var body: some View {
        Label(L("Notification settings"), systemImage: "bell")
    }
}

struct Presence: View {
    let online: Bool
    var size: CGFloat = 9

    var body: some View {
        Circle()
            .fill(online ? Color.green : Color(uiColor: .systemGray3))
            .frame(width: size, height: size)
            .overlay(Circle().strokeBorder(Color(uiColor: .systemBackground), lineWidth: size * 0.2))
            .offset(x: size * 0.25, y: size * 0.25)
    }
}

/// The count of something new, red as the tab badges and the desktop apps draw it; it pops
/// briefly when the count rises.
struct Badge: View {
    let count: UInt32
    @State private var bump = false
    @ScaledMetric(relativeTo: .caption) private var side: CGFloat = 20

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(.caption.weight(.bold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.horizontal, 6)
            .frame(minWidth: side, minHeight: side)
            .background(Color.red, in: Capsule())
            .contentTransition(.numericText())
            .scaleEffect(bump ? 1.25 : 1)
            .animation(.snappy(duration: 0.2), value: count)
            .onChange(of: count) { old, new in
                guard new > old, !UIAccessibility.isReduceMotionEnabled else { return }
                withAnimation(.spring(response: 0.16, dampingFraction: 0.5)) { bump = true }
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(150))
                    withAnimation(.spring(response: 0.35, dampingFraction: 0.55)) { bump = false }
                }
            }
    }
}

struct HomeRow: View {
    @Environment(AppModel.self) private var model
    let row: RowView
    let selected: Bool
    let open: () -> Void
    @ScaledMetric(relativeTo: .body) private var icon: CGFloat = 24

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                RowIcon(row: row, size: icon).frame(width: icon + 2)
                // Weight alone tells unread from read: a paler read row would fall under 4.5:1.
                Text(row.title)
                    .font(.body.weight(bold ? .semibold : .regular))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                if let person = row.person { StatusEmoji(person: person).font(.subheadline) }
                Spacer(minLength: 4)
                if row.huddle {
                    Image(systemName: "headphones").font(.caption.weight(.semibold)).foregroundStyle(.green)
                        .accessibilityLabel(L("Huddle going on"))
                }
                if row.muted {
                    Image(systemName: "bell.slash").font(.caption).foregroundStyle(.tertiary)
                }
                if count > 0 {
                    Badge(count: count).transition(.scale(scale: 0.4).combined(with: .opacity))
                }
            }
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPress())
        .animation(.spring(response: 0.3, dampingFraction: 0.6), value: count > 0)
        .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
        .listRowSeparator(.hidden)
        .listRowBackground(selected ? Color.accentColor.opacity(0.16) : Color.clear)
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { model.engine.mute(channel: row.id, muted: !row.muted) } label: {
                Label(row.muted ? L("Sound on") : L("Silent"), systemImage: row.muted ? "bell" : "bell.slash")
            }
            .tint(.gray)
        }
        .swipeActions(edge: .leading) {
            Button { model.engine.star(channel: row.id, starred: !row.starred) } label: {
                Label(row.starred ? L("Remove") : L("Star"), systemImage: row.starred ? "star.slash" : "star")
            }
            .tint(.yellow)
        }
        .contextMenu {
            Button { model.engine.star(channel: row.id, starred: !row.starred) } label: {
                Label(row.starred ? L("Unstar") : L("Star"), systemImage: "star")
            }
            Button { model.engine.mute(channel: row.id, muted: !row.muted) } label: {
                Label(row.muted ? L("Unmute") : L("Mute"), systemImage: "bell.slash")
            }
            if row.kind == .channel || row.kind == .private {
                Divider()
                Button(role: .destructive) { model.engine.leave(channel: row.id) } label: {
                    Label(L("Leave channel"), systemImage: "rectangle.portrait.and.arrow.right")
                }
            }
        }
    }

    private var bold: Bool { (row.unread > 0 || row.mentions > 0) && !row.muted }

    private var count: UInt32 {
        if row.mentions > 0 { return row.mentions }
        return (row.kind == .direct || row.kind == .group) && !row.muted ? row.unread : 0
    }
}

struct RowIcon: View {
    let row: RowView
    var size: CGFloat = 24

    var body: some View {
        switch row.kind {
        case .channel:
            Image(systemName: "number").font(.system(size: size * 0.72, weight: .semibold)).foregroundStyle(.secondary)
        case .private:
            Image(systemName: "lock.fill").font(.system(size: size * 0.66, weight: .semibold)).foregroundStyle(.secondary)
        case .group:
            RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                .fill(Color(uiColor: .tertiarySystemFill))
                .frame(width: size, height: size)
                .overlay(Image(systemName: "person.2.fill").font(.system(size: size * 0.42)).foregroundStyle(.secondary))
        case .direct:
            if let person = row.person {
                Avatar(person: person, size: size)
                    .overlay(alignment: .bottomTrailing) { Presence(online: person.online, size: size * 0.38) }
            } else {
                Image(systemName: "person.fill").foregroundStyle(.secondary)
            }
        }
    }
}

// MARK: Direct messages

struct DirectList: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: Sheet?
    let open: (String) -> Void

    var body: some View {
        let rows = model.sidebar.direct
        List {
            if model.assistant.available {
                AssistantRow { open(AppModel.assistantRoute) }
            }
            ForEach(rows, id: \.id) { row in
                DirectRow(row: row) { open(row.id) }
            }
        }
        .listStyle(.plain)
        .overlay {
            if rows.isEmpty && model.sidebar.loaded && !model.assistant.available {
                ContentUnavailableView {
                    Label(L("No direct messages yet"), systemImage: "bubble.left.and.bubble.right")
                } description: {
                    Text(L("Write to someone in your workspace."))
                } actions: {
                    Button(L("New message")) { sheet = .newDirect }.primaryButton()
                }
            }
        }
        .refreshable { model.engine.wake() }
        .navigationTitle(L("Direct messages"))
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { sheet = .newDirect } label: { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel(L("New direct message"))
            }
        }
    }
}

private struct DirectRow: View {
    @Environment(AppModel.self) private var model
    let row: RowView
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                RowIcon(row: row, size: 44)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(row.title)
                            .font(.body.weight(unread ? .semibold : .regular))
                            .lineLimit(1)
                        if let person = row.person { StatusEmoji(person: person).font(.subheadline) }
                    }
                    Text(subtitle)
                        .font(.subheadline)
                        .foregroundStyle(unread && !row.preview.isEmpty ? .primary : .secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                VStack(alignment: .trailing, spacing: 4) {
                    Text(row.when).font(.caption).foregroundStyle(unread ? .primary : .secondary).lineLimit(1)
                    if unread && row.unread > 0 { Badge(count: row.unread) }
                }
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPress())
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { model.engine.mute(channel: row.id, muted: !row.muted) } label: {
                Label(row.muted ? L("Sound on") : L("Silent"), systemImage: row.muted ? "bell" : "bell.slash")
            }
            .tint(.gray)
        }
    }

    private var unread: Bool { row.unread > 0 && !row.muted }

    /// What was said last, as in Slack; before anything was, who they are reachable as.
    private var subtitle: String {
        if !row.preview.isEmpty { return row.preview }
        if row.kind == .group { return L("Group") }
        guard let person = row.person else { return "" }
        return person.online ? L("Active") : L("Away")
    }
}

// MARK: Activity

/// Slack's Activity: the person's notifications here, the newest first. A tap opens what one is
/// about and marks it read; swiping down reads them again.
struct ActivityList: View {
    @Environment(AppModel.self) private var model
    let open: (NoticeView) -> Void
    @AppStorage("activityUnreadOnly") private var unreadOnly = false

    var body: some View {
        let items = model.activity.items.filter { !unreadOnly || $0.unread }
        List {
            ForEach(items, id: \.id) { notice in
                NoticeRow(notice: notice) { open(notice) }
            }
        }
        .listStyle(.plain)
        .overlay {
            if !model.activity.loaded {
                ProgressView()
            } else if items.isEmpty {
                ContentUnavailableView(
                    L("No activity"),
                    systemImage: "bell",
                    description: Text(L("Mentions, replies in your threads and direct messages show up here."))
                )
            }
        }
        .refreshable { model.engine.wake() }
        .navigationTitle(L("Activity"))
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Toggle(L("Unread only"), isOn: $unreadOnly)
                    Button(L("Mark all as read"), systemImage: "checkmark.circle") { model.engine.readAllNotices() }
                        .disabled(model.activity.unread == 0)
                } label: {
                    Image(systemName: unreadOnly ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
                }
                .accessibilityLabel(L("Unread only"))
            }
        }
    }
}

private struct NoticeRow: View {
    let notice: NoticeView
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(alignment: .top, spacing: 12) {
                Group {
                    if let sender = notice.sender {
                        Avatar(person: sender, size: 40)
                    } else {
                        Image(systemName: "bell.fill").foregroundStyle(.secondary).frame(width: 40, height: 40)
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(notice.title)
                            .font(.body.weight(notice.unread ? .semibold : .regular))
                            .lineLimit(2)
                        Spacer(minLength: 6)
                        Text(notice.when).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    if !notice.body.isEmpty {
                        Text(notice.body).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                    }
                }
            }
            .padding(.vertical, 4)
            .overlay(alignment: .leading) {
                if notice.unread {
                    Circle().fill(Color.accentColor).frame(width: 8, height: 8).offset(x: -14).accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPress())
        .accessibilityLabel(notice.unread ? L("Unread: %@", notice.title) : notice.title)
    }
}

// MARK: You

struct YouView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            if let me = model.account.person {
                Section {
                    HStack(spacing: 14) {
                        Avatar(person: me, size: 56)
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 6) {
                                Text(me.name)
                                StatusEmoji(person: me)
                            }
                            .font(.title3.weight(.semibold))
                            HStack(spacing: 6) {
                                let busy = model.account.online && model.account.status?.busy == true
                                Circle().fill(busy ? Color.red : model.account.online ? Color.green : Color(uiColor: .systemGray3)).frame(width: 8, height: 8)
                                Text(busy ? L("Busy") : model.account.online ? L("Active") : L("Offline")).font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
            Section(L("Workspaces")) {
                ForEach(model.account.workspaces, id: \.id) { w in
                    Button {
                        Haptics.pick()
                        model.engine.selectWorkspace(id: w.id)
                    } label: {
                        HStack(spacing: 12) {
                            WorkspaceTile(workspace: w, size: 32)
                            Text(w.name).foregroundStyle(.primary)
                            Spacer()
                            if w.attention > 0 { Badge(count: w.attention) }
                            if w.id == model.account.current {
                                Image(systemName: "checkmark").fontWeight(.semibold).foregroundStyle(Color.accentColor)
                            }
                        }
                    }
                }
            }
            Section {
                Button { model.editingStatus = true } label: { StatusButtonLabel() }
                Button { openNotificationSettings() } label: {
                    HStack {
                        NotificationSettingsLabel()
                        Spacer()
                        Image(systemName: "arrow.up.forward").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                    }
                }
                AppearancePicker()
            }
            if !model.demo {
                Section {
                    Button(role: .destructive) { model.engine.signOut() } label: {
                        Label(L("Sign out"), systemImage: "rectangle.portrait.and.arrow.right")
                    }
                }
            }
            Section {
            } footer: {
                Text("OpenTeams \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "") (\(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""))")
                    .frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(L("You"))
    }
}

// MARK: Workspaces

/// The workspaces, sliding in from the leading edge over everything, as in Slack.
struct WorkspaceDrawer: View {
    @Environment(AppModel.self) private var model
    @Binding var open: Bool
    @GestureState private var drag: CGFloat = 0

    var body: some View {
        GeometryReader { geo in
            let width = min(geo.size.width * 0.84, 380)
            ZStack(alignment: .leading) {
                Color.black
                    .opacity(open ? 0.45 : 0)
                    .ignoresSafeArea()
                    .onTapGesture { close() }
                panel
                    .frame(width: width)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .background {
                        UnevenRoundedRectangle(bottomTrailingRadius: 28, topTrailingRadius: 28, style: .continuous)
                            .fill(Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? .secondarySystemBackground : .systemBackground }))
                            .shadow(color: .black.opacity(0.25), radius: 20)
                            .ignoresSafeArea()
                    }
                    .offset(x: open ? min(0, drag) : -width - 40)
                    .gesture(
                        DragGesture(minimumDistance: 10)
                            .updating($drag) { value, state, _ in state = value.translation.width }
                            .onEnded { value in
                                if value.translation.width < -width / 4 || value.predictedEndTranslation.width < -width / 2 { close() }
                            }
                    )
            }
        }
        .allowsHitTesting(open)
        .accessibilityHidden(!open)
        .animation(.spring(response: 0.36, dampingFraction: 0.86), value: open)
        .animation(.interactiveSpring(), value: drag)
    }

    private var panel: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(L("Workspaces"))
                .font(.title2.weight(.bold))
                .padding(.horizontal, 20)
                .padding(.top, 16)
                .padding(.bottom, 12)
            ScrollView {
                VStack(spacing: 4) {
                    ForEach(model.account.workspaces, id: \.id) { w in
                        WorkspaceEntry(workspace: w, current: w.id == model.account.current) {
                            Haptics.pick()
                            if w.id != model.account.current { model.engine.selectWorkspace(id: w.id) }
                            close()
                        }
                    }
                }
                .padding(.horizontal, 10)
            }
            Divider()
            VStack(spacing: 0) {
                DrawerAction(
                    icon: model.account.status?.busy == true ? "minus.circle" : "face.smiling",
                    title: model.account.status.map(statusLine).flatMap { $0.isEmpty ? nil : $0 } ?? L("Set status"),
                    destructive: false
                ) {
                    close()
                    model.editingStatus = true
                }
                DrawerAction(icon: "bell", title: L("Notification settings"), destructive: false) { openNotificationSettings() }
                if !model.demo {
                    DrawerAction(icon: "rectangle.portrait.and.arrow.right", title: L("Sign out"), destructive: true) {
                        close()
                        model.engine.signOut()
                    }
                }
            }
            .padding(.vertical, 8)
        }
    }

    private func close() {
        open = false
    }
}

private struct WorkspaceEntry: View {
    let workspace: WorkspaceView
    let current: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                WorkspaceTile(workspace: workspace, size: 48)
                    .padding(3)
                    .overlay {
                        if current {
                            RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.primary, lineWidth: 2)
                        }
                    }
                    .overlay(alignment: .topTrailing) {
                        if workspace.attention > 0 { Badge(count: workspace.attention).offset(x: 8, y: -6) }
                    }
                Text(workspace.name)
                    .font(.headline)
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(10)
            .background(current ? Color.primary.opacity(0.06) : Color.clear, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(Pressable())
        .accessibilityAddTraits(current ? .isSelected : [])
    }
}

private struct DrawerAction: View {
    let icon: String
    let title: String
    let destructive: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                Image(systemName: icon).frame(width: 26)
                Text(title)
                Spacer()
            }
            .font(.body)
            .foregroundStyle(destructive ? Color.red : Color.primary)
            .padding(.horizontal, 20)
            .padding(.vertical, 12)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowPress())
    }
}

private extension View {
    /// The compose button floats like the tab bar beside it: clear glass where the system has it.
    @ViewBuilder func composeBackground() -> some View {
        if #available(iOS 26, *) {
            glassEffect(.regular.interactive(), in: Circle())
        } else {
            background(.regularMaterial, in: Circle())
                .overlay(Circle().strokeBorder(Color.primary.opacity(0.12)))
                .shadow(color: .black.opacity(0.2), radius: 10, y: 4)
        }
    }
}
