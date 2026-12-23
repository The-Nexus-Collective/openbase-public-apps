import SwiftUI

/// The mail of the place in the sidebar, newest first, one row per conversation; in the joined
/// lists, each row says which account and workspace it is from. Selecting several rows acts on
/// all their mail at once.
struct ListScreen: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var before: Place = .allInboxes
    @State private var editing = false
    @State private var picked: Set<String> = []

    var body: some View {
        @Bindable var model = model
        let list = model.list
        Group {
            if editing {
                List(selection: $picked) { rows(list) }
                    .environment(\.editMode, .constant(.active))
            } else {
                List(selection: $model.selected) { rows(list) }
            }
        }
        .listStyle(.plain)
        .overlay {
            if list.items.isEmpty {
                if list.loading {
                    ProgressView()
                } else if let error = list.error {
                    ContentUnavailableView(L("Could not load the mail."), systemImage: "exclamationmark.triangle", description: Text(error))
                } else if case .search = list.place {
                    ContentUnavailableView.search
                } else if list.filters != ListFilters(unread: false, flagged: false, attachments: false) {
                    ContentUnavailableView(L("No mail matches the filter"), systemImage: "line.3.horizontal.decrease.circle")
                } else {
                    ContentUnavailableView(L("No mail"), systemImage: "tray")
                }
            }
        }
        .navigationTitle(editing && !picked.isEmpty ? L("%@ selected", "\(picked.count)") : list.title)
        .navigationBarTitleDisplayMode(.inline)
        // Always shown: the hidden drawer kept the title and search out of sight on launch and
        // after coming back from a mail.
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Search"))
        .onSubmit(of: .search) {
            let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return }
            if case .search = list.place {} else { before = list.place }
            model.show(.search(query: text))
        }
        .onChange(of: query) { _, text in
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, case .search = model.list.place { model.show(before) }
        }
        .onChange(of: list.place) { _, _ in stopEditing() }
        .onChange(of: list.items.map(\.id)) { _, ids in picked.formIntersection(ids) }
        .refreshable { model.engine.refresh() }
        .toolbar {
            if !editing, case let .folder(workspace, folder) = list.place,
               let section = model.mailboxes.sections.first(where: { $0.workspace == workspace }),
               let owner = section.accounts.first(where: { $0.folders.contains { $0.id == folder } }),
               let current = owner.folders.first(where: { $0.id == folder }) {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text(current.name).font(.headline)
                        Text(model.mailboxes.sections.count > 1 ? "\(owner.name) · \(section.name)" : owner.name)
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    .lineLimit(1).minimumScaleFactor(0.8)
                    .accessibilityElement(children: .combine)
                }
            } else if !editing, model.workspaces.count > 1 {
                // The phone opens on this list, so its title switches and adds workspaces too.
                ToolbarItem(placement: .principal) {
                    Menu {
                        WorkspacePicker()
                        if !model.demo {
                            Button { model.addWorkspace() } label: { Label(L("Add workspace"), systemImage: "plus") }
                        }
                    } label: {
                        VStack(spacing: 0) {
                            Text(list.title).font(.headline).foregroundStyle(.primary)
                            HStack(spacing: 3) {
                                Text(model.workspace?.name ?? L("All workspaces"))
                                Image(systemName: "chevron.down").imageScale(.small)
                            }
                            .font(.caption).foregroundStyle(.secondary)
                        }
                        .lineLimit(1).minimumScaleFactor(0.8)
                    }
                    .buttonStyle(.plain)
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                if !editing { FilterMenu(filters: list.filters) }
                Button(editing ? L("Done") : L("Select")) {
                    if editing { stopEditing() } else { editing = true }
                }
                .disabled(!editing && list.items.isEmpty)
            }
            if editing {
                ToolbarItemGroup(placement: .bottomBar) { BulkActions(rows: chosen, all: list.items, picked: $picked, role: list.role) }
            } else {
                ToolbarItem(placement: .bottomBar) {
                    if model.engine.unsent() > 0 {
                        Text(L("Waiting to send")).font(.footnote).foregroundStyle(.secondary)
                    }
                }
                ToolbarItem(placement: .bottomBar) { Spacer() }
                ToolbarItem(placement: .bottomBar) {
                    Button { model.compose(.new) } label: { Image(systemName: "square.and.pencil") }
                        .accessibilityLabel(L("New mail"))
                        .disabled(model.senders.isEmpty)
                }
            }
        }
    }

    private var chosen: [MailRow] { model.list.items.filter { picked.contains($0.id) } }

    private func stopEditing() {
        editing = false
        picked = []
    }

    @ViewBuilder
    private func rows(_ list: ListView) -> some View {
        if list.filters != ListFilters(unread: false, flagged: false, attachments: false) {
            ActiveFilters(list: list)
                .listRowInsets(EdgeInsets())
                .selectionDisabled()
        }
        ForEach(list.items, id: \.id) { row in
            if editing {
                cell(row, list).tag(row.id)
            } else {
                cell(row, list).tag(row.reference)
            }
        }
        if list.loading && !list.items.isEmpty {
            ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
        }
    }

    private func cell(_ row: MailRow, _ list: ListView) -> some View {
        MailRowView(row: row, origin: list.role == nil ? model.origin(of: row) : nil, compact: model.settings.density == .compact)
                .swipeActions(edge: .leading) {
                    Button {
                        model.engine.setSeen(references: row.members, seen: !row.seen)
                    } label: {
                        Label(row.seen ? L("Unread") : L("Read"), systemImage: row.seen ? "envelope.badge" : "envelope.open")
                    }
                    .tint(.blue)
                    if list.role == .junk {
                        Button {
                            model.engine.moveToInbox(references: row.members)
                        } label: {
                            Label(L("Not spam"), systemImage: "tray.and.arrow.down")
                        }
                        .tint(.green)
                    }
                }
                // The first action is the full swipe: archiving, so a swipe too far loses nothing.
                .swipeActions(edge: .trailing) {
                    if list.role != .archive && !row.draft {
                        Button {
                            model.engine.archive(references: row.members)
                        } label: {
                            Label(L("Archive"), systemImage: "archivebox")
                        }
                        .tint(.purple)
                    }
                    Button {
                        model.engine.setFlagged(references: row.members, flagged: !row.flagged)
                    } label: {
                        Label(row.flagged ? L("Remove star") : L("Star"), systemImage: "star")
                    }
                    .tint(.orange)
                    // The destructive role takes the row out at once, also while the question is open.
                    Button(role: model.engine.needsConfirmation(references: row.members) ? nil : .destructive) {
                        model.trash(row.members)
                    } label: {
                        Label(trashLabel(list.role), systemImage: "trash")
                    }
                    .tint(.red)
                }
                .contextMenu { RowMenu(row: row, role: list.role) }
                .onAppear {
                    if row.id == list.items.last?.id && list.more { model.engine.loadMore() }
                }
    }
}

