import AppKit
import SwiftUI

struct ConversationPane: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            if let conv = model.conversation {
                VStack(spacing: 0) {
                    MessageList(conv: conv, thread: false)
                    if conv.member {
                        Composer(thread: false, placeholder: conv.placeholder, channel: conv.channel, typing: conv.typing)
                    } else {
                        JoinBar(channel: conv.channel, title: conv.title)
                    }
                }
                .navigationTitle(title(conv))
                .navigationSubtitle(conv.topic)
                .toolbar {
                    ToolbarItemGroup(placement: .primaryAction) {
                        if conv.members > 0 {
                            Label("\(conv.members)", systemImage: "person.2")
                                .labelStyle(.titleAndIcon)
                                .foregroundStyle(.secondary)
                                .help("\(conv.members) Mitglieder")
                        }
                        Button { model.engine.startMeeting() } label: { Image(systemName: "video") }
                            .help("Jetzt besprechen")
                    }
                }
            } else {
                ContentUnavailableView("Kein Gespräch geöffnet", systemImage: "bubble.left.and.bubble.right", description: Text("Wähle links einen Kanal oder eine Direktnachricht."))
            }
        }
        .background(.background)
    }

    private func title(_ conv: ConversationView) -> String {
        switch conv.kind {
        case .channel, .private: return "#\(conv.title)"
        case .direct, .group: return conv.title
        }
    }
}

struct JoinBar: View {
    @Environment(AppModel.self) private var model
    let channel: String
    let title: String

    var body: some View {
        HStack {
            Text("Du liest #\(title) mit.").foregroundStyle(.secondary)
            Spacer()
            Button("Beitreten") { model.engine.join(channel: channel) }.buttonStyle(.borderedProminent)
        }
        .padding(14)
        .background(.bar)
    }
}

struct ThreadPane: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let thread = model.thread {
            VStack(spacing: 0) {
                HStack {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Thread").font(.headline)
                        Text(thread.topic).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button { model.engine.closeThread() } label: { Image(systemName: "xmark") }
                        .buttonStyle(.borderless)
                        .help("Thread schließen (Esc)")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                Divider()
                MessageList(conv: thread, thread: true)
                Composer(thread: true, placeholder: thread.placeholder, channel: thread.channel, typing: thread.typing)
            }
        } else {
            Color.clear
        }
    }
}

/// The messages of a conversation, newest at the bottom. It stays at the bottom while new ones
/// arrive, keeps the message in view in place while older ones are paged in above, and jumps
/// where the engine asks (a search hit, the newest after sending).
struct MessageList: View {
    @Environment(AppModel.self) private var model
    let conv: ConversationView
    let thread: Bool
    @State private var atBottom = true
    @State private var position: String?
    @State private var applied: UInt64 = 0

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if conv.hasOlder {
                        ProgressView()
                            .controlSize(.small)
                            .frame(maxWidth: .infinity)
                            .padding(12)
                            .onAppear { model.engine.loadOlder(thread: thread) }
                    } else if !thread {
                        ConversationStart(conv: conv)
                    }
                    if thread, let root = conv.root {
                        MessageRow(message: root, thread: thread, isRoot: true)
                            .equatable()
                        ThreadDivider(count: conv.messages.count)
                    }
                    ForEach(conv.messages, id: \.id) { message in
                        MessageRow(message: message, thread: thread, isRoot: false)
                            .equatable()
                            .id(message.id)
                            .transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity))
                    }
                    if conv.hasNewer {
                        ProgressView()
                            .controlSize(.small)
                            .frame(maxWidth: .infinity)
                            .padding(12)
                            .onAppear { model.engine.loadNewer(thread: thread) }
                    }
                    Color.clear
                        .frame(height: 8)
                        .id("bottom")
                        .onAppear { setBottom(true) }
                        .onDisappear { setBottom(false) }
                }
                .scrollTargetLayout()
                .padding(.bottom, 4)
            }
            .scrollPosition(id: $position, anchor: .top)
            .defaultScrollAnchor(.bottom)
            .animation(.snappy(duration: 0.22), value: conv.messages.last?.id)
            .onChange(of: conv.scroll) { _, target in jump(proxy, target) }
            .onChange(of: conv.messages.last?.id) { _, _ in
                if atBottom && !conv.hasNewer {
                    withAnimation(.snappy(duration: 0.22)) { proxy.scrollTo("bottom", anchor: .bottom) }
                }
            }
            .onAppear { jump(proxy, conv.scroll) }
            .overlay(alignment: .bottomTrailing) {
                if !atBottom || conv.hasNewer {
                    Button {
                        if conv.hasNewer { model.engine.open(channel: conv.channel) }
                        withAnimation(.snappy) { proxy.scrollTo("bottom", anchor: .bottom) }
                    } label: {
                        Image(systemName: "arrow.down")
                            .font(.system(size: 13, weight: .semibold))
                            .frame(width: 32, height: 32)
                            .background(.regularMaterial, in: Circle())
                            .overlay(Circle().strokeBorder(.separator))
                            .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
                    }
                    .buttonStyle(.plain)
                    .padding(16)
                    .help("Zu den neuesten Nachrichten")
                    .transition(.scale.combined(with: .opacity))
                }
            }
            .animation(.snappy(duration: 0.18), value: atBottom)
        }
    }

    private func setBottom(_ value: Bool) {
        atBottom = value
        model.engine.setAtBottom(thread: thread, atBottom: value)
    }

    private func jump(_ proxy: ScrollViewProxy, _ target: ScrollTarget) {
        guard target.serial != applied else { return }
        applied = target.serial
        DispatchQueue.main.async {
            if let id = target.message {
                withAnimation(.snappy) { proxy.scrollTo(id, anchor: .center) }
            } else {
                proxy.scrollTo("bottom", anchor: .bottom)
            }
        }
    }
}

