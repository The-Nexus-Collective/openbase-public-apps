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
                MailRowView(row: row, origin: list.role == nil ? model.origin(of: row) : nil, compact: model.settings.density == .compact)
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
                                model.engine.archive(references: row.members)
                            } label: {
                                Label(L("Archive"), systemImage: "archivebox")
                            }
                            .tint(.purple)
                        }
                        Button(role: .destructive) {
                            model.engine.trash(references: row.members)
                        } label: {
                            Label(trashLabel(list.role), systemImage: "trash")
                        }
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

    /// How many conversations are picked, or how many are unread, under the list's title.
    private func subtitle(_ list: ListView) -> String {
        if desk.picked.count > 1 { return L("%@ selected", "\(desk.picked.count)") }
        if model.engine.unsent() > 0 { return L("Waiting to send") }
        let unread = list.items.filter { !$0.seen }.count
        return unread > 0 ? L("%@ unread", "\(unread)") : ""
    }
}

/// What a right click on the picked conversations offers.
struct SelectionMenu: View {
    @Environment(AppModel.self) private var model
    let rows: [MailRow]
    let role: FolderRole?

    var body: some View {
        let references = rows.flatMap(\.members)
        let unread = rows.contains { !$0.seen }
        let flagged = !rows.isEmpty && rows.allSatisfy(\.flagged)
        if !references.isEmpty {
            Button { model.engine.setSeen(references: references, seen: unread) } label: {
                Label(unread ? L("Mark as read") : L("Mark as unread"), systemImage: unread ? "envelope.open" : "envelope.badge")
            }
            Button { model.engine.setFlagged(references: references, flagged: !flagged) } label: {
                Label(flagged ? L("Remove star") : L("Star"), systemImage: "star")
            }
            Divider()
            if role != .archive && !rows.contains(where: \.draft) {
                Button { model.engine.archive(references: references) } label: { Label(L("Archive"), systemImage: "archivebox") }
            }
            let folders = folders(references)
            if !folders.isEmpty {
                Menu {
                    ForEach(folders, id: \.id) { folder in
                        Button { model.engine.moveTo(references: references, folder: folder.id) } label: {
                            Label(folder.name, systemImage: folder.role.symbol)
                        }
                    }
                } label: {
                    Label(L("Move"), systemImage: "folder")
                }
            }
            if !rows.contains(where: \.draft) {
                if role == .junk {
                    Button { model.engine.moveToInbox(references: references) } label: { Label(L("Not spam"), systemImage: "tray.and.arrow.down") }
                } else {
                    Button { model.engine.reportSpam(references: references) } label: { Label(L("Report spam"), systemImage: "xmark.bin") }
                }
            }
            Divider()
            Button(role: .destructive) { model.engine.trash(references: references) } label: { Label(trashLabel(role), systemImage: "trash") }
        }
    }

    /// Moving works within one mail account: the folders all picked mail shares.
    private func folders(_ references: [MessageRef]) -> [FolderView] {
        let accounts = Set(references.map { "\($0.workspace)/\($0.mailbox.split(separator: ":").first ?? "")" })
        guard accounts.count == 1, let first = references.first else { return [] }
        return model.folders(of: first)
    }
}
