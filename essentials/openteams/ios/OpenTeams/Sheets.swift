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
    @State private var here = false
    @FocusState private var focused: Bool

    private var trimmed: String { query.trimmingCharacters(in: .whitespaces) }

    /// The person's conversations whose name matches, then public channels they are not in.
    private var conversations: [RowView] {
        guard !trimmed.isEmpty else { return [] }
        var seen = Set<String>()
        let mine = (model.rows + model.sidebar.direct).filter { seen.insert($0.id).inserted && $0.title.localizedStandardContains(trimmed) }
        let others = model.browse.filter { !$0.joined && !seen.contains($0.id) && $0.name.localizedStandardContains(trimmed) }.map {
            RowView(id: $0.id, title: $0.name, kind: .channel, unread: 0, mentions: 0, muted: false, starred: false, selected: false, person: nil, huddle: false, when: "", preview: "")
        }
        return Array((mine + others).prefix(5))
    }

    /// People who have no direct conversation among `conversations` yet.
    private var people: [PersonView] {
        guard !trimmed.isEmpty else { return [] }
        let shown = Set(conversations.compactMap { $0.person?.id })
        let me = model.account.person?.id
        return Array(model.found.filter { $0.id != me && !shown.contains($0.id) }.prefix(5))
    }

    var body: some View {
        NavigationStack {
            List {
                // Only where search was opened from a conversation: the tab is reached from
                // anywhere, and the conversation last open may be long closed.
                if !inTab && model.conversation != nil {
                    Toggle(L("Only in the open conversation"), isOn: $here)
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
                                if inTab { model.show(channel: hit.channel) } else { dismiss() }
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
            .onAppear { if active { focusIfEmpty() } }
            .onChange(of: active) { _, now in if now { focusIfEmpty() } }
            .navigationTitle(L("Search"))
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
                try? await Task.sleep(for: .milliseconds(220))
                guard !Task.isCancelled else { return }
                find()
            }
            .onChange(of: here) { _, new in model.engine.search(query: query, here: new) }
            .onReceive(NotificationCenter.default.publisher(for: .tourSearch)) { note in
                query = note.object as? String ?? ""
            }
        }
    }

    /// The people and channel lists are shared with the sheets that pick them, so a search that
    /// comes back to the front asks again.
    private func find() {
        model.engine.search(query: query, here: here)
        guard !trimmed.isEmpty else { return }
        model.engine.findPeople(query: trimmed)
        model.engine.browse(query: trimmed)
    }

    private func focusIfEmpty() {
        if !query.isEmpty { find() }
        guard query.isEmpty else { return }
        // The field takes focus only once the tab or sheet is on screen.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(150))
            focused = true
        }
    }

    private func go(to channel: String) {
        model.engine.open(channel: channel)
        if inTab { model.show(channel: channel) } else { dismiss() }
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
                    Text(hit.thread != nil ? "\(hit.channelTitle) · \(L("Thread"))" : hit.channelTitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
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

struct NewDirectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var chosen: [PersonView] = []

    var body: some View {
        NavigationStack {
            PeoplePicker(chosen: $chosen)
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
    @State private var query = ""

    var body: some View {
        let offered = model.found.filter { p in !excluded.contains(p.id) && !chosen.contains { $0.id == p.id } }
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
                            Text(p.name)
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
            if offered.isEmpty { Text(L("Nobody found")).foregroundStyle(.secondary) }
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
                        .buttonStyle(.borderedProminent)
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
