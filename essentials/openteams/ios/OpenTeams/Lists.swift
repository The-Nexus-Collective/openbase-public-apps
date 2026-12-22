import SwiftUI

/// Threads or Saved, as in Slack: a screen on the home tab's stack, beside the lists on an iPad.
/// A thread opens over the list; `went` hears of the conversation a message is shown in.
struct ListScreen: View {
    @Environment(AppModel.self) private var model
    let showing: Showing
    let went: (String) -> Void

    var body: some View {
        @Bindable var model = model
        Group {
            if showing == .threads { threads } else { saved }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .navigationDestination(isPresented: $model.listThreadOpen) { ConversationScreen(thread: true) }
    }

    private var threads: some View {
        let list = model.threads
        return RowsScreen(loaded: list.loaded, loading: list.loading, error: list.error, more: list.more, empty: list.items.isEmpty) {
            ContentUnavailableView(
                L("No threads yet"),
                systemImage: "bubble.left.and.text.bubble.right",
                description: Text(L("Threads you start, reply in or are mentioned in show up here."))
            )
        } rows: {
            ForEach(list.items, id: \.root.id) { row in
                ThreadCard(row: row) { reveal(row.root, in: row.channel) }
            }
        }
        .navigationTitle(L("Threads"))
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button(L("Mark all as read"), systemImage: "checkmark.circle") { model.engine.readAllThreads() }
                    .disabled(model.sidebar.unreadThreads == 0)
            }
        }
    }

    private var saved: some View {
        let list = model.saved
        return RowsScreen(loaded: list.loaded, loading: list.loading, error: list.error, more: list.more, empty: list.items.isEmpty) {
            ContentUnavailableView(
                L("Nothing saved"),
                systemImage: "bookmark",
                description: Text(L("Save messages from their menu to come back to them later."))
            )
        } rows: {
            ForEach(list.items, id: \.message.id) { row in
                VStack(alignment: .leading, spacing: 2) {
                    PlaceTitle(title: row.title, kind: row.kind) { reveal(row.message, in: row.channel) }
                        .padding(.horizontal, 16)
                    ListedMessage(message: row.message, thread: false) { reveal(row.message, in: row.channel) }
                    Divider().padding(.top, 10)
                }
            }
        }
        .navigationTitle(L("Saved"))
    }

    private func reveal(_ message: MessageView, in channel: String) {
        went(channel)
        model.engine.reveal(message: message.id)
    }
}

/// The rows of a list in a column that scrolls, more of them at its end, and what it says while
/// there are none.
private struct RowsScreen<Rows: View, Empty: View>: View {
    @Environment(AppModel.self) private var model
    let loaded: Bool
    let loading: Bool
    let error: String?
    let more: Bool
    let empty: Bool
    @ViewBuilder let nothing: () -> Empty
    @ViewBuilder let rows: () -> Rows

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                rows()
                if more {
                    Button(L("Show more")) { model.engine.moreListed() }
                        .disabled(loading)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
            }
            .padding(.vertical, 12)
        }
        .refreshable { model.engine.wake() }
        .overlay {
            if !loaded {
                if let error {
                    ContentUnavailableView(L("Could not load the list."), systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ProgressView()
                }
            } else if empty {
                nothing()
            }
        }
        .background(Color(uiColor: .systemBackground))
    }
}

/// The name of the conversation above its messages; a tap shows the message there.
private struct PlaceTitle: View {
    let title: String
    let kind: RowKind
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 5) {
                Image(systemName: symbol).font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                Text(title).font(.subheadline.weight(.bold)).lineLimit(1)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(L("Show in conversation"))
    }

    private var symbol: String {
        switch kind {
        case .channel: "number"
        case .private: "lock.fill"
        case .direct: "person.fill"
        case .group: "person.2.fill"
        }
    }
}

/// A message of a list, with the menu it has there.
private struct ListedMessage: View {
    @Environment(AppModel.self) private var model
    let message: MessageView
    let thread: Bool
    let reveal: () -> Void

    var body: some View {
        MessageRow(message: message, thread: thread, listed: true)
            .contentShape(Rectangle())
            .contextMenu {
                Button { model.engine.save(message: message.id, saved: !message.saved) } label: {
                    Label(message.saved ? L("Remove from saved") : L("Save for later"), systemImage: message.saved ? "bookmark.slash" : "bookmark")
                }
                Button(action: reveal) { Label(L("Show in conversation"), systemImage: "arrow.turn.down.right") }
                Button { UIPasteboard.general.string = message.plain } label: { Label(L("Copy text"), systemImage: "doc.on.doc") }
            }
    }
}

private struct ThreadCard: View {
    @Environment(AppModel.self) private var model
    let row: ThreadRowView
    let reveal: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 1) {
                    PlaceTitle(title: row.title, kind: row.kind, open: reveal)
                    Text(row.people).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 8)
                if row.unread > 0 {
                    Text(L("%@ new", String(row.unread)))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Color.red, in: Capsule())
                }
            }
            .padding(.horizontal, 16)
            ListedMessage(message: row.root, thread: true, reveal: reveal)
            if Int(row.replies) > row.latest.count {
                Button(L("Show all replies (%@)", String(row.replies)), action: open)
                    .font(.footnote.weight(.semibold))
                    .padding(.leading, 60)
                    .frame(minHeight: 36)
            }
            ForEach(row.latest, id: \.id) { ListedMessage(message: $0, thread: true, reveal: reveal) }
            Button(action: open) {
                Text(L("Reply …"))
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
                    .padding(.horizontal, 14)
                    .overlay(Capsule().strokeBorder(Color(uiColor: .separator)))
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .padding(.leading, 60)
            .padding(.trailing, 16)
            .padding(.vertical, 8)
            Divider()
        }
    }

    private func open() { model.engine.openThread(message: row.root.id) }
}