struct ConversationStart: View {
    let conv: ConversationView

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(conv.kind == .direct || conv.kind == .group ? conv.title : "#\(conv.title)")
                .font(.title.weight(.bold))
            Text(conv.kind == .direct || conv.kind == .group
                ? "Das ist der Anfang eurer Direktnachrichten."
                : "Das ist der Anfang von #\(conv.title). \(conv.topic)")
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 20)
        .padding(.top, 28)
        .padding(.bottom, 12)
    }
}

struct ThreadDivider: View {
    let count: Int

    var body: some View {
        HStack(spacing: 8) {
            Text(count == 1 ? "1 Antwort" : "\(count) Antworten").font(.caption).foregroundStyle(.secondary)
            VStack { Divider() }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
    }
}

struct DayDivider: View {
    let label: String

    var body: some View {
        HStack(spacing: 10) {
            VStack { Divider() }
            Text(label)
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(.background, in: Capsule())
                .overlay(Capsule().strokeBorder(.separator))
            VStack { Divider() }
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 6)
    }
}

struct UnreadDivider: View {
    var body: some View {
        HStack(spacing: 8) {
            Rectangle().fill(Color.red.opacity(0.7)).frame(height: 1)
            Text("Neu").font(.caption.weight(.bold)).foregroundStyle(.red)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
    }
}

struct MessageRow: View, Equatable {
    @Environment(AppModel.self) private var model
    let message: MessageView
    let thread: Bool
    let isRoot: Bool
    @State private var hover = false
    @State private var editing: String?
    @State private var picking = false

    static func == (a: MessageRow, b: MessageRow) -> Bool {
        a.message == b.message && a.thread == b.thread && a.isRoot == b.isRoot
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let day = message.day { DayDivider(label: day) }
            if message.unreadAbove { UnreadDivider() }
            row
        }
    }

