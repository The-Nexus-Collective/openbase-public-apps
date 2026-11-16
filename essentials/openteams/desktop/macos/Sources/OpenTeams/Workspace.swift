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
                SidebarPane(sheet: $sheet)
            }
            .navigationSplitViewColumnWidth(min: 260, ideal: 300, max: 420)
        } detail: {
            ConversationPane()
                .inspector(isPresented: $model.threadOpen) {
                    ThreadPane()
                        .inspectorColumnWidth(min: 320, ideal: 400, max: 640)
                }
        }
        .toolbar {
            ToolbarItem(placement: .principal) { SearchField() }
        }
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
                Banner(text: "Keine Verbindung – was du schreibst, wird gesendet, sobald sie wieder da ist.", symbol: "wifi.slash")
            }
        }
        .animation(.snappy, value: model.account.online)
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

    var body: some View {
        VStack(spacing: 10) {
            ForEach(model.account.workspaces, id: \.id) { w in
                WorkspaceTile(workspace: w, selected: w.id == model.account.current)
                    .onTapGesture { model.engine.selectWorkspace(id: w.id) }
                    .help(w.name)
            }
            Spacer()
            if let person = model.account.person {
                Menu {
                    Text(person.name)
                    if !model.demo {
                        Divider()
                        Button("Abmelden") { model.engine.signOut() }
                    }
                } label: {
                    Avatar(person: person, size: 30)
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
            }
        }
        .padding(.vertical, 12)
        .frame(width: 64)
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
            if workspace.attention > 0 {
                Badge(count: workspace.attention).offset(x: 6, y: -6)
            }
        }
        .frame(width: 48, height: 48)
        .contentShape(Rectangle())
        .onHover { hover = $0 }
        .animation(.snappy(duration: 0.18), value: hover)
        .animation(.snappy(duration: 0.18), value: selected)
    }
}

struct Badge: View {
    let count: UInt32

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(.system(size: 10, weight: .bold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.horizontal, 5)
            .frame(minWidth: 17, minHeight: 17)
            .background(Color.red, in: Capsule())
            .contentTransition(.numericText())
    }
}

struct Avatar: View {
    let person: PersonView
    var size: CGFloat = 36

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(Color(rgb: person.color).gradient)
            .frame(width: size, height: size)
            .overlay(
                Text(person.initials)
                    .font(.system(size: size * 0.4, weight: .semibold))
                    .foregroundStyle(.white)
            )
    }
}

struct SidebarPane: View {
    @Environment(AppModel.self) private var model
    @Binding var sheet: Sheet?

    var body: some View {
        let selection = Binding<String?>(
            get: { model.sidebar.selected },
            set: { id in if let id, id != model.sidebar.selected { model.engine.open(channel: id) } }
        )
        List(selection: selection) {
            ForEach(model.sidebar.sections, id: \.id) { section in
                Section {
                    ForEach(section.rows, id: \.id) { row in
                        SidebarRow(row: row).tag(row.id)
                    }
                } header: {
                    HStack {
                        Text(section.title)
                        Spacer()
                        if section.id == "channels" {
                            Menu {
                                Button("Neuer Kanal …") { sheet = .newChannel }
                                Button("Kanäle durchsuchen …") { sheet = .browse }
                            } label: {
                                Image(systemName: "plus")
                            }
                            .menuStyle(.borderlessButton)
                            .menuIndicator(.hidden)
                            .fixedSize()
                        } else if section.id == "direct" {
                            Button { sheet = .newDirect } label: { Image(systemName: "plus") }
                                .buttonStyle(.borderless)
                        }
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
        .navigationTitle(model.sidebar.workspace)
        .animation(.snappy(duration: 0.2), value: model.sidebar.sections)
    }
}

struct SidebarRow: View {
    @Environment(AppModel.self) private var model
    let row: RowView

    var body: some View {
        HStack(spacing: 8) {
            icon.frame(width: 20)
            Text(row.title)
                .fontWeight(row.unread > 0 && !row.muted ? .semibold : .regular)
                .foregroundStyle(row.muted ? .secondary : .primary)
                .lineLimit(1)
            Spacer(minLength: 4)
            if row.mentions > 0 || (row.unread > 0 && (row.kind == .direct || row.kind == .group) && !row.muted) {
                Badge(count: row.mentions > 0 ? row.mentions : row.unread)
            }
        }
        .contextMenu {
            Button(row.starred ? "Markierung entfernen" : "Markieren") { model.engine.star(channel: row.id, starred: !row.starred) }
            Button(row.muted ? "Stummschaltung aufheben" : "Stummschalten") { model.engine.mute(channel: row.id, muted: !row.muted) }
            if row.kind == .channel || row.kind == .private {
                Divider()
                Button("Kanal verlassen", role: .destructive) { model.engine.leave(channel: row.id) }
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
                Avatar(person: person, size: 18)
                    .overlay(alignment: .bottomTrailing) {
                        Circle()
                            .fill(person.online ? Color.green : Color.secondary.opacity(0.5))
                            .frame(width: 7, height: 7)
                            .overlay(Circle().strokeBorder(.background, lineWidth: 1.5))
                            .offset(x: 2, y: 2)
                    }
            } else {
                Image(systemName: "person").foregroundStyle(.secondary)
            }
        }
    }
}

struct SearchField: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var here = false
    @State private var showing = false
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Suchen", text: $query)
                .textFieldStyle(.plain)
                .focused($focused)
                .onSubmit { run() }
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.borderless)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 8)
        .frame(width: 420, height: 26)
        .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 7))
        .onChange(of: query) { _, _ in
            Task {
                let asked = query
                try? await Task.sleep(for: .milliseconds(220))
                if asked == query { run() }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .focusSearch)) { _ in focused = true }
        .popover(isPresented: $showing, arrowEdge: .bottom) {
            SearchResults(here: $here, close: { showing = false; query = "" }).environment(model)
        }
        .onChange(of: here) { _, _ in run() }
    }

    private func run() {
        model.engine.search(query: query, here: here)
        showing = !query.trimmingCharacters(in: .whitespaces).isEmpty
    }
}

