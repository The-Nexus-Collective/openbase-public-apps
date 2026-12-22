import SwiftUI

/// Search, as a sheet on an iPad and as the search tab on an iPhone: the conversations and
/// people whose name matches first, to go there, then the messages that contain the words.
struct SearchSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let inTab: Bool
    /// The tab is in front (always, as a sheet): the tab view builds it before anyone opens it.
    var active = true
    @State private var query = ""
    @State private var filters: MessageFilters
    @State private var expanded = false

    init(inTab: Bool, active: Bool = true, initialChannel: String? = nil) {
        self.inTab = inTab
        self.active = active
        _filters = State(initialValue: MessageFilters(channel: initialChannel))
    }

    @FocusState private var focused: Bool

    private var trimmed: String { query.trimmingCharacters(in: .whitespaces) }

    /// The person's conversations whose name matches, then public channels they are not in.
    private var conversations: [RowView] {
        guard !trimmed.isEmpty, filters == MessageFilters() else { return [] }
        var seen = Set<String>()
        let mine = (model.rows + model.sidebar.direct).filter { seen.insert($0.id).inserted && $0.title.localizedStandardContains(trimmed) }
        let others = model.browse.filter { !$0.joined && !seen.contains($0.id) && $0.name.localizedStandardContains(trimmed) }.map {
            RowView(id: $0.id, title: $0.name, kind: .channel, unread: 0, mentions: 0, muted: false, starred: false, selected: false, person: nil, huddle: false, when: "", preview: "")
        }
        return Array((mine + others).prefix(5))
    }

    /// People who have no direct conversation among `conversations` yet.
    private var people: [PersonView] {
        guard !trimmed.isEmpty, filters == MessageFilters() else { return [] }
        let shown = Set(conversations.compactMap { $0.person?.id })
        let me = model.account.person?.id
        return Array(model.found.filter { $0.id != me && !shown.contains($0.id) }.prefix(5))
    }

    var body: some View {
        NavigationStack {
            List {
                DisclosureGroup(isExpanded: $expanded) {
                    MessageFilterControls(filters: $filters)
                } label: {
                    Label(filters == MessageFilters() ? L("Filters") : L("Filters active"), systemImage: "line.3.horizontal.decrease.circle")
                }
                if let error = model.search.error {
                    Text(error).foregroundStyle(.secondary)
                }
                if query.isEmpty && model.search.hits.isEmpty && model.search.error == nil {
                    ContentUnavailableView(L("Search"), systemImage: "magnifyingglass", description: Text(L("Finds conversations, people and the words in the messages you can read.")))
                        .listRowSeparator(.hidden)
                }
                if !query.isEmpty && !model.search.busy && model.search.hits.isEmpty && model.search.error == nil && conversations.isEmpty && people.isEmpty {
                    ContentUnavailableView.search(text: query)
                }
                if !conversations.isEmpty {
                    Section(L("Conversations")) {
                        ForEach(conversations, id: \.id) { row in
                            Button { go(to: row.id) } label: {
                                HStack(spacing: 12) {
                                    RowIcon(row: row, size: 28).frame(width: 30)
                                    Text(row.title).lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if !people.isEmpty {
                    Section(L("People")) {
                        ForEach(people, id: \.id) { person in
                            Button {
                                model.message(person.id)
                                if !inTab { dismiss() }
                            } label: {
                                HStack(spacing: 12) {
                                    Avatar(person: person, size: 28)
                                        .overlay(alignment: .bottomTrailing) { Presence(online: person.online, size: 10) }
                                        .frame(width: 30)
                                    Text(person.name).lineLimit(1)
                                    StatusEmoji(person: person)
                                    Spacer(minLength: 0)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if !model.search.hits.isEmpty {
                    Section {
                        ForEach(model.search.hits, id: \.id) { hit in
                            Button {
                                model.engine.reveal(message: hit.id)
                                model.show(channel: hit.channel)
                                if !inTab { dismiss() }
                            } label: {
                                HitRow(hit: hit)
                            }
                            .buttonStyle(.plain)
                        }
                    } header: {
                        if !conversations.isEmpty || !people.isEmpty { Text(L("Messages")) }
                    }
                }
            }
            .listStyle(.plain)
            .overlay(alignment: .top) {
                if model.search.busy { ProgressView().padding(.top, 8) }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Search"))
            .searchFocused($focused)
            // Ready to type whenever it comes to the front empty; coming back to a search keeps
            // what was there, without the keyboard over it.
            .onAppear {
                if !inTab { model.searching = true; model.banner = nil }
                if active { focusIfEmpty() }
            }
            .onDisappear { if !inTab { model.searching = false } }
            .onChange(of: active) { _, now in if now { focusIfEmpty() } }
            .navigationTitle(model.rows.first { $0.id == filters.channel }?.title ?? L("Search"))
            .navigationBarTitleDisplayMode(inTab ? .large : .inline)
            .toolbar {
                // The count of the messages found, at the sheet's foot; in the tab the search
                // field sits where it would be.
                if !inTab {
                    ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } }
                    ToolbarItem(placement: .status) {
                        if !query.isEmpty && !model.search.busy {
                            Text(L(count: Int(model.search.total), "%@ results")).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .task(id: query) {
                guard active else { return }
                try? await Task.sleep(for: .milliseconds(220))
                guard !Task.isCancelled else { return }
                find()
            }
            .onChange(of: filters) { _, _ in find() }
            .onChange(of: expanded) { _, open in if !open { find() } }
            .onReceive(NotificationCenter.default.publisher(for: .tourSearch)) { note in
                query = note.object as? String ?? ""
            }
        }
    }

    /// The people and channel lists are shared with the sheets that pick them, so a search that
    /// comes back to the front asks again.
    private func find() {
        model.engine.searchMessages(query: query, channel: filters.channel, author: filters.author?.id,
                                    files: filters.files, since: filters.since?.ISO8601Format())
        guard !trimmed.isEmpty, filters == MessageFilters() else { return }
        model.engine.findPeople(query: trimmed)
        model.engine.browse(query: trimmed)
    }

    private func focusIfEmpty() {
        find()
        guard query.isEmpty else { return }
        // The field takes focus only once the tab or sheet is on screen.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(150))
            focused = true
        }
    }

    private func go(to channel: String) {
        model.engine.open(channel: channel)
        model.show(channel: channel)
        if !inTab { dismiss() }
    }
}

struct HitRow: View {
    let hit: HitView

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Avatar(person: hit.author, size: 32)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(hit.author.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                    let place = [hit.channelTitle == hit.author.name ? nil : hit.channelTitle, hit.thread == nil ? nil : L("Thread")]
                        .compactMap { $0 }.joined(separator: " · ")
                    if !place.isEmpty {
                        Text(place).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer(minLength: 4)
                    Text(hit.when).font(.caption).foregroundStyle(.tertiary)
                }
                RichText.text(hit.spans).font(.subheadline).lineLimit(3)
            }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }
}

struct NewChannelSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var topic = ""
    @State private var isPublic = true
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(L("Name"), text: $name)
                        .textInputAutocapitalization(.never)
                        .focused($focused)
                    TextField(L("Topic (optional)"), text: $topic)
                } footer: {
                    if !name.isEmpty { Text("#\(channelName(raw: name))") }
                }
                Section {
                    Toggle(L("Public"), isOn: $isPublic)
                } footer: {
                    Text(isPublic ? L("Anyone in the workspace can join.") : L("Only invited people see the channel."))
                }
            }
            .navigationTitle(L("New channel"))
            .navigationBarTitleDisplayMode(.inline)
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
            .onAppear { focused = true }
        }
    }
}

private struct MessageFilters: Equatable {
    var channel: String?
    var author: PersonView?
    var files = false
    var since: Date?
}

private struct MessageFilterControls: View {
    @Environment(AppModel.self) private var model
    @Binding var filters: MessageFilters
    @State private var sender = ""

    var body: some View {
        Picker(L("Conversation"), selection: $filters.channel) {
            Text(L("All conversations")).tag(String?.none)
            ForEach(model.rows, id: \.id) { row in
                Text(row.title).tag(Optional(row.id))
            }
        }
        if let author = filters.author {
            Button { filters.author = nil } label: {
                Label(author.name, systemImage: "xmark.circle")
            }
        } else {
            TextField(L("Sender"), text: $sender)
                .onChange(of: sender) { _, name in model.engine.findPeople(query: name) }
            if !sender.isEmpty {
                let me = [model.account.person].compactMap { $0 }.filter { $0.name.localizedStandardContains(sender) }
                ForEach(me + model.found.filter { $0.id != model.account.person?.id }, id: \.id) { person in
                    Button(person.name) { filters.author = person; sender = "" }
                }
            }
        }
        Toggle(L("Has attachments"), isOn: $filters.files)
        Toggle(L("Since"), isOn: Binding(get: { filters.since != nil }, set: {
            filters.since = $0 ? Calendar.current.startOfDay(for: .now) : nil
        }))
        if filters.since != nil {
            DatePicker(L("Date"), selection: Binding(get: { filters.since ?? .now }, set: {
                filters.since = Calendar.current.startOfDay(for: $0)
            }), in: ...Date.now, displayedComponents: .date)
        }
        Button(L("Clear filters")) { filters = MessageFilters(); sender = "" }
    }
}

struct ScheduleMeeting: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conv: ConversationView
    @State private var title = ""
    @State private var start = Date.now.addingTimeInterval(3600)
    @State private var end = Date.now.addingTimeInterval(5400)

    var body: some View {
        NavigationStack {
            Form {
                TextField(L("Meeting title"), text: $title)
                DatePicker(L("Starts"), selection: $start, in: Date.now...)
                    .onChange(of: start) { old, next in
                        end = next.addingTimeInterval(max(60, end.timeIntervalSince(old)))
                    }
                DatePicker(L("Ends"), selection: $end, in: start.addingTimeInterval(60)...)
                Text(L("Everyone in this conversation gets a link to join.")).foregroundStyle(.secondary)
            }
            .navigationTitle(L("Schedule meeting"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Schedule")) {
                        model.engine.scheduleMeeting(channel: conv.channel, title: title, start: start.ISO8601Format(), end: end.ISO8601Format())
                        dismiss()
                    }
                    .disabled(title.count > 200 || start <= .now || end <= start)
                }
            }
        }
    }
}

struct NewDirectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: [PersonView] = []

    var body: some View {
        NavigationStack {
            PeoplePicker(chosen: $chosen, allowSelf: true)
                .navigationTitle(L("Direct message"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(L("Open")) {
                            model.engine.openDirect(people: chosen.map(\.id))
                            dismiss()
                        }
                        .disabled(chosen.isEmpty)
                    }
                }
        }
    }
}

/// Searches the people of the workspace and collects the ones picked; `excluded` are not offered.
struct PeoplePicker: View {
    @Environment(AppModel.self) private var model
    @Binding var chosen: [PersonView]
    var excluded: Set<String> = []
    var allowSelf = false
    @State private var query = ""

    var body: some View {
        let me = model.account.person
        let own = allowSelf && chosen.isEmpty ? [me].compactMap { $0 }.filter {
            query.isEmpty || $0.name.localizedStandardContains(query) || L("You").localizedStandardContains(query)
        } : []
        let offered = chosen.contains { $0.id == me?.id } ? [] : own + model.found.filter { p in
            p.id != me?.id && !excluded.contains(p.id) && !chosen.contains { $0.id == p.id }
        }
        List {
            if !chosen.isEmpty {
                Section {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack {
                            ForEach(chosen, id: \.id) { p in
                                Button {
                                    withAnimation(.snappy) { chosen.removeAll { $0.id == p.id } }
                                } label: {
                                    HStack(spacing: 6) {
                                        Avatar(person: p, size: 20)
                                        Text(p.name).font(.subheadline)
                                        Image(systemName: "xmark").font(.caption2.weight(.bold))
                                    }
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 5)
                                    .background(Color.accentColor.opacity(0.12), in: Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            Section {
                ForEach(offered, id: \.id) { p in
                    Button {
                        Haptics.pick()
                        withAnimation(.snappy) { chosen.append(p) }
                        query = ""
                    } label: {
                        HStack(spacing: 12) {
                            Avatar(person: p, size: 32)
                            Text(p.id == me?.id ? L("%@ (you)", p.name) : p.name)
                            Spacer()
                            if p.online { Circle().fill(Color.green).frame(width: 8, height: 8) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .overlay {
            if offered.isEmpty && chosen.isEmpty { Text(L("Nobody found")).foregroundStyle(.secondary) }
        }
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Search names"))
        .onChange(of: query) { _, q in model.engine.findPeople(query: q) }
        .onAppear { model.engine.findPeople(query: "") }
    }
}

struct BrowseSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    var body: some View {
        NavigationStack {
            List(model.browse, id: \.id) { row in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("#\(row.name)").fontWeight(.medium)
                        if !row.topic.isEmpty { Text(row.topic).font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
                        Text(L(count: Int(row.members), "%@ members")).font(.caption).foregroundStyle(.tertiary)
                    }
                    Spacer()
                    if row.joined {
                        Button(L("Open")) { model.engine.open(channel: row.id); dismiss() }
                            .buttonStyle(.bordered)
                    } else {
                        Button(L("Join")) {
                            Haptics.tap()
                            model.engine.join(channel: row.id)
                            model.engine.open(channel: row.id)
                            dismiss()
                        }
                        .primaryButton()
                    }
                }
            }
            .listStyle(.plain)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Search channels"))
            .onChange(of: query) { _, q in model.engine.browse(query: q) }
            .navigationTitle(L("Channels"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(L("Done")) { dismiss() } } }
            .onAppear { model.engine.browse(query: "") }
        }
    }
}

extension Notification.Name {
    static let tourSearch = Notification.Name("OpenTeamsTourSearch")
}
