import AppKit
import SwiftUI

/// The assistant's mark: a rounded square in its gradient with a spark.
struct AssistantMark: View {
    var size: CGFloat = 18

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(LinearGradient(colors: [Color(rgb: 0x7C3AED), Color(rgb: 0x2563EB)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .frame(width: size, height: size)
            .overlay(Image(systemName: "sparkle").font(.system(size: size * 0.55, weight: .semibold)).foregroundStyle(.white))
            .accessibilityHidden(true)
    }
}

/// A reply being written: a dot that breathes.
struct RunningDot: View {
    @State private var on = false

    var body: some View {
        Circle()
            .fill(Color.accentColor)
            .frame(width: 7, height: 7)
            .opacity(on ? 1 : 0.35)
            .onAppear {
                guard !Motion.reduced else { on = true; return }
                withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { on = true }
            }
            .help("Antwort wird geschrieben")
    }
}

/// Changes that wait for the person's decision.
struct WaitingBadge: View {
    let count: UInt32

    var body: some View {
        Text("\(count)")
            .font(.system(size: 10, weight: .bold))
            .monospacedDigit()
            .foregroundStyle(.white)
            .padding(.horizontal, 5)
            .frame(minWidth: 17, minHeight: 17)
            .background(Color.orange, in: Capsule())
            .help(count == 1 ? "Eine Änderung wartet auf deine Entscheidung" : "\(count) Änderungen warten auf deine Entscheidung")
    }
}

/// The assistant at the top of the direct messages, its newest chats under it.
struct AssistantSidebarRows: View {
    @Environment(AppModel.self) private var model
    @AppStorage("assistantChatsShown") private var shown = true
    static let recent = 4

    var body: some View {
        let a = model.assistant
        HStack(spacing: 8) {
            AssistantMark(size: 18).frame(width: 20)
            Text(a.name).lineLimit(1)
            Spacer(minLength: 4)
            if a.waiting > 0 { WaitingBadge(count: a.waiting) }
            if !a.chats.isEmpty {
                Button { withAnimation(.snappy(duration: 0.18)) { shown.toggle() } } label: {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10, weight: .semibold))
                        .rotationEffect(.degrees(shown ? 90 : 0))
                        .foregroundStyle(.secondary)
                        .frame(width: 16, height: 16)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(shown ? "Chats ausblenden" : "Chats einblenden")
            }
        }
        .tag(AppModel.assistantTag(nil))
        .contextMenu {
            Button("Neuer Chat") { model.engine.newAssistantChat() }
            Button("Alle Chats …") { model.engine.allAssistantChats() }
        }
        if shown {
            ForEach(a.chats.prefix(Self.recent), id: \.id) { chat in
                AssistantChatLine(chat: chat).tag(AppModel.assistantTag(chat.id))
            }
            Label("Neuer Chat", systemImage: "square.and.pencil")
                .font(.system(size: 12))
                .foregroundStyle(.secondary)
                .padding(.leading, 28)
                .tag(AppModel.assistantNew)
            if !a.chats.isEmpty {
                Label("Alle Chats …", systemImage: "list.bullet")
                    .font(.system(size: 12))
                    .foregroundStyle(.secondary)
                    .padding(.leading, 28)
                    .tag(AppModel.assistantAll)
            }
        }
    }
}

struct AssistantChatLine: View {
    let chat: AssistantChatRow

    var body: some View {
        HStack(spacing: 6) {
            Text(chat.title)
                .font(.system(size: 12))
                .foregroundStyle(chat.selected ? .primary : .secondary)
                .lineLimit(1)
            Spacer(minLength: 4)
            if chat.running { RunningDot() }
            if chat.waiting > 0 { WaitingBadge(count: chat.waiting) }
        }
        .padding(.leading, 28)
        .help(chat.title)
    }
}

/// A chat with the assistant: in the main pane like a direct message, or beside a conversation.
struct AssistantChatPane: View {
    @Environment(AppModel.self) private var model
    let beside: Bool

    var body: some View {
        let a = model.assistant
        VStack(spacing: 0) {
            header(a)
            Divider()
            AssistantTranscript(chat: a.chat, name: a.name, beside: beside)
                .id(a.chat.id ?? "new")
            AssistantInput(chat: a.chat, beside: beside)
        }
        .background(.background)
        .navigationTitle(beside ? "" : a.chat.title)
    }