struct SearchResults: View {
    @Environment(AppModel.self) private var model
    @Binding var here: Bool
    let close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Toggle("Nur in diesem Gespräch", isOn: $here).toggleStyle(.checkbox)
                Spacer()
                if model.search.busy { ProgressView().controlSize(.small) }
                else { Text("\(model.search.total) Treffer").foregroundStyle(.secondary).font(.caption) }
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
                    if hit.thread != nil { Text("im Thread").foregroundStyle(.secondary) }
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
            Section("Neuer Kanal") {
                TextField("Name", text: $name)
                if !name.isEmpty { Text("#\(channelName(raw: name))").foregroundStyle(.secondary) }
                TextField("Thema (optional)", text: $topic)
                Toggle("Öffentlich – jede Person im Workspace kann beitreten", isOn: $isPublic)
            }
        }
        .formStyle(.grouped)
        .frame(width: 440)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Erstellen") {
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
    @State private var query = ""
    @State private var chosen: [PersonView] = []

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Direktnachricht").font(.title3.weight(.semibold))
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
            TextField("Name suchen", text: $query)
                .textFieldStyle(.roundedBorder)
                .onChange(of: query) { _, q in model.engine.findPeople(query: q) }
            List(model.found.filter { p in !chosen.contains { $0.id == p.id } }, id: \.id) { p in
                Button {
                    chosen.append(p)
                    query = ""
                } label: {
                    HStack { Avatar(person: p, size: 24); Text(p.name) }
                }
                .buttonStyle(.plain)
            }
            .frame(height: 220)
            HStack {
                Spacer()
                Button("Abbrechen") { dismiss() }
                Button("Öffnen") {
                    model.engine.openDirect(people: chosen.map(\.id))
                    dismiss()
                }
                .buttonStyle(.borderedProminent)
                .disabled(chosen.isEmpty)
            }
        }
        .padding(20)
        .frame(width: 440)
        .onAppear { model.engine.findPeople(query: "") }
    }
}

struct BrowseSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Kanäle durchsuchen").font(.title3.weight(.semibold))
            TextField("Kanal suchen", text: $query)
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
                        Button("Öffnen") { model.engine.open(channel: row.id); dismiss() }
                    } else {
                        Button("Beitreten") { model.engine.join(channel: row.id); model.engine.open(channel: row.id); dismiss() }
                            .buttonStyle(.borderedProminent)
                    }
                }
            }
            .frame(height: 320)
            HStack { Spacer(); Button("Fertig") { dismiss() }.keyboardShortcut(.defaultAction) }
        }
        .padding(20)
        .frame(width: 520)
        .onAppear { model.engine.browse(query: "") }
    }
}
