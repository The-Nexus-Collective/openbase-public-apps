import SwiftUI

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
                .onSubmit { model.openSearchHit() }
                .onKeyPress(.downArrow) { model.moveSearch(1); return .handled }
                .onKeyPress(.upArrow) { model.moveSearch(-1); return .handled }
                .onExitCommand { model.closeSearch() }
            Button { model.closeSearch() } label: { Image(systemName: "xmark.circle.fill") }
                .buttonStyle(.borderless)
                .foregroundStyle(.secondary)
                .opacity(model.searchOpen ? 1 : 0)
                .disabled(!model.searchOpen)
                .accessibilityHidden(!model.searchOpen)
        }
        .padding(.horizontal, 8)
        .frame(minWidth: 180, idealWidth: 240, maxWidth: 300)
        .frame(height: 26)
        .onChange(of: model.searchQuery) { _, _ in
            model.searchChoice = nil
            model.searchOpen = model.hasSearch
        }
        .onChange(of: model.account.current) { _, _ in model.closeSearch() }
        .onChange(of: model.sidebar.selected) { _, _ in model.closeSearch() }
        .onReceive(NotificationCenter.default.publisher(for: .tourSearch)) { note in
            model.searchQuery = note.object as? String ?? ""
            if model.searchQuery.isEmpty { model.searchOpen = false }
        }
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
            ZStack(alignment: .topTrailing) {
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture { model.closeSearch() }
                SearchResults()
                    .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.separator))
                    .shadow(color: .black.opacity(0.2), radius: 16, y: 6)
                    .padding(.top, 6)
                    .padding(.trailing, 12)
            }
        }
    }
}

struct SearchFilters: Equatable {
    var channel: String?
    var author: PersonView?
    var since: Date?
    var files = false
    var pinned = false
}

extension AppModel {
    var hasSearch: Bool {
        !searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || filters != SearchFilters()
    }

    func closeSearch() {
        searchOpen = false
        searchQuery = ""
        filters = SearchFilters()
        searchChoice = nil
    }

    func runSearch(before: String? = nil) {
        searchChoice = nil
        let date = filters.since.map { Calendar.current.startOfDay(for: $0).ISO8601Format() }
        engine.filteredSearch(query: searchQuery, filter: MessageFilter(
            channel: filters.channel, author: filters.author?.id, since: date,
            files: filters.files, pinned: filters.pinned, before: before
        ))
    }

    func moveSearch(_ delta: Int) {
        guard searchOpen, hasSearch, !search.busy, search.query == searchQuery, !search.hits.isEmpty else { return }
        let current = search.hits.firstIndex { $0.id == searchChoice } ?? (delta > 0 ? -1 : search.hits.count)
        searchChoice = search.hits[min(max(0, current + delta), search.hits.count - 1)].id
    }

    func openSearchHit() {
        guard searchOpen, hasSearch, !search.busy, search.query == searchQuery, let first = search.hits.first else { return }
        engine.reveal(message: searchChoice ?? first.id)
        closeSearch()
    }
}

struct SearchResults: View {
    @Environment(AppModel.self) private var model
    @State private var pages: [String] = []

    var body: some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Picker(L("Conversation"), selection: $model.filters.channel) {
                    Text(L("All conversations")).tag(nil as String?)
                    ForEach(model.rows, id: \.id) { row in
                        Text(row.kind == .channel || row.kind == .private ? "#\(row.title)" : row.title).tag(Optional(row.id))
                    }
                }
                .labelsHidden()
                AuthorFilter(author: $model.filters.author)
            }
            .padding([.horizontal, .top], 10)
            HStack {
                Toggle(L("Files"), isOn: $model.filters.files)
                Toggle(L("Pins"), isOn: $model.filters.pinned)
                Toggle(L("Since"), isOn: Binding(get: { model.filters.since != nil }, set: {
                    model.filters.since = $0 ? Date() : nil
                }))
                if let date = Binding($model.filters.since) {
                    DatePicker(L("Since"), selection: date, in: ...Date(), displayedComponents: .date).labelsHidden()
                }
                Spacer()
                if model.hasSearch && (model.search.busy || model.search.query != model.searchQuery) {
                    ProgressView().controlSize(.small)
                } else if model.hasSearch && !model.searchQuery.isEmpty {
                    Text(L(count: Int(model.search.total), "%@ results")).foregroundStyle(.secondary).font(.caption)
                }
            }
            .toggleStyle(.checkbox)
            .padding(10)
            Divider()
            if model.hasSearch {
                if let error = model.search.error { Text(error).foregroundStyle(.secondary).padding() }
                results
            } else {
                Text(L("Type a search or choose a filter.")).foregroundStyle(.secondary).padding()
                Spacer()
            }
            if model.hasSearch && (!pages.isEmpty || model.search.older != nil) {
                HStack {
                    Button(L("Newer")) { pages.removeLast(); model.runSearch(before: pages.last) }
                        .disabled(pages.isEmpty || model.search.busy)
                    Spacer()
                    Button(L("Older")) {
                        if let cursor = model.search.older { pages.append(cursor); model.runSearch(before: cursor) }
                    }.disabled(model.search.older == nil || model.search.busy)
                }.padding(10)
            }
        }
        .frame(width: 520, height: 460)
        .task(id: model.searchQuery) {
            if !model.searchQuery.isEmpty {
                do { try await Task.sleep(for: .milliseconds(220)) } catch { return }
            }
            pages = []
            model.runSearch()
        }
        .onChange(of: model.filters) { _, _ in
            pages = []
            model.runSearch()
        }
    }

    private var results: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if model.search.query == model.searchQuery && !model.search.busy {
                        if model.search.hits.isEmpty && model.search.error == nil {
                            Text(L("Nothing found")).foregroundStyle(.secondary).padding()
                        }
                        ForEach(model.search.hits, id: \.id) { hit in
                            Button {
                                model.engine.reveal(message: hit.id)
                                model.closeSearch()
                            } label: { HitRow(hit: hit) }
                            .buttonStyle(.plain)
                            .background(model.searchChoice == hit.id ? Color.accentColor.opacity(0.18) : .clear)
                            .id(hit.id)
                        }
                    }
                }
            }
            .onChange(of: model.searchChoice) { _, id in if let id { proxy.scrollTo(id) } }
            .onChange(of: model.search.hits.first?.id) { _, id in if let id { proxy.scrollTo(id, anchor: .top) } }
        }
    }
}

/// Whose messages are searched: anyone in the workspace, found by name.
private struct AuthorFilter: View {
    @Binding var author: PersonView?
    @State private var picking = false

    var body: some View {
        Button { picking = true } label: {
            Text(author?.name ?? L("Anyone")).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityLabel(L("From"))
        .accessibilityValue(author?.name ?? L("Anyone"))
        .popover(isPresented: $picking, arrowEdge: .bottom) {
            VStack(alignment: .leading, spacing: 12) {
                Button(L("Anyone")) { pick(nil) }.disabled(author == nil)
                PeoplePicker(chosen: Binding(get: { [] }, set: { pick($0.first) }))
            }
            .padding(12)
            .frame(width: 300)
        }
    }

    private func pick(_ person: PersonView?) {
        author = person
        picking = false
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
