import SwiftUI

/// The mail of the place in the sidebar, newest first, one row per conversation; in the joined
/// lists each row says which account and workspace it is from. Several rows can be picked with
/// ⌘ and ⇧, and every command acts on all of them.
struct MessageList: View {
    @Environment(AppModel.self) private var model
    @Environment(Desk.self) private var desk

    var body: some View {
        @Bindable var desk = desk
        let list = model.list
        List(selection: $desk.picked) {
            ForEach(list.items, id: \.id) { row in
                MailRowView(row: row, origin: origin(row), compact: model.settings.density == .compact)
                    .tag(row.id)
                    .swipeActions(edge: .leading) {
                        Button {
                            model.engine.setSeen(references: row.members, seen: !row.seen)
                        } label: {
                            Label(row.seen ? L("Unread") : L("Read"), systemImage: row.seen ? "envelope.badge" : "envelope.open")
                        }
                        .tint(.blue)
                    }
                    .swipeActions(edge: .trailing) {
                        if list.role != .archive && !row.draft {
                            Button {
                                desk.file(.archive, row.members, role: list.role, model)
                            } label: {
                                Label(L("Archive"), systemImage: "archivebox")
                            }
                            .tint(.purple)
                        }
                        // The destructive role takes the row out at once, also while the question is open.
                        Button(role: model.engine.needsConfirmation(references: row.members) ? nil : .destructive) {
                            desk.file(.trash, row.members, role: list.role, model)
                        } label: {
                            Label(desk.trashTitle(model, row.members), systemImage: "trash")
                        }
                        .tint(.red)
                    }
                    .onAppear {
                        if row.id == list.items.last?.id && list.more { model.engine.loadMore() }
                    }
            }
            if list.loading && !list.items.isEmpty {
                ProgressView().controlSize(.small).frame(maxWidth: .infinity)
            }
        }
        .listStyle(.inset)
        .contextMenu(forSelectionType: String.self) { ids in
            SelectionMenu(rows: list.items.filter { ids.contains($0.id) }, role: list.role)
        }
        .onDeleteCommand { desk.act(.trash, model) }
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
        .safeAreaInset(edge: .top, spacing: 0) {
            if case .search(let query) = list.place {
                RefineSearch().id(query)
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !model.demo {
                switch list.place {
                case .search:
                    limitNote(L("Up to 50 matches per folder and 150 per workspace."))
                case .allFlagged:
                    limitNote(L("Starred mail from the latest 400 messages per folder."))
                default: EmptyView()
                }
            }
        }
        .navigationTitle(list.title)
        .navigationSubtitle(subtitle(list))
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                FilterMenu(filters: list.filters)
                Button { model.compose(.new) } label: { Label(L("New mail"), systemImage: "square.and.pencil") }
                    .help(L("New mail"))
                    .disabled(model.senders.isEmpty)
            }
        }
    }

    private func limitNote(_ text: String) -> some View {
        Text(text).font(.caption).foregroundStyle(.secondary)
            .padding(8).frame(maxWidth: .infinity).background(.bar)
    }

    private func origin(_ row: MailRow) -> MailOrigin? {
        guard model.list.role == nil else { return nil }
        var result = model.origin(of: row)
        if case .search = model.list.place {
            let folders = row.members.compactMap { model.folder(of: $0)?.name }
            let names = folders.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }
            if !names.isEmpty { result?.text += " · " + names.joined(separator: ", ") }
        }
        return result
    }

    /// How many conversations are picked, or how many are unread, under the list's title.
    private func subtitle(_ list: ListView) -> String {
        if desk.picked.count > 1 { return L("%@ messages", desk.targets(model).count.formatted()) }
        if model.engine.unsent() > 0 { return L("Waiting to send") }
        let unread = list.items.filter { !$0.seen }.count
        return unread > 0 ? L("%@ unread", "\(unread)") : ""
    }
}

/// What a right click on the picked conversations offers.
struct SelectionMenu: View {
    @Environment(AppModel.self) private var model
    @Environment(Desk.self) private var desk
    let rows: [MailRow]
    let role: FolderRole?

    var body: some View {
        let references = rows.flatMap(\.members)
        let unread = rows.contains { !$0.seen }
        let flagged = !rows.isEmpty && rows.allSatisfy(\.flagged)
        if !references.isEmpty {
            if references.count > 1 {
                Text(L("%@ messages", references.count.formatted()))
                Divider()
            }
            Button { model.engine.setSeen(references: references, seen: unread) } label: {
                Label(unread ? L("Mark as read") : L("Mark as unread"), systemImage: unread ? "envelope.open" : "envelope.badge")
            }
            Button { model.engine.setFlagged(references: references, flagged: !flagged) } label: {
                Label(flagged ? L("Remove star") : L("Star"), systemImage: "star")
            }
            Divider()
            if role != .archive && !rows.contains(where: \.draft) {
                Button { desk.file(.archive, references, role: role, model) } label: { Label(L("Archive"), systemImage: "archivebox") }
            }
            let folders = desk.folders(model, for: references)
            if !folders.isEmpty {
                Menu {
                    ForEach(folders, id: \.id) { folder in
                        Button { desk.move(references, to: folder, model) } label: {
                            Label(folder.name, systemImage: folder.role.symbol)
                        }
                    }
                } label: {
                    Label(L("Move"), systemImage: "folder")
                }
            }
            if !rows.contains(where: \.draft) {
                if role == .junk {
                    Button { desk.file(.spam, references, role: role, model) } label: { Label(L("Not spam"), systemImage: "tray.and.arrow.down") }
                } else {
                    Button { desk.file(.spam, references, role: role, model) } label: { Label(L("Report spam"), systemImage: "xmark.bin") }
                }
            }
            Divider()
            Button(role: .destructive) { desk.file(.trash, references, role: role, model) } label: { Label(desk.trashTitle(model, references), systemImage: "trash") }
        }
    }

}
