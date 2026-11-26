import SwiftUI

/// The mail of the place in the sidebar, newest first; in the joined lists, each row says which
/// account and workspace it is from.
struct ListScreen: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var before: Place = .allInboxes

    var body: some View {
        @Bindable var model = model
        let list = model.list
        List(selection: $model.selected) {
            ForEach(list.items, id: \.id) { row in
                MailRowView(row: row, joined: list.role == nil)
                    .tag(row.reference)
                    .swipeActions(edge: .leading) {
                        Button {
                            model.engine.setSeen(references: [row.reference], seen: !row.seen)
                        } label: {
                            Label(row.seen ? L("Unread") : L("Read"), systemImage: row.seen ? "envelope.badge" : "envelope.open")
                        }
                        .tint(.blue)
                    }
                    .swipeActions(edge: .trailing) {
                        Button(role: .destructive) {
                            model.engine.trash(references: [row.reference])
                        } label: {
                            Label(L("Trash"), systemImage: "trash")
                        }
                        if list.role != .archive {
                            Button {
                                model.engine.archive(references: [row.reference])
                            } label: {
                                Label(L("Archive"), systemImage: "archivebox")
                            }
                            .tint(.purple)
                        }
                        Button {
                            model.engine.setFlagged(references: [row.reference], flagged: !row.flagged)
                        } label: {
                            Label(row.flagged ? L("Unflag") : L("Flag"), systemImage: "flag")
                        }
                        .tint(.orange)
                    }
                    .onAppear {
                        if row.id == list.items.last?.id && list.more { model.engine.loadMore() }
                    }
            }
            if list.loading && !list.items.isEmpty {
                ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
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
                } else {
                    ContentUnavailableView(L("No mail"), systemImage: "tray")
                }
            }
        }
        .navigationTitle(list.title)
        .searchable(text: $query, prompt: L("Search all mail"))
        .onSubmit(of: .search) {
            let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return }
            if case .search = list.place {} else { before = list.place }
            model.show(.search(query: text))
        }
        .onChange(of: query) { _, text in
            if text.isEmpty, case .search = model.list.place { model.show(before) }
        }
        .refreshable { model.engine.refresh() }
        .toolbar {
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

struct MailRowView: View {
    let row: MailRow
    let joined: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Circle()
                .fill(row.seen ? Color.clear : Color.accentColor)
                .frame(width: 9, height: 9)
                .padding(.top, 6)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(row.correspondent.isEmpty ? L("(no sender)") : row.correspondent)
                        .font(.headline.weight(row.seen ? .regular : .semibold))
                        .lineLimit(1)
                    Spacer(minLength: 6)
                    if row.attachments { Image(systemName: "paperclip").font(.caption).foregroundStyle(.secondary) }
                    if row.flagged { Image(systemName: "flag.fill").font(.caption).foregroundStyle(.orange) }
                    Text(shortDate(row.date)).font(.subheadline).foregroundStyle(.secondary)
                }
                Text(row.subject.isEmpty ? L("(no subject)") : row.subject)
                    .font(.subheadline)
                    .lineLimit(1)
                Text(row.preview)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
                if joined && !row.origin.isEmpty {
                    Text(row.origin)
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .lineLimit(1)
                }
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
