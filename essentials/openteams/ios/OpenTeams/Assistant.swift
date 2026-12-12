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

/// The assistant first among the direct messages, as on the Mac: where its chats open.
struct AssistantRow: View {
    @Environment(AppModel.self) private var model
    var size: CGFloat = 44
    let open: () -> Void

    var body: some View {
        let a = model.assistant
        Button(action: open) {
            HStack(spacing: 12) {
                AssistantMark(size: size)
                VStack(alignment: .leading, spacing: 2) {
                    Text(a.name).font(.body.weight(a.waiting > 0 ? .semibold : .regular)).lineLimit(1)
                    Text(a.chats.first?.title ?? L("Your assistant")).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 4)
                if a.chats.contains(where: \.running) { RunningDot() }
                if a.waiting > 0 {
                    Badge(count: a.waiting).accessibilityLabel(L(count: Int(a.waiting), "%@ changes wait for your decision"))
                }
            }
            .padding(.vertical, size > 30 ? 4 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button { model.engine.newAssistantChat() } label: { Label(L("New chat"), systemImage: "square.and.pencil") }
            Button { model.engine.allAssistantChats() } label: { Label(L("All chats …"), systemImage: "list.bullet") }
        }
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
                guard !UIAccessibility.isReduceMotionEnabled else { on = true; return }
                withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { on = true }
            }
            .accessibilityLabel(L("Writing a reply"))
    }
}

/// The assistant on its own screen: a chat, or every chat to pick one.
struct AssistantScreen: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let a = model.assistant
        Group {
            if a.place == .all {
                AssistantAllChats()
            } else {
                AssistantChat(beside: false)
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .principal) {
                HStack(spacing: 8) {
                    AssistantMark(size: 22)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(a.place == .all ? L("Chats with %@", a.name) : a.chat.title).font(.headline).lineLimit(1)
                        if a.place != .all {
                            Text(L("With %@ · only visible to you", a.name)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                if a.place != .all {
                    Button { model.engine.allAssistantChats() } label: { Image(systemName: "list.bullet") }
                        .accessibilityLabel(L("All chats"))
                }
                Button { model.engine.newAssistantChat() } label: { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel(L("New chat"))
            }
        }
    }
}

/// The assistant over the open conversation, where it sees what is open there.
struct AssistantSheet: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let a = model.assistant
        NavigationStack {
            AssistantChat(beside: true)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .principal) {
                        HStack(spacing: 8) {
                            AssistantMark(size: 22)
                            VStack(alignment: .leading, spacing: 0) {
                                Text(a.name).font(.headline).lineLimit(1)
                                Text(a.chat.context.map { L("Sees %@ with you", $0) } ?? L("Your assistant"))
                                    .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                        }
                    }
                    ToolbarItem(placement: .topBarLeading) {
                        Button { model.engine.closeAssistant() } label: { Image(systemName: "xmark") }
                            .accessibilityLabel(L("Close"))
                    }
                    if let id = a.chat.id {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button { model.engine.openAssistant(chat: id) } label: { Image(systemName: "arrow.up.left.and.arrow.down.right") }
                                .accessibilityLabel(L("Open large as a chat"))
                        }
                    }
                }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Color(uiColor: .systemBackground))
    }
}

/// A chat with the assistant: what was said, the changes it waits to be allowed, the field to write.
struct AssistantChat: View {
    @Environment(AppModel.self) private var model
    let beside: Bool

    var body: some View {
        let a = model.assistant
        AssistantTranscript(chat: a.chat, name: a.name, beside: beside)
            .id(a.chat.id ?? "new")
            .safeAreaInset(edge: .bottom, spacing: 0) { AssistantInput(chat: a.chat) }
    }
}

struct AssistantTranscript: View {
    let chat: AssistantChatView
    let name: String
    let beside: Bool

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 14) {
                    if let about = chat.about { AboutCard(message: about) }
                    if chat.loading && chat.lines.isEmpty {
                        ProgressView().frame(maxWidth: .infinity).padding(24)
                    } else if chat.lines.isEmpty {
                        AssistantIntro(name: name, beside: beside, context: chat.context)
                    }
                    ForEach(chat.lines, id: \.id) { AssistantLine(line: $0) }
                    ForEach(chat.pending, id: \.id) { PendingCard(pending: $0, name: name) }
                    if let consent = chat.consent { ConsentCard(consent: consent) }
                    Color.clear.frame(height: 4).id("end")
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: chat.lines) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
            .onChange(of: chat.pending) { _, _ in withAnimation(.snappy) { proxy.scrollTo("end", anchor: .bottom) } }
            .onChange(of: chat.consent) { _, _ in proxy.scrollTo("end", anchor: .bottom) }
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
            return [L("Summarise the most important points"), L("What is still open here?"), L("Draft a reply to the last message")]
        }
        return [L("What can you do for me?"), L("What did I miss?")]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            AssistantMark(size: 40)
            Text(beside ? L("Ask %1$@ about %2$@", name, context ?? L("this conversation")) : L("Chat with %@", name))
                .font(.title3.weight(.semibold))
            Text(beside
                ? L("%@ sees what is here, summarises and writes drafts into your message field. You send them.", name)
                : L("The same assistant as on the web, with your permissions. It asks you before it changes anything."))
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            FlowLayout(spacing: 8) {
                ForEach(starts, id: \.self) { start in
                    Button(start) { model.engine.sendToAssistant(text: start) }
                        .buttonStyle(.bordered)
                        .buttonBorderShape(.capsule)
                        .controlSize(.small)
                }
            }
        }
        .padding(.top, beside ? 4 : 32)
    }
}

