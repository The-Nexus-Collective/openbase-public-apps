import SwiftUI

enum Sheet: String, Identifiable {
    case search, newChannel, newDirect, browse
    var id: String { rawValue }
}

/// The conversations beside the open one on an iPad, one above the other on an iPhone. The
/// list's selection is the screen's own: going back leaves the engine's conversation open (it
/// opens again at once) but tells it the person no longer looks at it.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var size
    @State private var selection: String?
    @State private var sheet: Sheet?
    @State private var columns = NavigationSplitViewVisibility.all

    var body: some View {
        NavigationSplitView(columnVisibility: $columns) {
            SidebarList(selection: $selection, sheet: $sheet)
        } detail: {
            NavigationStack {
                if let selection, model.conversation?.channel == selection {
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
        .sheet(item: $sheet) { sheet in
            Group {
                switch sheet {
                case .search: SearchSheet()
                case .newChannel: NewChannelSheet()
                case .newDirect: NewDirectSheet()
                case .browse: BrowseSheet()
                }
            }
            .environment(model)
        }
        .onAppear {
            if size == .regular { selection = model.sidebar.selected }
        }
        .onChange(of: model.sidebar.selected) { _, new in
            if let new, new != selection { selection = new }
        }
        .onChange(of: selection) { _, new in
            if let new, new != model.sidebar.selected { model.engine.open(channel: new) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourSheet)) { note in
            sheet = (note.object as? String).flatMap(Sheet.init(rawValue:))
        }
    }
}

struct EmptyConversation: View {
    var body: some View {
        ContentUnavailableView("Kein Gespräch gewählt", systemImage: "bubble.left.and.bubble.right", description: Text("Wähle links einen Kanal oder eine Direktnachricht."))
    }
}

struct SidebarList: View {
    @Environment(AppModel.self) private var model
    @Binding var selection: String?
    @Binding var sheet: Sheet?

    var body: some View {
        List(selection: $selection) {
            if !model.account.online || model.account.problem != nil {
                Section {
                    Label(model.account.problem ?? "Offline – Nachrichten gehen raus, sobald die Verbindung da ist", systemImage: "wifi.slash")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            ForEach(model.sidebar.sections, id: \.id) { section in
                Section(section.title) {
                    ForEach(section.rows, id: \.id) { row in
                        SidebarRow(row: row).tag(row.id)
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .overlay {
            if !model.sidebar.loaded && model.sidebar.sections.isEmpty { ProgressView() }
        }
        .refreshable { model.engine.wake() }
        .navigationTitle(model.sidebar.workspace.isEmpty ? "OpenTeams" : model.sidebar.workspace)
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) { WorkspaceMenu() }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { sheet = .search } label: { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel("Suchen")
                Menu {
                    Button { sheet = .newDirect } label: { Label("Neue Direktnachricht", systemImage: "person.badge.plus") }
                    Button { sheet = .newChannel } label: { Label("Neuer Kanal", systemImage: "number") }
                    Button { sheet = .browse } label: { Label("Kanäle durchsuchen", systemImage: "list.bullet") }
                } label: {
                    Image(systemName: "square.and.pencil")
                }
                .accessibilityLabel("Neu")
            }
        }
        .animation(.snappy(duration: 0.2), value: model.sidebar.sections)
    }
}

struct WorkspaceMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            ForEach(model.account.workspaces, id: \.id) { w in
                Button {
                    Haptics.pick()
                    model.engine.selectWorkspace(id: w.id)
                } label: {
                    if w.id == model.account.current {
                        Label(w.name, systemImage: "checkmark")
                    } else {
                        Text(w.attention > 0 ? "\(w.name) (\(w.attention))" : w.name)
                    }
                }
            }
            if !model.demo {
                Divider()
                Button("Abmelden", role: .destructive) { model.engine.signOut() }
            }
        } label: {
            if let current = model.account.workspaces.first(where: { $0.id == model.account.current }) {
                WorkspaceTile(workspace: current, size: 28)
                    .overlay(alignment: .topTrailing) {
                        if otherAttention > 0 {
                            Circle().fill(Color.red).frame(width: 9, height: 9).offset(x: 3, y: -3)
                        }
                    }
            } else {
                Image(systemName: "building.2")
            }
        }
        .accessibilityLabel("Workspace wechseln")
    }

    private var otherAttention: UInt32 {
        model.account.workspaces.filter { $0.id != model.account.current }.reduce(0) { $0 + $1.attention }
    }
}

/// The count of something new; it pops briefly when the count rises.
struct Badge: View {
    let count: UInt32
    @State private var bump = false

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(.system(size: 12, weight: .bold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.horizontal, 6)
            .frame(minWidth: 20, minHeight: 20)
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

struct SidebarRow: View {
    @Environment(AppModel.self) private var model
    let row: RowView

    var body: some View {
        HStack(spacing: 10) {
            icon.frame(width: 26)
            Text(row.title)
                .fontWeight(row.unread > 0 && !row.muted ? .semibold : .regular)
                .foregroundStyle(row.muted ? .secondary : .primary)
                .lineLimit(1)
            Spacer(minLength: 4)
            if row.starred { Image(systemName: "star.fill").font(.caption2).foregroundStyle(.yellow) }
            if row.mentions > 0 || (row.unread > 0 && (row.kind == .direct || row.kind == .group) && !row.muted) {
                Badge(count: row.mentions > 0 ? row.mentions : row.unread).transition(.scale(scale: 0.4).combined(with: .opacity))
            }
        }
        .animation(.spring(response: 0.3, dampingFraction: 0.6), value: row.mentions + row.unread > 0)
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { model.engine.mute(channel: row.id, muted: !row.muted) } label: {
                Label(row.muted ? "Laut" : "Stumm", systemImage: row.muted ? "bell" : "bell.slash")
            }
            .tint(.indigo)
        }
        .swipeActions(edge: .leading) {
            Button { model.engine.star(channel: row.id, starred: !row.starred) } label: {
                Label(row.starred ? "Entfernen" : "Markieren", systemImage: row.starred ? "star.slash" : "star")
            }
            .tint(.yellow)
        }
        .contextMenu {
            Button { model.engine.star(channel: row.id, starred: !row.starred) } label: {
                Label(row.starred ? "Markierung entfernen" : "Markieren", systemImage: "star")
            }
            Button { model.engine.mute(channel: row.id, muted: !row.muted) } label: {
                Label(row.muted ? "Stummschaltung aufheben" : "Stummschalten", systemImage: "bell.slash")
            }
            if row.kind == .channel || row.kind == .private {
                Divider()
                Button(role: .destructive) { model.engine.leave(channel: row.id) } label: {
                    Label("Kanal verlassen", systemImage: "rectangle.portrait.and.arrow.right")
                }
            }
        }
    }

    @ViewBuilder private var icon: some View {
        switch row.kind {
        case .channel: Image(systemName: "number").foregroundStyle(.secondary)
        case .private: Image(systemName: "lock").foregroundStyle(.secondary)
        case .group: Image(systemName: "person.2").foregroundStyle(.secondary)
        case .direct:
            if let person = row.person {
                Avatar(person: person, size: 24)
                    .overlay(alignment: .bottomTrailing) {
                        Circle()
                            .fill(person.online ? Color.green : Color.secondary.opacity(0.5))
                            .frame(width: 8, height: 8)
                            .overlay(Circle().strokeBorder(Color(uiColor: .systemBackground), lineWidth: 1.5))
                            .offset(x: 2, y: 2)
                    }
            } else {
                Image(systemName: "person").foregroundStyle(.secondary)
            }
        }
    }
}
