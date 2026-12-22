import SwiftUI

/// Slack's Threads: every thread the person started, replied in or was mentioned in, the one with
/// the newest reply first, each with the message it answers and its newest replies. A thread opens
/// beside the list.
struct ThreadsPane: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let list = model.threads
        ListPane(title: L("Threads"), loaded: list.loaded, loading: list.loading, error: list.error, more: list.more, empty: list.items.isEmpty) {
            ContentUnavailableView(
                L("No threads yet"),
                systemImage: "bubble.left.and.text.bubble.right",
                description: Text(L("Threads you start, reply in or are mentioned in show up here."))
            )
        } rows: {
            ForEach(list.items, id: \.root.id) { ThreadCard(row: $0) }
        }
    }
}

/// The messages the person saved, the last saved first, each with where it was written.
struct SavedPane: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let list = model.saved
        ListPane(title: L("Saved"), loaded: list.loaded, loading: list.loading, error: list.error, more: list.more, empty: list.items.isEmpty) {
            ContentUnavailableView(
                L("Nothing saved"),
                systemImage: "bookmark",
                description: Text(L("Save messages from their menu to come back to them later."))
            )
        } rows: {
            ForEach(list.items, id: \.message.id) { row in
                VStack(alignment: .leading, spacing: 6) {
                    PlaceTitle(title: row.title, kind: row.kind) { model.engine.reveal(message: row.message.id) }
                    MessageCard { MessageRow(message: row.message, thread: false, isRoot: false, listed: true).equatable() }
                }
            }
        }
    }
}

/// A list in the main pane: its rows in a column that scrolls, more of them at its end, and what
/// it says while there are none.
private struct ListPane<Rows: View, Empty: View>: View {
    @Environment(AppModel.self) private var model
    let title: String
    let loaded: Bool
    let loading: Bool
    let error: String?
    let more: Bool
    let empty: Bool
    @ViewBuilder let nothing: () -> Empty
    @ViewBuilder let rows: () -> Rows

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 22) {
                rows()
                if more {
                    Button(L("Show more")) { model.engine.moreListed() }
                        .disabled(loading)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(20)
        }
        .overlay {
            if !loaded {
                if let error {
                    ContentUnavailableView(L("Could not load the list."), systemImage: "exclamationmark.triangle", description: Text(error))
                } else {
                    ProgressView().controlSize(.small)
                }
            } else if empty {
                nothing()
            }
        }
        .background(.page)
        .navigationTitle(title)
        .navigationSubtitle("")
    }
}

/// The name of the conversation above a card; a click shows the message there.
private struct PlaceTitle: View {
    let title: String
    let kind: RowKind
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            Label(title, systemImage: symbol)
                .labelStyle(.titleAndIcon)
                .font(.system(size: 13, weight: .bold))
                .lineLimit(1)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private var symbol: String {
        switch kind {
        case .channel: "number"
        case .private: "lock"
        case .direct: "person"
        case .group: "person.2"
        }
    }
}

private struct MessageCard<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
        VStack(alignment: .leading, spacing: 0, content: content)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(shape.strokeBorder(.separator))
    }
}

private struct ThreadCard: View {
    @Environment(AppModel.self) private var model
    let row: ThreadRowView

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 1) {
                    PlaceTitle(title: row.title, kind: row.kind) { model.engine.reveal(message: row.root.id) }
                    Text(row.people).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 8)
                if row.unread > 0 {
                    Text(L("%@ new", String(row.unread)))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(.tint, in: Capsule())
                }
            }
            MessageCard {
                message(row.root, isRoot: true)
                if Int(row.replies) > row.latest.count {
                    Button(L("Show all replies (%@)", String(row.replies)), action: open)
                        .buttonStyle(.link)
                        .font(.callout)
                        .padding(.leading, 62)
                        .padding(.vertical, 4)
                }
                ForEach(row.latest, id: \.id) { message($0, isRoot: false) }
                replyField
            }
        }
    }

    private func message(_ m: MessageView, isRoot: Bool) -> some View {
        MessageRow(message: m, thread: true, isRoot: isRoot, listed: true).equatable()
    }

    /// Drawn as the field a reply is written in, which opens with the thread beside the list.
    private var replyField: some View {
        Button(action: open) {
            Text(L("Reply …"))
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .frame(height: 34)
                .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(.separator))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.leading, 62)
        .padding(.trailing, 16)
        .padding(.vertical, 8)
    }

    private func open() { model.engine.openThread(message: row.root.id) }
}