    private var row: some View {
        HStack(alignment: .top, spacing: 10) {
            if message.compact {
                Text(message.time)
                    .font(.system(size: 10))
                    .monospacedDigit()
                    .foregroundStyle(.tertiary)
                    .frame(width: 36, alignment: .trailing)
                    .padding(.top, 3)
                    .opacity(hover ? 1 : 0)
            } else {
                Avatar(person: message.author, size: 36)
            }
            VStack(alignment: .leading, spacing: 4) {
                if !message.compact { header }
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 16)
        .padding(.top, message.compact ? 2 : 8)
        .padding(.bottom, 2)
        .background(background)
        .overlay(alignment: .topTrailing) {
            if hover && editing == nil && !message.deleted && !message.pending {
                Toolbar(message: message, thread: thread, isRoot: isRoot, edit: { editing = message.raw }, picking: $picking)
                    .offset(x: -16, y: -14)
                    .transition(.opacity.combined(with: .scale(scale: 0.96, anchor: .topTrailing)))
            }
        }
        .onHover { inside in withAnimation(.easeOut(duration: 0.12)) { hover = inside } }
        .opacity(message.pending ? 0.6 : 1)
        .help(message.when)
    }

    private var background: some View {
        Group {
            if message.marked { Color.yellow.opacity(0.18) }
            else if message.mentionsMe { Color.yellow.opacity(0.08) }
            else if hover { Color.primary.opacity(0.04) }
            else { Color.clear }
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(message.bot ?? message.author.name).font(.system(size: 13, weight: .bold))
            if message.bot != nil {
                Text("App").font(.caption2.weight(.semibold)).padding(.horizontal, 4).background(.quaternary, in: RoundedRectangle(cornerRadius: 3))
            }
            Text(message.time).font(.caption).foregroundStyle(.secondary).monospacedDigit()
            if message.pinned { Image(systemName: "pin.fill").font(.caption2).foregroundStyle(.orange) }
        }
    }

    @ViewBuilder private var content: some View {
        if let text = editing {
            EditBox(text: text, save: { new in
                model.engine.edit(message: message.id, text: new)
                editing = nil
            }, cancel: { editing = nil })
        } else if message.deleted {
            Text("Diese Nachricht wurde gelöscht.").italic().foregroundStyle(.secondary)
        } else {
            HStack(alignment: .lastTextBaseline, spacing: 4) {
                RichText(spans: message.spans)
                    .foregroundStyle(message.notice ? .secondary : .primary)
                if message.edited { Text("(bearbeitet)").font(.caption).foregroundStyle(.tertiary) }
            }
        }
        if let url = message.meetingUrl, let link = URL(string: url) {
            Link(destination: link) { Label("Beitreten", systemImage: "video.fill") }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
        }
        ForEach(message.files, id: \.id) { file in FileCard(file: file) }
        ForEach(message.links, id: \.url) { link in LinkCard(link: link) }
        if !message.reactions.isEmpty { Reactions(message: message) }
        if message.replies > 0 && !thread {
            Button { model.engine.openThread(message: message.id) } label: {
                HStack(spacing: 6) {
                    ForEach(message.repliers.prefix(3), id: \.id) { p in Avatar(person: p, size: 18) }
                    Text(message.replies == 1 ? "1 Antwort" : "\(message.replies) Antworten")
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                    if let last = message.lastReply { Text(last).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .buttonStyle(.plain)
            .padding(.top, 2)
        }
        if let echo = message.echoOf, !thread {
            Button("Im Thread ansehen") { model.engine.openThread(message: echo) }
                .buttonStyle(.link)
                .font(.caption)
        }
        delivery
    }

    @ViewBuilder private var delivery: some View {
        switch message.delivery {
        case .delivered, .sending: EmptyView()
        case .waiting:
            Label("Wird gesendet, sobald die Verbindung da ist", systemImage: "clock").font(.caption).foregroundStyle(.secondary)
        case .failed(let reason):
            HStack(spacing: 8) {
                Label(reason, systemImage: "exclamationmark.circle.fill").foregroundStyle(.red)
                Button("Erneut senden") { model.engine.retry(key: message.id) }.buttonStyle(.link)
                Button("Verwerfen") { model.engine.discard(key: message.id) }.buttonStyle(.link)
            }
            .font(.caption)
        }
    }
}

struct Toolbar: View {
    @Environment(AppModel.self) private var model
    let message: MessageView
    let thread: Bool
    let isRoot: Bool
    let edit: () -> Void
    @Binding var picking: Bool

    var body: some View {
        HStack(spacing: 0) {
            ForEach(quickReactions().prefix(3), id: \.self) { emoji in
                ToolButton(help: "Mit \(emoji) reagieren") { Text(emoji).font(.system(size: 14)) } action: {
                    model.engine.react(message: message.id, emoji: emoji)
                }
            }
            ToolButton(help: "Reaktion hinzufügen") { Image(systemName: "face.smiling") } action: { picking = true }
                .popover(isPresented: $picking, arrowEdge: .top) {
                    EmojiPicker { emoji in
                        model.engine.react(message: message.id, emoji: emoji)
                        picking = false
                    }
                }
            if !thread {
                ToolButton(help: "Im Thread antworten") { Image(systemName: "bubble.left") } action: {
                    model.engine.openThread(message: message.id)
                }
            }
            Menu {
                Button("Text kopieren") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(message.spans.map(\.text).joined(), forType: .string)
                }
                Button(message.pinned ? "Nicht mehr anheften" : "Anheften") { model.engine.pin(message: message.id, pinned: !message.pinned) }
                if message.mine && !message.notice {
                    Divider()
                    Button("Bearbeiten", action: edit)
                    Button("Löschen", role: .destructive) { model.engine.delete(message: message.id) }
                }
            } label: {
                Image(systemName: "ellipsis").frame(width: 28, height: 26)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
        }
        .padding(2)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(.separator))
        .shadow(color: .black.opacity(0.1), radius: 4, y: 1)
    }
}

struct ToolButton<Label: View>: View {
    let help: String
    @ViewBuilder let label: () -> Label
    let action: () -> Void
    @State private var hover = false

    var body: some View {
        Button(action: action) {
            label()
                .frame(width: 28, height: 26)
                .background(hover ? Color.primary.opacity(0.08) : .clear, in: RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
        .onHover { hover = $0 }
        .help(help)
    }
}

struct Reactions: View {
    @Environment(AppModel.self) private var model
    let message: MessageView

    var body: some View {
        FlowLayout(spacing: 4) {
            ForEach(message.reactions, id: \.emoji) { r in
                Button { model.engine.react(message: message.id, emoji: r.emoji) } label: {
                    HStack(spacing: 4) {
                        Text(r.emoji)
                        Text("\(r.count)").font(.caption.weight(.semibold)).monospacedDigit().contentTransition(.numericText())
                    }
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(r.mine ? Color.accentColor.opacity(0.16) : Color.primary.opacity(0.05), in: Capsule())
                    .overlay(Capsule().strokeBorder(r.mine ? Color.accentColor.opacity(0.7) : Color.clear))
                }
                .buttonStyle(.plain)
                .help(r.people)
            }
        }
        .animation(.snappy(duration: 0.18), value: message.reactions)
        .padding(.top, 2)
    }
}

struct FileCard: View {
    let file: FileView

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: file.contentType.hasPrefix("image/") ? "photo" : "doc.text")
                .font(.title2)
                .foregroundStyle(Color.accentColor)
                .frame(width: 36, height: 36)
                .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 2) {
                Text(file.name).fontWeight(.medium).lineLimit(1)
                Text(file.size).font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(8)
        .frame(maxWidth: 360, alignment: .leading)
        .background(.background.secondary, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.separator))
    }
}

struct LinkCard: View {
    let link: LinkView

    var body: some View {
        Button {
            if let url = URL(string: link.url) { NSWorkspace.shared.open(url) }
        } label: {
            HStack(spacing: 0) {
                Rectangle().fill(Color.accentColor.opacity(0.6)).frame(width: 3)
                VStack(alignment: .leading, spacing: 2) {
                    if !link.site.isEmpty { Text(link.site).font(.caption).foregroundStyle(.secondary) }
                    Text(link.title).fontWeight(.semibold).foregroundStyle(Color.accentColor).lineLimit(2)
                    if !link.description.isEmpty { Text(link.description).font(.callout).foregroundStyle(.secondary).lineLimit(3) }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
            }
            .frame(maxWidth: 480, alignment: .leading)
        }
        .buttonStyle(.plain)
    }
}

struct EditBox: View {
    @State var text: String
    let save: (String) -> Void
    let cancel: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .trailing, spacing: 6) {
            TextField("", text: $text, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...12)
                .padding(8)
                .background(.background, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.accentColor))
                .focused($focused)
                .onKeyPress(.escape) { cancel(); return .handled }
                .onKeyPress(.return, phases: .down) { press in
                    if press.modifiers.contains(.shift) { text += "\n"; return .handled }
                    save(text)
                    return .handled
                }
            HStack {
                Button("Abbrechen", action: cancel)
                Button("Speichern") { save(text) }.buttonStyle(.borderedProminent)
            }
            .controlSize(.small)
        }
        .onAppear { focused = true }
    }
}

/// A message's text from the engine's styled runs.
struct RichText: View {
    let spans: [Span]

