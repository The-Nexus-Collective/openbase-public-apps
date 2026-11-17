import SwiftUI

/// Search, as a sheet on an iPad and as the search tab on an iPhone.
struct SearchSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let inTab: Bool
    @State private var query = ""
    @State private var here = false

    var body: some View {
        NavigationStack {
            List {
                if model.conversation != nil {
                    Toggle("Nur im offenen Gespräch", isOn: $here)
                }
                if let error = model.search.error {
                    Text(error).foregroundStyle(.secondary)
                }
                if !query.isEmpty && !model.search.busy && model.search.hits.isEmpty && model.search.error == nil {
                    ContentUnavailableView.search(text: query)
                }
                ForEach(model.search.hits, id: \.id) { hit in
                    Button {
                        model.engine.reveal(message: hit.id)
                        if inTab { model.show(channel: hit.channel) } else { dismiss() }
                    } label: {
                        HitRow(hit: hit)
                    }
                    .buttonStyle(.plain)
                }
            }
            .listStyle(.plain)
            .overlay(alignment: .top) {
                if model.search.busy { ProgressView().padding(.top, 8) }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Nachrichten suchen")
            .navigationTitle("Suchen")
            .navigationBarTitleDisplayMode(inTab ? .large : .inline)
            .toolbar {
                if !inTab {
                    ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } }
                }
                ToolbarItem(placement: .status) {
                    if !query.isEmpty && !model.search.busy {
                        Text("\(model.search.total) Treffer").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .task(id: query) {
                try? await Task.sleep(for: .milliseconds(220))
                guard !Task.isCancelled else { return }
                model.engine.search(query: query, here: here)
            }
            .onChange(of: here) { _, new in model.engine.search(query: query, here: new) }
            .onReceive(NotificationCenter.default.publisher(for: .tourSearch)) { note in
                query = note.object as? String ?? ""
            }
        }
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
                    Text(hit.thread != nil ? "\(hit.channelTitle) · Thread" : hit.channelTitle)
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
                    TextField("Name", text: $name)
                        .textInputAutocapitalization(.never)
                        .focused($focused)
                    TextField("Thema (optional)", text: $topic)
                } footer: {
                    if !name.isEmpty { Text("#\(channelName(raw: name))") }
                }
                Section {
                    Toggle("Öffentlich", isOn: $isPublic)
                } footer: {
                    Text(isPublic ? "Jede Person im Workspace kann beitreten." : "Nur eingeladene Personen sehen den Kanal.")
                }
            }
            .navigationTitle("Neuer Kanal")
            .navigationBarTitleDisplayMode(.inline)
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
            .onAppear { focused = true }
        }
    }
}

struct NewDirectSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var chosen: [PersonView] = []

    var body: some View {
        NavigationStack {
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
                    ForEach(model.found.filter { p in !chosen.contains { $0.id == p.id } }, id: \.id) { p in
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
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Name suchen")
            .onChange(of: query) { _, q in model.engine.findPeople(query: q) }
            .navigationTitle("Direktnachricht")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Abbrechen") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Öffnen") {
                        model.engine.openDirect(people: chosen.map(\.id))
                        dismiss()
                    }
                    .disabled(chosen.isEmpty)
                }
            }
            .onAppear { model.engine.findPeople(query: "") }
        }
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
                        Text(row.members == 1 ? "1 Mitglied" : "\(row.members) Mitglieder").font(.caption).foregroundStyle(.tertiary)
                    }
                    Spacer()
                    if row.joined {
                        Button("Öffnen") { model.engine.open(channel: row.id); dismiss() }
                            .buttonStyle(.bordered)
                    } else {
                        Button("Beitreten") {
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
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Kanal suchen")
            .onChange(of: query) { _, q in model.engine.browse(query: q) }
            .navigationTitle("Kanäle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Fertig") { dismiss() } } }
            .onAppear { model.engine.browse(query: "") }
        }
    }
}

extension Notification.Name {
    static let tourSearch = Notification.Name("OpenTeamsTourSearch")
}
