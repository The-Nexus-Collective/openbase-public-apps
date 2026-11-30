import SwiftUI
import UIKit

/// Slack's Catch up: the unread conversations as a stack of cards, each showing what is new in
/// it. Swiping right (or Mark as read) reads it, swiping left (or Keep unread) leaves it for
/// later; the last decision can be undone. The stack is what was unread when it opened, as in
/// Slack: what comes in meanwhile waits for the next round.
struct CatchUpScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var cards: [RowView] = []
    @State private var index = 0
    /// The last decision, sent only once the next one is made (or the stack closes), so Undo
    /// can take it back.
    @State private var last: Decision?
    @State private var kept = 0
    /// The conversation open before, opened again (still unread where it was) on the way out.
    @State private var before: String?
    /// The person went on into a conversation: it is the one open after.
    @State private var opened = false
    @State private var width: CGFloat = 390
    @State private var drag: CGFloat = 0
    @State private var horizontal: Bool?
    @State private var leaving = false
    @State private var confirmAll = false

    private struct Decision {
        let row: RowView
        let read: Bool
    }

    private static let threshold: CGFloat = 110

    var body: some View {
        VStack(spacing: 0) {
            topBar
            if index < cards.count {
                stack
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                buttons
            } else if !cards.isEmpty || model.sidebar.loaded {
                done
            }
        }
        .frame(maxWidth: 600)
        .frame(maxWidth: .infinity)
        .background(Color(uiColor: .systemGroupedBackground).ignoresSafeArea())
        .onAppear(perform: start)
        .onDisappear(perform: finish)
        .onReceive(NotificationCenter.default.publisher(for: .tourCatchUp)) { _ in decide(read: true) }
        .confirmationDialog(L("Mark all as read"), isPresented: $confirmAll, titleVisibility: .visible) {
            Button(L("Mark all as read")) { markAll() }
        } message: {
            Text(L(count: cards.count - index, "%@ conversations"))
        }
    }

    // MARK: Parts

    private var topBar: some View {
        HStack {
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.body.weight(.semibold)).frame(width: 44, height: 44)
            }
            .accessibilityLabel(L("Close"))
            Spacer()
            VStack(spacing: 1) {
                Text(L("Catch up")).font(.headline)
                if index < cards.count {
                    Text(L(count: cards.count - index, "%@ left"))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .contentTransition(.numericText())
                        .monospacedDigit()
                }
            }
            .accessibilityElement(children: .combine)
            Spacer()
            Button { undo() } label: {
                Image(systemName: "arrow.uturn.backward").font(.body.weight(.semibold)).frame(width: 44, height: 44)
            }
            .accessibilityLabel(L("Undo"))
            .opacity(last == nil ? 0 : 1)
            .disabled(last == nil)
        }
        .foregroundStyle(.primary)
        .padding(.horizontal, 6)
    }

    private var stack: some View {
        GeometryReader { geo in
            let progress = min(abs(drag) / Self.threshold, 1)
            ZStack {
                if index + 1 < cards.count {
                    CatchUpCard(row: cards[index + 1], conversation: nil, open: {})
                        .scaleEffect(0.94 + 0.06 * progress)
                        // Its lower edge shows below the card in front, as the next one in a pile.
                        .offset(y: (geo.size.height * 0.03 + 10) * (1 - progress))
                        .opacity(0.6 + 0.4 * progress)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
                let row = cards[index]
                CatchUpCard(row: row, conversation: model.conversation?.channel == row.id ? model.conversation : nil) { open(row) }
                    .overlay(alignment: .topLeading) { stamp(L("Mark as read"), icon: "checkmark", tint: .green).opacity(drag > 0 ? progress : 0) }
                    .overlay(alignment: .topTrailing) { stamp(L("Keep unread"), icon: "envelope.badge", tint: .orange).opacity(drag < 0 ? progress : 0) }
                    .offset(x: drag)
                    .rotationEffect(.degrees(reduceMotion ? 0 : Double(drag / 22)), anchor: .bottom)
                    .simultaneousGesture(swipe)
                    .id(row.id)
                    .accessibilityAction(named: L("Mark as read")) { decide(read: true) }
                    .accessibilityAction(named: L("Keep unread")) { decide(read: false) }
                    .accessibilityAction(named: L("Open")) { open(row) }
            }
            .padding(.bottom, 12)
            .frame(width: geo.size.width, height: geo.size.height)
            .onAppear { width = geo.size.width }
            .onChange(of: geo.size.width) { _, new in width = new }
        }
    }

    private func stamp(_ text: String, icon: String, tint: Color) -> some View {
        Label(text, systemImage: icon)
            .font(.subheadline.weight(.bold))
            .foregroundStyle(.white)
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(tint, in: Capsule())
            .padding(14)
            .accessibilityHidden(true)
    }

    private var buttons: some View {
        HStack(spacing: 12) {
            Button { decide(read: false) } label: {
                Label(L("Keep unread"), systemImage: "envelope.badge")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            Menu {
                Button(L("Mark all as read"), systemImage: "checkmark.circle") { confirmAll = true }
            } label: {
                Label(L("Mark as read"), systemImage: "checkmark")
                    .frame(maxWidth: .infinity)
            } primaryAction: {
                decide(read: true)
            }
            .menuStyle(.button)
            .primaryButton()
        }
        .font(.body.weight(.semibold))
        .controlSize(.large)
        .disabled(leaving)
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 10)
    }

    private var done: some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 64))
                .foregroundStyle(.green)
                .symbolEffect(.bounce, value: index)
            Text(L("You’re all caught up")).font(.title2.weight(.bold))
            Text(kept > 0 ? L(count: kept, "%@ conversations stay unread for later.") : L("Nothing new to read."))
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Spacer()
            Button { dismiss() } label: { Text(L("Done")).frame(maxWidth: .infinity) }
                .primaryButton()
                .controlSize(.large)
                .padding(.horizontal, 16)
                .padding(.bottom, 10)
        }
        .padding(.horizontal, 24)
    }

    // MARK: Swiping

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 14)
            .onChanged { value in
                guard !leaving else { return }
                if horizontal == nil { horizontal = abs(value.translation.width) > abs(value.translation.height) }
                if horizontal == true { drag = value.translation.width }
            }
            .onEnded { value in
                defer { horizontal = nil }
                guard horizontal == true, !leaving else { return }
                let end = value.predictedEndTranslation.width
                if drag > Self.threshold || end > Self.threshold * 2.5 {
                    decide(read: true)
                } else if drag < -Self.threshold || end < -Self.threshold * 2.5 {
                    decide(read: false)
                } else {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.75)) { drag = 0 }
                }
            }
    }

    // MARK: Deciding

    private func start() {
        guard cards.isEmpty else { return }
        before = model.conversation?.channel
        let unread = model.rows.filter { !$0.muted && ($0.unread > 0 || $0.mentions > 0) }
        // What is meant for the person first, as Slack does: direct messages and mentions.
        cards = unread.filter(\.addressed) + unread.filter { !$0.addressed }
        if let first = cards.first { model.engine.peek(channel: first.id) }
    }

    private func decide(read: Bool) {
        guard index < cards.count, !leaving else { return }
        Haptics.tap()
        let row = cards[index]
        let next = {
            commit()
            last = Decision(row: row, read: read)
            if !read { kept += 1 }
            index += 1
            drag = 0
            leaving = false
            if index < cards.count { model.engine.peek(channel: cards[index].id) }
        }
        if reduceMotion {
            withAnimation(.easeOut(duration: 0.15)) { next() }
            return
        }
        leaving = true
        withAnimation(.easeIn(duration: 0.2)) {
            drag = (read ? 1 : -1) * (width + 200)
        } completion: {
            var instant = Transaction()
            instant.disablesAnimations = true
            withTransaction(instant) { next() }
        }
    }

    private func undo() {
        guard let decision = last, !leaving else { return }
        Haptics.pick()
        last = nil
        if !decision.read { kept -= 1 }
        index -= 1
        model.engine.peek(channel: decision.row.id)
        guard !reduceMotion else { return }
        var instant = Transaction()
        instant.disablesAnimations = true
        withTransaction(instant) { drag = (decision.read ? 1 : -1) * (width + 200) }
        withAnimation(.spring(response: 0.35, dampingFraction: 0.8)) { drag = 0 }
    }

    /// Sends the decision Undo could still take back.
    private func commit() {
        if let decision = last, decision.read { model.engine.markRead(channel: decision.row.id) }
        last = nil
    }

    private func markAll() {
        commit()
        for row in cards[index...] { model.engine.markRead(channel: row.id) }
        withAnimation(.snappy) { index = cards.count }
    }

    /// However the stack goes away: what was decided is sent, and the conversation open before
    /// is open again, without reading what came in it meanwhile.
    private func finish() {
        commit()
        if !opened, let before, before != model.conversation?.channel { model.engine.peek(channel: before) }
    }

    /// Opens the whole conversation to answer in it; it is read there as anywhere else.
    private func open(_ row: RowView) {
        opened = true
        dismiss()
        model.engine.open(channel: row.id)
        model.show(channel: row.id)
    }
}

