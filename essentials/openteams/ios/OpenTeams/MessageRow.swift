import SwiftUI

/// One message as a cell of the list draws it. It reads nothing observable of the model (only
/// the engine, to act), so a cell redraws only when the list hands it a changed message.
struct MessageRow: View {
    @Environment(AppModel.self) private var model
    let message: MessageView
    let thread: Bool
    /// In Threads or Saved, where the viewer has no conversation to step through.
    var listed = false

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
                Color.clear.frame(width: 36, height: 1)
            } else if message.bot == nil {
                profileLink { Avatar(person: message.author, size: 36) }
            } else {
                Avatar(person: message.author, size: 36)
            }
            VStack(alignment: .leading, spacing: 4) {
                if !message.compact { header }
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 14)
        .padding(.top, message.compact ? 2 : 10)
        .padding(.bottom, 3)
        .background(background)
        // Only the fade animates; a height change at the same moment must reach the list at once.
        .animation(.easeOut(duration: 0.3)) { $0.opacity(sending ? 0.55 : 1) }
        .accessibilityElement(children: .combine)
    }

    /// The author's picture or name: a tap opens their profile.
    private func profileLink<Label: View>(@ViewBuilder _ label: () -> Label) -> some View {
        Button { model.showProfile(message.author.id) } label: { label().contentShape(Rectangle()) }
            .buttonStyle(.plain)
            .accessibilityHint(L("Show profile"))
    }

    private var sending: Bool {
        switch message.delivery {
        case .sending, .waiting: return true
        case .delivered, .failed: return false
        }
    }

    private var failed: Bool {
        if case .failed = message.delivery { return true }
        return false
    }

    @ViewBuilder private var background: some View {
        if failed { Color.red.opacity(0.07) }
        else if message.marked { Color.yellow.opacity(0.2) }
        else { Color.clear }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if let bot = message.bot {
                Text(bot).font(.subheadline.weight(.semibold)).lineLimit(1)
            } else {
                profileLink { Text(message.author.name).font(.subheadline.weight(.semibold)).lineLimit(1) }
                StatusEmoji(person: message.author).font(.subheadline)
            }
            if message.bot != nil {
                Text(L("App")).font(.caption2.weight(.semibold)).padding(.horizontal, 4).background(.quaternary, in: RoundedRectangle(cornerRadius: 3))
            }
            Text(message.time).font(.caption).foregroundStyle(.secondary).monospacedDigit()
            if message.pinned { Image(systemName: "pin.fill").font(.caption2).foregroundStyle(.orange) }
            if message.saved { Image(systemName: "bookmark.fill").font(.caption2).foregroundStyle(.tint).accessibilityLabel(L("Saved")) }
        }
    }

    @ViewBuilder private var content: some View {
        if message.deleted {
            Text(L("This message was deleted.")).italic().foregroundStyle(.secondary)
        } else if !message.spans.isEmpty {
            (RichText.text(message.spans) + Text(message.edited ? "  " + L("(edited)") : "").font(.caption).foregroundColor(.secondary))
                .foregroundStyle(message.notice ? .secondary : .primary)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let reference = message.meeting {
            Button {
                model.engine.openMeeting(workspace: nil, meeting: reference, link: message.meetingUrl, title: model.conversation?.title ?? L("Meeting"))
            } label: { Label(L("Join"), systemImage: "video.fill").font(.subheadline.weight(.semibold)) }
                .primaryButton()
                .controlSize(.small)
        } else if let url = message.meetingUrl, let link = URL(string: url) {
            Link(destination: link) { Label(L("Join"), systemImage: "video.fill").font(.subheadline.weight(.semibold)) }
                .primaryButton()
                .controlSize(.small)
        }
        ForEach(message.files, id: \.id) { file in
            Button {
                if file.image && file.preview != nil && !listed {
                    model.viewing = ImageViewing(file: file.id, thread: thread)
                } else {
                    model.engine.openFile(id: file.id, name: file.name)
                }
            } label: { FileCard(file: file) }
                .buttonStyle(.plain)
        }
        ForEach(message.links, id: \.url) { link in LinkCard(link: link) }
        if !message.controls.isEmpty { SlackControls(message: message) }
        if message.onlyMe { OnlyYou(message: message) }
        if !message.reactions.isEmpty { Reactions(message: message) }
        if message.replies > 0 && !thread {
            Button { model.engine.openThread(message: message.id) } label: {
                HStack(spacing: 6) {
                    ForEach(message.repliers.prefix(3), id: \.id) { p in Avatar(person: p, size: 20) }
                    Text(L(count: Int(message.replies), "%@ replies"))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Color.accentColor)
                    if let last = message.lastReply { Text(last).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                .padding(.vertical, 4)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        if let echo = message.echoOf, !thread {
            Button(L("View in thread")) { model.engine.openThread(message: echo) }
                .font(.caption)
        }
        delivery
    }

    @ViewBuilder private var delivery: some View {
        switch message.delivery {
        case .delivered, .sending: EmptyView()
        case .waiting:
            Label(L("Sends as soon as you are connected"), systemImage: "clock").font(.caption).foregroundStyle(.secondary)
        case .failed(let reason):
            VStack(alignment: .leading, spacing: 4) {
                Label(reason, systemImage: "exclamationmark.circle.fill").foregroundStyle(.red)
                HStack(spacing: 14) {
                    Button(L("Send again")) { model.engine.retry(key: message.id) }
                    Button(L("Discard"), role: .destructive) { model.engine.discard(key: message.id) }
                }
                .buttonStyle(.borderless)
            }
            .font(.caption)
        }
    }
}

struct DayDivider: View {
    let label: String

    var body: some View {
        HStack(spacing: 10) {
            Rectangle().fill(.separator).frame(height: 0.5)
            Text(label)
                .font(.caption.weight(.semibold))
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(Color(uiColor: .systemBackground), in: Capsule())
                .overlay(Capsule().strokeBorder(.separator))
            Rectangle().fill(.separator).frame(height: 0.5)
        }
        .padding(.horizontal, 14)
        .padding(.top, 14)
        .padding(.bottom, 4)
    }
}

struct UnreadDivider: View {
    var body: some View {
        HStack(spacing: 8) {
            Rectangle().fill(Color.red.opacity(0.7)).frame(height: 1)
            Text(L("New")).font(.caption.weight(.bold)).foregroundStyle(.red)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 4)
    }
}

struct ThreadDivider: View {
    let count: Int

    var body: some View {
        HStack(spacing: 8) {
            Text(L(count: Int(count), "%@ replies")).font(.caption).foregroundStyle(.secondary)
            Rectangle().fill(.separator).frame(height: 0.5)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
    }
}

struct ConversationStart: View {
    let conv: ConversationView

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            conv.headingText.font(.title2.weight(.bold))
            Text(conv.direct ? L("This is the beginning of your direct messages.") : L("This is the beginning of %1$@. %2$@", conv.heading, conv.topic))
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14)
        .padding(.top, 24)
        .padding(.bottom, 8)
    }
}

/// Grey lines where messages will be, while a conversation loads for the first time.
struct SkeletonRows: View {
    private static let lines: [(CGFloat, CGFloat, Bool)] = [
        (96, 260, true), (120, 200, false), (84, 280, false), (140, 220, true), (104, 240, false), (112, 170, false),
    ]
    @State private var dim = false

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            ForEach(Array(Self.lines.enumerated()), id: \.offset) { _, line in
                HStack(alignment: .top, spacing: 10) {
                    RoundedRectangle(cornerRadius: 10, style: .continuous).frame(width: 36, height: 36)
                    VStack(alignment: .leading, spacing: 8) {
                        Capsule().frame(width: line.0, height: 10)
                        Capsule().frame(width: line.1, height: 10)
                        if line.2 { Capsule().frame(width: line.1 * 0.6, height: 10) }
                    }
                    .padding(.top, 2)
                }
            }
        }
        .foregroundStyle(.quaternary)
        .padding(.horizontal, 14)
        .padding(.vertical, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .opacity(dim ? 0.55 : 1)
        .onAppear {
            guard !UIAccessibility.isReduceMotionEnabled else { return }
            withAnimation(.easeInOut(duration: 0.8).repeatForever(autoreverses: true)) { dim = true }
        }
        .accessibilityLabel(L("Loading"))
    }
}

struct Reactions: View {
    @Environment(AppModel.self) private var model
    let message: MessageView

    var body: some View {
        FlowLayout(spacing: 5) {
            ForEach(message.reactions, id: \.emoji) { r in
                ReactionChip(reaction: r) {
                    Haptics.pick()
                    model.engine.react(message: message.id, emoji: r.emoji)
                } hold: {
                    Haptics.tap()
                    model.reacted = Reacted(message: message.id, reactions: message.reactions, selected: r.emoji)
                } pressing: {
                    model.pressingReaction = $0
                }
            }
        }
        .padding(.top, 2)
    }
}

/// A tap adds or takes back the own reaction; a long press shows who reacted, as in Slack.
/// Not a Button: a Button would also fire its tap when the long press lets go.
private struct ReactionChip: View {
    let reaction: ReactionView
    let tap: () -> Void
    let hold: () -> Void
    let pressing: (Bool) -> Void
    @State private var pressed = false

    var body: some View {
        chip
            .scaleEffect(pressed && !UIAccessibility.isReduceMotionEnabled ? 0.88 : 1)
            .animation(.spring(response: 0.22, dampingFraction: 0.55), value: pressed)
            .onTapGesture(perform: tap)
            .onLongPressGesture(minimumDuration: 0.4, perform: hold) { down in
                pressed = down
                pressing(down)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction(.default, tap)
            .accessibilityAction(named: Text(L("Reactions")), hold)
    }

    private var label: String { "\(reaction.emoji) \(reaction.count): \(reaction.people)" }

    private var chip: some View {
        HStack(spacing: 4) {
            Text(reaction.emoji)
            Text("\(reaction.count)").font(.caption.weight(.semibold)).monospacedDigit().contentTransition(.numericText())
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(reaction.mine ? Color.accentColor.opacity(0.16) : Color.primary.opacity(0.06), in: Capsule())
        .overlay(Capsule().strokeBorder(reaction.mine ? Color.accentColor.opacity(0.7) : Color.clear))
        .contentShape(Capsule())
    }
}

/// Who reacted to a message: one tab per reaction, the long-pressed one open, everyone who
/// gave it below with their picture.
struct ReactedSheet: View {
    let reacted: Reacted
    @State private var selected: String

    init(reacted: Reacted) {
        self.reacted = reacted
        _selected = State(initialValue: reacted.selected)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(reacted.reactions, id: \.emoji) { r in
                            Button {
                                Haptics.pick()
                                selected = r.emoji
                            } label: {
                                HStack(spacing: 4) {
                                    Text(r.emoji)
                                    Text("\(r.count)").font(.subheadline.weight(.semibold)).monospacedDigit()
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(r.emoji == selected ? Color.accentColor.opacity(0.16) : Color.primary.opacity(0.06), in: Capsule())
                                .overlay(Capsule().strokeBorder(r.emoji == selected ? Color.accentColor.opacity(0.7) : Color.clear))
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(r.emoji == selected ? .isSelected : [])
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                }
                List(reacted.reactions.first { $0.emoji == selected }?.who ?? [], id: \.id) { person in
                    HStack(spacing: 12) {
                        Avatar(person: person, size: 32)
                        Text(person.name)
                        if !person.statusEmoji.isEmpty { Text(person.statusEmoji) }
                    }
                }
                .listStyle(.plain)
            }
            .navigationTitle(L("Reactions"))
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

/// Shrinks a little while pressed and springs back, so a tap is felt.
struct Springy: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed && !UIAccessibility.isReduceMotionEnabled ? 0.88 : 1)
            .animation(.spring(response: 0.22, dampingFraction: 0.55), value: configuration.isPressed)
    }
}

struct FileCard: View {
    let file: FileView
    @Environment(\.displayScale) private var scale

    var body: some View {
        if file.image {
            // A fixed size whether or not the picture is here yet, so the row never jumps.
            DiskImage(path: file.preview, pixels: Int(280 * scale)) {
                Rectangle().fill(.quaternary.opacity(0.5)).overlay(ProgressView())
            }
            .frame(width: 280, height: 200)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(.separator))
            .accessibilityLabel(file.name)
        } else {
            HStack(spacing: 10) {
                Image(systemName: icon)
                    .font(.title3)
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 38, height: 38)
                    .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 9))
                VStack(alignment: .leading, spacing: 2) {
                    Text(file.name).font(.subheadline.weight(.medium)).lineLimit(1)
                    Text(file.size).font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            .padding(8)
            .frame(maxWidth: 320, alignment: .leading)
            .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private var icon: String {
        let type = file.contentType
        if type.hasPrefix("image/") { return "photo" }
        if type.hasPrefix("video/") { return "film" }
        if type.hasPrefix("audio/") { return "waveform" }
        if type.contains("pdf") { return "doc.richtext" }
        if type.contains("zip") { return "doc.zipper" }
        return "doc.text"
    }
}

struct LinkCard: View {
    let link: LinkView

    var body: some View {
        if let url = URL(string: link.url) {
            Link(destination: url) { card }.buttonStyle(.plain)
        } else {
            card
        }
    }

    private var card: some View {
        HStack(spacing: 0) {
            Rectangle().fill(Color.accentColor.opacity(0.6)).frame(width: 3)
            VStack(alignment: .leading, spacing: 2) {
                if !link.site.isEmpty { Text(link.site).font(.caption).foregroundStyle(.secondary) }
                Text(link.title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.accentColor).lineLimit(2)
                if !link.description.isEmpty { Text(link.description).font(.footnote).foregroundStyle(.secondary).lineLimit(3) }
            }
            .multilineTextAlignment(.leading)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
        }
        .frame(maxWidth: 420, alignment: .leading)
    }
}

/// A message's text from the engine's styled runs.
enum RichText {
    static func text(_ spans: [Span]) -> Text {
        Text(attributed(spans))
    }

    static func attributed(_ spans: [Span]) -> AttributedString {
        var out = AttributedString()
        for span in spans {
            var part = AttributedString(span.kind == .break ? "\n" : span.text)
            switch span.kind {
            case .text, .break: break
            case .bold: part.font = .body.bold()
            case .italic: part.font = .body.italic()
            case .strike: part.strikethroughStyle = .single
            case .code, .codeBlock:
                part.font = .system(.callout, design: .monospaced)
                // The text's own colour on a tint: red and pink already mean new, error and delete.
                part.backgroundColor = Color.primary.opacity(0.08)
            case .quote:
                part = AttributedString("▍ ")
                part.foregroundColor = Color.secondary.opacity(0.6)
            case .bullet:
                part = AttributedString("  •  ")
                part.foregroundColor = Color.secondary
            case .mention:
                part.foregroundColor = Color.accentColor
                part.backgroundColor = Color.accentColor.opacity(0.12)
                part.font = .body.weight(.medium)
            case .mentionMe, .everyone:
                part.foregroundColor = Color.orange
                part.backgroundColor = Color.yellow.opacity(0.3)
                part.font = .body.weight(.semibold)
            case .link:
                if let url = URL(string: span.target) { part.link = url }
                // The accent is neutral, so a link is told from text by its line, as on the web.
                part.foregroundColor = Color.accentColor
                part.underlineStyle = .single
            case .match:
                part.font = .body.weight(.semibold)
                part.backgroundColor = Color.yellow.opacity(0.35)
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