/// The message the person asked about, above the chat.
struct AboutCard: View {
    let message: MessageView

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Avatar(person: message.author, size: 24)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(message.author.name).font(.caption.weight(.semibold))
                    Text(message.time).font(.caption).foregroundStyle(.tertiary)
                }
                RichText.text(message.spans).font(.callout).lineLimit(6)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(alignment: .leading) { Rectangle().fill(Color.accentColor.opacity(0.6)).frame(width: 3) }
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

struct AssistantLine: View {
    let line: AssistantLineView

    var body: some View {
        switch line.kind {
        case .mine:
            HStack {
                Spacer(minLength: 48)
                RichText.text(line.spans)
                    .textSelection(.enabled)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.accentColor.opacity(0.13), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
        case .reply:
            HStack(alignment: .top, spacing: 10) {
                AssistantMark(size: 24)
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(line.steps.indices, id: \.self) { StepLine(step: line.steps[$0]) }
                    if !line.spans.isEmpty { RichText.text(line.spans).textSelection(.enabled) }
                    if line.streaming { ProgressView().controlSize(.small) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        case .error:
            Label { RichText.text(line.spans) } icon: { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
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
        VStack(alignment: .leading, spacing: 10) {
            Label(L("%@ would like to change something", name), systemImage: "hand.raised.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.orange)
            Text(pending.summary).fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                if pending.deciding { ProgressView() }
                Button(L("Decline")) { model.engine.decideAssistant(action: pending.id, approve: false) }
                    .buttonStyle(.bordered)
                Button(L("Allow")) { model.engine.decideAssistant(action: pending.id, approve: true) }
                    .primaryButton()
            }
            .disabled(pending.deciding)
        }
        .padding(12)
        .background(Color.orange.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.orange.opacity(0.35)))
    }
}

/// Asked once before the assistant sends anything to the AI; "Not now" sends nothing.
struct ConsentCard: View {
    @Environment(AppModel.self) private var model
    let consent: AssistantConsentView

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(consent.title, systemImage: "sparkle")
                .font(.subheadline.weight(.semibold))
            Text(consent.text).font(.callout).fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button(consent.no) { model.engine.answerAssistantConsent(yes: false) }
                    .buttonStyle(.bordered)
                Button(consent.yes) { model.engine.answerAssistantConsent(yes: true) }
                    .primaryButton()
            }
        }
        .padding(12)
        .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.accentColor.opacity(0.35)))
    }
}

struct AssistantInput: View {
    @Environment(AppModel.self) private var model
    let chat: AssistantChatView
    @State private var text = ""

    private var canSend: Bool { !chat.busy && !chat.loading && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(chat.placeholder, text: $text, axis: .vertical)
                .lineLimit(1...6)
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            if chat.busy {
                Button { model.engine.stopAssistant() } label: {
                    Image(systemName: "stop.circle.fill").font(.system(size: 32)).foregroundStyle(.secondary)
                }
                .accessibilityLabel(L("Stop"))
            } else {
                Button(action: send) {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 32))
                        .foregroundStyle(canSend ? Color.accentColor : Color.secondary.opacity(0.5))
                }
                .disabled(!canSend)
                .accessibilityLabel(L("Send"))
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(.bar)
        .animation(.snappy(duration: 0.15), value: chat.busy)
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

    var body: some View {
        let a = model.assistant
        let rows = query.trimmingCharacters(in: .whitespaces).isEmpty ? a.chats : a.found
        List(rows, id: \.id) { chat in
            Button { model.engine.openAssistant(chat: chat.id) } label: {
                HStack(spacing: 10) {
                    Text(chat.title).lineLimit(1)
                    Spacer()
                    if chat.running { RunningDot() }
                    if chat.waiting > 0 { Badge(count: chat.waiting) }
                    Text(chat.when).font(.caption).foregroundStyle(.secondary)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .listStyle(.plain)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: L("Search chats"))
        .overlay {
            if a.searching && rows.isEmpty {
                ProgressView()
            } else if rows.isEmpty {
                ContentUnavailableView(query.isEmpty ? L("No chats yet") : L("Nothing found"), systemImage: "bubble.left")
            }
        }
        .task(id: query) {
            try? await Task.sleep(for: .milliseconds(200))
            if !Task.isCancelled { model.engine.searchAssistantChats(query: query) }
        }
        .onAppear { query = a.query }
    }
}

extension Notification.Name {
    static let assistantDraft = Notification.Name("OpenTeamsAssistantDraft")
    static let tourAssistant = Notification.Name("OpenTeamsTourAssistant")
}