/// One conversation of the stack: what it is and its new messages, the way the conversation
/// draws them. A tap opens it.
private struct CatchUpCard: View {
    let row: RowView
    let conversation: ConversationView?
    let open: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 22, style: .continuous)
        VStack(spacing: 0) {
            Button(action: open) { header }
                .buttonStyle(.plain)
                .accessibilityHint(L("Open"))
            Divider()
            messages
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .contentShape(Rectangle())
                .onTapGesture(perform: open)
        }
        .background(Color(uiColor: .secondarySystemGroupedBackground), in: shape)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color.primary.opacity(0.08)))
        .shadow(color: .black.opacity(0.12), radius: 14, y: 6)
    }

    private var header: some View {
        HStack(spacing: 12) {
            RowIcon(row: row, size: 32).frame(width: 34)
            VStack(alignment: .leading, spacing: 2) {
                title.font(.headline).lineLimit(1)
                Text(detail).font(.subheadline).foregroundStyle(row.mentions > 0 ? Color.red : .secondary).lineLimit(1)
            }
            Spacer(minLength: 8)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
    }

    private var title: Text {
        switch row.kind {
        case .channel: Text(verbatim: "#\(row.title)")
        case .private: Text("\(Image(systemName: "lock.fill")) \(Text(verbatim: row.title))")
        case .direct, .group: Text(verbatim: row.title)
        }
    }

    private var detail: String {
        let new = row.mentions > 0 ? L(count: Int(row.mentions), "%@ mentions") : L(count: Int(max(row.unread, 1)), "%@ new messages")
        return row.when.isEmpty ? new : "\(new) · \(row.when)"
    }

    @ViewBuilder private var messages: some View {
        if let conversation, conversation.fresh || !conversation.messages.isEmpty {
            let shown = newMessages(conversation)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(shown, id: \.key) { MessageRow(message: $0, thread: false) }
                }
                .padding(.vertical, 8)
                // Reading only: what a message offers (threads, files, reactions) is a tap away in the conversation.
                .allowsHitTesting(false)
            }
            .scrollIndicators(.hidden)
            .defaultScrollAnchor(.top)
        } else {
            SkeletonRows().allowsHitTesting(false)
        }
    }

    /// The messages below the line of the unread, or, before the conversation knows where the
    /// person left off, as many of the newest as are unread. The first starts a group again.
    private func newMessages(_ conversation: ConversationView) -> [MessageView] {
        let all = conversation.messages
        let start = all.lastIndex(where: \.unreadAbove) ?? max(0, all.count - Int(max(row.unread, 1)))
        var shown = Array(all[start...])
        for i in shown.indices {
            shown[i].unreadAbove = false
            if i == shown.startIndex {
                shown[i].compact = false
                shown[i].day = nil
            }
        }
        return shown
    }
}

private extension RowView {
    /// Meant for the person: a direct message or a mention.
    var addressed: Bool { mentions > 0 || kind == .direct || kind == .group }
}

extension Notification.Name {
    /// The tour marks the card in front read, to show the next one.
    static let tourCatchUp = Notification.Name("OpenTeamsTourCatchUp")
}
