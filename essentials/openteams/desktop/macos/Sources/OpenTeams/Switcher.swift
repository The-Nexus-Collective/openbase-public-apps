import AppKit
import SwiftUI

/// What ⌘K can open: a conversation of the sidebar or a chat with the assistant.
enum SwitchItem: Identifiable, Equatable {
    case row(RowView)
    case chat(AssistantChatRow)

    var id: String {
        switch self {
        case .row(let r): return r.id
        case .chat(let c): return AppModel.assistantTag(c.id)
        }
    }
}

/// ⌘K: jump to any conversation of the sidebar by a few letters of its name, or to a chat with
/// the assistant by its title or what was said in it.
struct Switcher: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var choice = 0
    @FocusState private var focused: Bool
    @Namespace private var highlight

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "arrow.right.circle").foregroundStyle(.secondary).font(.title3)
                TextField(L("Switch to …"), text: $query)
                    .textFieldStyle(.plain)
                    .font(.title3)
                    .focused($focused)
                    .onSubmit(open)
                    .onKeyPress(.downArrow) { choose(min(choice + 1, max(matches.count - 1, 0))); return .handled }
                    .onKeyPress(.upArrow) { choose(max(choice - 1, 0)); return .handled }
                    .onKeyPress(.escape) { close(); return .handled }
            }
            .padding(14)
            Divider()
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 2) {
                        ForEach(Array(matches.enumerated()), id: \.element.id) { index, item in
                            Button {
                                choice = index
                                open()
                            } label: {
                                switch item {
                                case .row(let row): SwitcherRow(row: row, chosen: index == choice, highlight: highlight)
                                case .chat(let chat): ChatSwitcherRow(chat: chat, chosen: index == choice, highlight: highlight)
                                }
                            }
                            .buttonStyle(.plain)
                            .id(item.id)
                            .onHover { if $0 { choose(index) } }
                        }
                    }
                    .padding(6)
                }
                .frame(maxHeight: 340)
                .onChange(of: choice) { _, i in
                    if matches.indices.contains(i) { proxy.scrollTo(matches[i].id) }
                }
            }
            if matches.isEmpty {
                Text(L("Nothing found")).foregroundStyle(.secondary).padding(20)
            }
        }
        .frame(width: 560)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(.separator))
        .shadow(color: .black.opacity(0.25), radius: 30, y: 12)
        .task {
            // The composer's text view keeps first responder in AppKit until it is let go, and the
            // field only exists once the overlay is in the window.
            NSApp.keyWindow?.makeFirstResponder(nil)
            for _ in 0..<5 where !focused {
                focused = true
                try? await Task.sleep(for: .milliseconds(40))
            }
        }
        .onChange(of: query) { _, q in
            choose(0)
            let trimmed = q.trimmingCharacters(in: .whitespaces)
            if model.assistant.available && trimmed.count >= 2 { model.engine.searchAssistantChats(query: trimmed) }
        }
        .animation(.snappy(duration: 0.18), value: matches.map(\.id))
    }

    private func choose(_ index: Int) {
        guard index != choice else { return }
        withAnimation(Motion.reduced ? nil : .snappy(duration: 0.16)) { choice = index }
    }

    /// Unread first when nothing is typed; otherwise names that start with the letters, then
    /// names that contain them, then names whose words start with them in order.
    private var matches: [SwitchItem] {
        let typed = query.trimmingCharacters(in: .whitespaces)
        let q = typed.lowercased().replacingOccurrences(of: "#", with: "")
        if q.isEmpty { return rowMatches(q).map(SwitchItem.row) }
        var chats = model.assistant.chats.filter { $0.title.lowercased().contains(q) }
        if model.assistant.query.lowercased() == typed.lowercased() {
            chats += model.assistant.found.filter { f in !chats.contains { $0.id == f.id } }
        }
        return rowMatches(q).map(SwitchItem.row) + chats.prefix(6).map(SwitchItem.chat)
    }

    private func rowMatches(_ q: String) -> [RowView] {
        let rows = model.rows
        if q.isEmpty {
            return rows.filter(\.isNew) + rows.filter { !$0.isNew }
        }
        func score(_ row: RowView) -> Int? {
            let own = row.kind == .direct && (row.person == nil || row.person?.id == model.account.person?.id)
            let name = (own ? row.title + " " + (model.account.person?.name ?? "") : row.title).lowercased()
            if name.hasPrefix(q) { return 0 }
            if name.split(whereSeparator: { " -_".contains($0) }).contains(where: { $0.hasPrefix(q) }) { return 1 }
            if name.contains(q) { return 2 }
            var rest = Substring(q)
            for c in name where rest.first == c { rest = rest.dropFirst() }
            return rest.isEmpty ? 3 : nil
        }
        return rows.compactMap { row in score(row).map { (row, $0) } }.sorted { $0.1 < $1.1 }.map(\.0)
    }

    private func open() {
        guard matches.indices.contains(choice) else { return }
        switch matches[choice] {
        case .row(let row): model.engine.open(channel: row.id)
        case .chat(let chat): model.engine.openAssistant(chat: chat.id)
        }
        close()
    }

    private func close() {
        withAnimation(.snappy(duration: 0.18)) { model.switcher = false }
    }
}

struct SwitcherRow: View {
    let row: RowView
    let chosen: Bool
    let highlight: Namespace.ID

    var body: some View {
        HStack(spacing: 10) {
            Group {
                switch row.kind {
                case .channel: Image(systemName: "number")
                case .private: Image(systemName: "lock")
                case .group: Image(systemName: "person.2")
                case .direct:
                    if let p = row.person { Avatar(person: p, size: 20) } else { Image(systemName: "person") }
                }
            }
            .foregroundStyle(chosen ? .white : .secondary)
            .frame(width: 22)
            Text(row.title)
                .fontWeight(row.isNew ? .semibold : .regular)
                .foregroundStyle(chosen ? .white : row.muted ? .secondary : .primary)
                .lineLimit(1)
            Spacer()
            if let count = row.badge {
                Badge(count: count)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background {
            if chosen {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color.accentColor)
                    .matchedGeometryEffect(id: "chosen", in: highlight)
            }
        }
        .contentShape(Rectangle())
    }
}

struct ChatSwitcherRow: View {
    let chat: AssistantChatRow
    let chosen: Bool
    let highlight: Namespace.ID

    var body: some View {
        HStack(spacing: 10) {
            AssistantMark(size: 20).frame(width: 22)
            Text(chat.title)
                .foregroundStyle(chosen ? .white : .primary)
                .lineLimit(1)
            Text(L("Chat")).font(.caption).foregroundStyle(chosen ? .white.opacity(0.8) : .secondary)
            Spacer()
            if chat.waiting > 0 { WaitingBadge(count: chat.waiting) }
            Text(chat.when).font(.caption).foregroundStyle(chosen ? .white.opacity(0.8) : .secondary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background {
            if chosen {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Color.accentColor)
                    .matchedGeometryEffect(id: "chosen", in: highlight)
            }
        }
        .contentShape(Rectangle())
    }
}