    private func header(_ a: AssistantView) -> some View {
        HStack(spacing: 10) {
            AssistantMark(size: beside ? 22 : 26)
            VStack(alignment: .leading, spacing: 1) {
                Text(beside ? a.name : a.chat.title).font(.system(size: beside ? 13 : 14, weight: .semibold)).lineLimit(1)
                Text(subtitle(a)).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            Button {
                if beside, let id = a.chat.id { model.engine.openAssistant(chat: id) } else { model.engine.newAssistantChat() }
            } label: {
                Image(systemName: beside ? "arrow.up.left.and.arrow.down.right" : "square.and.pencil").font(.system(size: 13, weight: .medium)).frame(width: 30, height: 26).contentShape(Rectangle())
            }
            .buttonStyle(HeaderButton())
            .help(beside ? "Groß als Chat öffnen" : "Neuer Chat")
            .opacity(beside && a.chat.id == nil ? 0 : 1)
            if !beside {
                Button { model.engine.allAssistantChats() } label: {
                    Image(systemName: "list.bullet").font(.system(size: 13, weight: .medium)).frame(width: 30, height: 26).contentShape(Rectangle())
                }
                .buttonStyle(HeaderButton())
                .help("Alle Chats")
            } else {
                Button { model.engine.closeAssistant() } label: { Image(systemName: "xmark") }
                    .buttonStyle(.borderless)
                    .help("Assistent schließen (⌘J)")
            }
        }
        .padding(.horizontal, 16)
        .frame(height: beside ? 52 : 48)
    }

    private func subtitle(_ a: AssistantView) -> String {
        if beside {
            if let c = a.chat.context { return "Sieht \(c) mit dir" }
            return "Dein Assistent"
        }
        return "Mit \(a.name) · nur für dich sichtbar"
    }
}

struct AssistantTranscript: View {
    @Environment(AppModel.self) private var model
    let chat: AssistantChatView
    let name: String
    let beside: Bool

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if let about = chat.about {
                        AboutCard(message: about)
                    }
                    if chat.loading && chat.lines.isEmpty {
                        ProgressView().controlSize(.small).frame(maxWidth: .infinity).padding(24)
                    } else if chat.lines.isEmpty {
                        AssistantIntro(name: name, beside: beside, context: chat.context)
                    }
                    ForEach(chat.lines, id: \.id) { line in
                        AssistantLine(line: line)
                            .transition(Motion.rise)
                    }
                    ForEach(chat.pending, id: \.id) { p in
                        PendingCard(pending: p, name: name)
                            .transition(.opacity)
                    }
                    Color.clear.frame(height: 4).id("end")
                }
                .padding(.horizontal, beside ? 14 : 24)
                .padding(.vertical, 16)
                .frame(maxWidth: beside ? .infinity : 760, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .defaultScrollAnchor(.bottom)
            .onChange(of: chat.lines) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
            .onChange(of: chat.pending) { _, _ in withAnimation(.snappy) { proxy.scrollTo("end", anchor: .bottom) } }
            .animation(.snappy(duration: 0.2), value: chat.lines.count)
        }
    }
}

/// What the assistant can do here, while the chat is empty, with a few first questions.
struct AssistantIntro: View {
    @Environment(AppModel.self) private var model
    let name: String
    let beside: Bool
    let context: String?

    private var starts: [String] {
        if beside, context != nil {
            return ["Fass das Wichtigste zusammen", "Was ist hier noch offen?", "Entwirf eine Antwort auf die letzte Nachricht"]
        }
        return ["Was kannst du für mich tun?", "Was habe ich verpasst?"]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            AssistantMark(size: 36)
            Text(beside ? "Frag \(name) zu \(context ?? "diesem Gespräch")" : "Chat mit \(name)").font(.title3.weight(.semibold))
            Text(beside
                ? "\(name) sieht, was hier steht, fasst zusammen und schreibt Entwürfe in dein Eingabefeld. Abschicken tust du."
                : "Derselbe Assistent wie im Web, mit deinen Rechten. Was er ändern möchte, fragt er dich vorher.")
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            FlowLayout(spacing: 6) {
                ForEach(starts, id: \.self) { start in
                    Button(start) { model.engine.sendToAssistant(text: start) }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
            }
        }
        .padding(.top, beside ? 8 : 40)
    }
}

struct AboutCard: View {
    let message: MessageView

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Avatar(person: message.author, size: 22)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(message.author.name).font(.caption.weight(.semibold))
                    Text(message.time).font(.caption).foregroundStyle(.tertiary)
                }
                RichText(spans: message.spans).font(.callout).lineLimit(6)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(alignment: .leading) { Rectangle().fill(Color.accentColor.opacity(0.6)).frame(width: 3) }
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
    }
}

struct AssistantLine: View {
    let line: AssistantLineView

    var body: some View {
        switch line.kind {
        case .mine:
            HStack {
                Spacer(minLength: 40)
                RichText(spans: line.spans)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.accentColor.opacity(0.13), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        case .reply:
            HStack(alignment: .top, spacing: 10) {
                AssistantMark(size: 22)
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(line.steps.indices, id: \.self) { i in StepLine(step: line.steps[i]) }
                    if !line.spans.isEmpty { RichText(spans: line.spans) }
                    if line.streaming { TypingDots().foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        case .error:
            Label { RichText(spans: line.spans) } icon: { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
                .font(.callout)
                .foregroundStyle(.secondary)
        }
    }
}

struct StepLine: View {
    let step: AssistantStepView

    var body: some View {
        HStack(spacing: 6) {
            switch step.state {
            case .done: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
            case .failed: Image(systemName: "xmark.circle.fill").foregroundStyle(.red)
            case .waiting: Image(systemName: "hand.raised.circle").foregroundStyle(.orange)
            case .running: ProgressView().controlSize(.mini)
            }
            Text(step.label).foregroundStyle(.secondary).lineLimit(2)
        }
        .font(.caption)
    }
}

/// A change the assistant prepared; it runs only when the person allows it.
struct PendingCard: View {
    @Environment(AppModel.self) private var model
    let pending: AssistantPendingView
    let name: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("\(name) möchte etwas ändern", systemImage: "hand.raised.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.orange)
            Text(pending.summary).fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                if pending.deciding { ProgressView().controlSize(.small) }
                Button("Ablehnen") { model.engine.decideAssistant(action: pending.id, approve: false) }
                Button("Erlauben") { model.engine.decideAssistant(action: pending.id, approve: true) }
                    .buttonStyle(.borderedProminent)
            }
            .disabled(pending.deciding)
        }
        .padding(12)
        .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.orange.opacity(0.35)))
    }
}