/// What can be done with the selected conversations.
private struct BulkActions: View {
    @Environment(AppModel.self) private var model
    let rows: [MailRow]
    let all: [MailRow]
    @Binding var picked: Set<String>
    let role: FolderRole?

    var body: some View {
        let references = rows.flatMap(\.members)
        let none = references.isEmpty
        Button(picked.count == all.count ? L("Deselect all") : L("Select all")) {
            picked = picked.count == all.count ? [] : Set(all.map(\.id))
        }
        Spacer()
        Menu {
            Button { done { model.engine.setSeen(references: references, seen: true) } } label: { Label(L("Mark as read"), systemImage: "envelope.open") }
            Button { done { model.engine.setSeen(references: references, seen: false) } } label: { Label(L("Mark as unread"), systemImage: "envelope.badge") }
            Button { done { model.engine.setFlagged(references: references, flagged: true) } } label: { Label(L("Star"), systemImage: "star") }
            Button { done { model.engine.setFlagged(references: references, flagged: false) } } label: { Label(L("Remove star"), systemImage: "star.slash") }
            if role == .junk {
                Button { done { model.engine.moveToInbox(references: references) } } label: { Label(L("Not spam"), systemImage: "tray.and.arrow.down") }
            } else {
                Button { done { model.engine.reportSpam(references: references) } } label: { Label(L("Report spam"), systemImage: "xmark.bin") }
            }
        } label: {
            Image(systemName: "envelope.badge")
        }
        .accessibilityLabel(L("Mark"))
        .disabled(none)
        Menu {
            ForEach(folders, id: \.id) { folder in
                Button { done { model.engine.moveTo(references: references, folder: folder.id) } } label: {
                    Label(folder.name, systemImage: folder.role.symbol)
                }
            }
        } label: {
            Image(systemName: "folder")
        }
        .accessibilityLabel(L("Move"))
        .disabled(folders.isEmpty)
        if role != .archive {
            Button { done { model.engine.archive(references: references) } } label: { Image(systemName: "archivebox") }
                .accessibilityLabel(L("Archive"))
                .disabled(none)
        }
        Button(role: .destructive) { done { model.trash(references) } } label: { Image(systemName: "trash") }
            .accessibilityLabel(trashLabel(role))
            .disabled(none)
    }

    /// Moving to a folder works within one mail account: the folders all selected mail shares.
    private var folders: [FolderView] {
        let accounts = Set(rows.flatMap(\.members).map { "\($0.workspace)/\($0.mailbox.split(separator: ":").first ?? "")" })
        guard accounts.count == 1, let first = rows.first?.reference else { return [] }
        return model.folders(of: first)
    }

    private func done(_ action: () -> Void) {
        action()
        picked = []
    }
}


private struct ActiveFilters: View {
    @Environment(AppModel.self) private var model
    let list: ListView

    var body: some View {
        let filters = list.filters
        ScrollView(.horizontal, showsIndicators: false) {
            HStack {
                Text(list.items.count.formatted()).monospacedDigit()
                if filters.unread { chip(L("Unread"), \.unread) }
                if filters.flagged { chip(L("Starred"), \.flagged) }
                if filters.attachments { chip(L("Has attachment"), \.attachments) }
            }
            .font(.subheadline)
            .padding(.horizontal)
            .padding(.vertical, 4)
        }
    }

    private func chip(_ title: String, _ key: WritableKeyPath<ListFilters, Bool>) -> some View {
        Button {
            var next = list.filters
            next[keyPath: key] = false
            model.engine.setFilters(filters: next)
        } label: {
            HStack { Text(title); Image(systemName: "xmark.circle.fill") }
        }
        .buttonStyle(.bordered)
    }
}