    var body: some View {
        Text(attributed).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
    }

    private var attributed: AttributedString {
        var out = AttributedString()
        for span in spans {
            var part = AttributedString(span.kind == .break ? "\n" : span.text)
            switch span.kind {
            case .text, .break: break
            case .bold: part.font = .body.bold()
            case .code:
                part.font = .system(.body, design: .monospaced)
                part.backgroundColor = Color.primary.opacity(0.07)
                part.foregroundColor = Color.pink
            case .mention, .everyone:
                part.foregroundColor = Color.accentColor
                part.backgroundColor = Color.accentColor.opacity(0.12)
                part.font = .body.weight(.medium)
            case .mentionMe:
                part.foregroundColor = Color.orange
                part.backgroundColor = Color.yellow.opacity(0.3)
                part.font = .body.weight(.semibold)
            case .link:
                if let url = URL(string: span.target) { part.link = url }
                part.foregroundColor = Color.accentColor
            }
            out.append(part)
        }
        return out
    }
}

/// Lays its children out in rows, wrapping like text.
struct FlowLayout: Layout {
    var spacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width { y += row + spacing; x = 0; row = 0 }
            x += size.width + spacing
            row = max(row, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: widest, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX { y += row + spacing; x = bounds.minX; row = 0 }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }
}