struct AssistantInput: View {
    @Environment(AppModel.self) private var model
    let chat: AssistantChatView
    let beside: Bool
    @State private var text = ""
    @FocusState private var focused: Bool

    private var canSend: Bool { !chat.busy && !chat.loading && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(chat.placeholder, text: $text, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(1...8)
                .focused($focused)
                .onSubmit(send)
                .padding(.vertical, 4)
            if chat.busy {
                Button { model.engine.stopAssistant() } label: {
                    Image(systemName: "stop.fill").foregroundStyle(.white).frame(width: 28, height: 26)
                        .background(Color.secondary, in: RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .help("Anhalten")
            } else {
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(canSend ? Color.white : Color.secondary)
                        .frame(width: 28, height: 26)
                        .background(canSend ? Color.accentColor : Color.clear, in: RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .help("Senden (↩)")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(focused ? Color.accentColor.opacity(0.7) : Color.secondary.opacity(0.35), lineWidth: focused ? 1.5 : 1))
        .padding(.horizontal, beside ? 12 : 16)
        .padding(.vertical, 10)
        .frame(maxWidth: beside ? .infinity : 792)
        .frame(maxWidth: .infinity)
        .animation(.snappy(duration: 0.15), value: chat.busy)
        .task(id: chat.id ?? "new") {
            NSApp.keyWindow?.makeFirstResponder(nil)
            for _ in 0..<5 where !focused {
                focused = true
                try? await Task.sleep(for: .milliseconds(40))
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .tourAssistant)) { note in
            text = note.object as? String ?? ""
            if !text.isEmpty { send() }
        }
    }

    private func send() {
        guard canSend else { return }
        model.engine.sendToAssistant(text: text)
        text = ""
    }
}

/// Every chat with the assistant, newest first, searchable by title and what was said.
struct AssistantAllChats: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @FocusState private var focused: Bool

    var body: some View {
        let a = model.assistant
        let rows = query.trimmingCharacters(in: .whitespaces).isEmpty ? a.chats : a.found
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                AssistantMark(size: 26)
                Text("Chats mit \(a.name)").font(.system(size: 14, weight: .semibold))
                Spacer()
                Button { model.engine.newAssistantChat() } label: { Label("Neuer Chat", systemImage: "square.and.pencil") }
                    .buttonStyle(.bordered)
            }
            .padding(.horizontal, 16)
            .frame(height: 48)
            Divider()
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Chats durchsuchen", text: $query).textFieldStyle(.plain).focused($focused)
                if a.searching { ProgressView().controlSize(.small) }
            }
            .padding(.horizontal, 10)
            .frame(height: 30)
            .background(.quaternary.opacity(0.6), in: RoundedRectangle(cornerRadius: 7))
            .padding(16)
            .frame(maxWidth: 760)
            ScrollView {
                LazyVStack(spacing: 2) {
                    ForEach(rows, id: \.id) { chat in
                        Button { model.engine.openAssistant(chat: chat.id) } label: { AllChatsRow(chat: chat) }
                            .buttonStyle(.plain)
                    }
                    if rows.isEmpty && !a.searching {
                        Text(query.isEmpty ? "Noch keine Chats" : "Nichts gefunden").foregroundStyle(.secondary).padding(30)
                    }
                }
                .padding(.horizontal, 10)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity)
            }
        }
        .background(.background)
        .navigationTitle("Chats")
        .onChange(of: query) { _, q in
            Task {
                try? await Task.sleep(for: .milliseconds(200))
                if q == query { model.engine.searchAssistantChats(query: q) }
            }
        }
        .onAppear { query = a.query; focused = true }
    }
}

struct AllChatsRow: View {
    let chat: AssistantChatRow
    @State private var hover = false

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "bubble.left").foregroundStyle(.secondary).frame(width: 20)
            Text(chat.title).lineLimit(1)
            Spacer()
            if chat.running { RunningDot() }
            if chat.waiting > 0 { WaitingBadge(count: chat.waiting) }
            Text(chat.when).font(.caption).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(hover ? Color.primary.opacity(0.06) : .clear, in: RoundedRectangle(cornerRadius: 7))
        .contentShape(Rectangle())
        .onHover { hover = $0 }
    }
}

extension Notification.Name {
    static let assistantDraft = Notification.Name("OpenTeamsAssistantDraft")
    static let tourAssistant = Notification.Name("OpenTeamsTourAssistant")
}
