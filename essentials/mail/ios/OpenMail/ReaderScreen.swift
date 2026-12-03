import SwiftUI
import WebKit

/// The open mail: who wrote it to whom, the rest of its conversation, the bookings it
/// confirms, the text, an invitation to answer, the attachments, and what can be done with it.
struct ReaderScreen: View {
    @Environment(AppModel.self) private var model
    @State private var details = false

    var body: some View {
        if let message = model.message {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    ThreadItems(items: earlier(message), folds: true)
                    header(message)
                    if let invitation = message.invitation { InvitationCard(invitation: invitation) }
                    if let bookings = message.bookings { BookingCard(bookings: bookings) }
                    Divider()
                    if message.loading && message.text.isEmpty && message.html == nil {
                        ProgressView().frame(maxWidth: .infinity)
                    } else if let error = message.error {
                        Text(error).foregroundStyle(.secondary)
                    } else {
                        MailBody(html: message.html, text: message.text, reference: message.reference)
                    }
                    if !message.attachments.isEmpty {
                        Divider()
                        ForEach(message.attachments, id: \.index) { attachment in
                            Button { model.engine.openAttachment(index: attachment.index) } label: {
                                Label {
                                    VStack(alignment: .leading) {
                                        Text(attachment.name).lineLimit(1)
                                        Text(ByteCountFormatter.string(fromByteCount: Int64(attachment.size), countStyle: .file))
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                } icon: {
                                    Image(systemName: "doc")
                                }
                            }
                            .buttonStyle(.bordered)
                            .contextMenu {
                                Button { model.saveToDrive(.attachment(index: attachment.index)) } label: {
                                    Label(L("Save to Drive"), systemImage: "externaldrive")
                                }
                            }
                        }
                    }
                    ThreadItems(items: later(message), folds: false)
                }
                .padding()
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { tools(message) }
            .sheet(isPresented: Binding(get: { model.message?.original != nil }, set: { if !$0 { model.engine.closeOriginal() } })) {
                OriginalSheet().environment(model)
            }
        } else {
            ProgressView()
        }
    }

    private func earlier(_ message: MessageView) -> [ThreadItemView] {
        Array(message.thread.prefix { !$0.current })
    }

    private func later(_ message: MessageView) -> [ThreadItemView] {
        guard let i = message.thread.firstIndex(where: \.current) else { return [] }
        return Array(message.thread.suffix(from: i + 1))
    }

    private func header(_ message: MessageView) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(message.subject.isEmpty ? L("(no subject)") : message.subject)
                .font(.title3.weight(.semibold))
                .textSelection(.enabled)
            HStack(alignment: .firstTextBaseline) {
                Text(message.from.map(\.label).joined(separator: ", ")).font(.headline)
                Spacer()
                Text(Date(seconds: message.date).formatted(date: .abbreviated, time: .shortened))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            Button { details.toggle() } label: {
                Text(L("To: %@", message.to.map(\.label).joined(separator: ", ")))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(details ? nil : 1)
                    .multilineTextAlignment(.leading)
            }
            .buttonStyle(.plain)
            if details {
                if !message.cc.isEmpty {
                    Text(L("Cc: %@", message.cc.map(\.label).joined(separator: ", "))).font(.subheadline).foregroundStyle(.secondary)
                }
                ForEach(message.from, id: \.address) { Text($0.address).font(.footnote).foregroundStyle(.secondary) }
            }
            if let origin = model.origin(of: message.reference, text: message.origin) {
                OriginLine(origin: origin)
            }
        }
    }

    @ToolbarContentBuilder
    private func tools(_ message: MessageView) -> some ToolbarContent {
        if let position = model.position, position.count > 1 {
            ToolbarItem(placement: .principal) {
                Text(L("%1$@ of %2$@", "\(position.index + 1)", "\(position.count)"))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { model.step(-1) } label: { Image(systemName: "chevron.up") }
                    .accessibilityLabel(L("Newer"))
                    .disabled(position.index == 0)
                Button { model.step(1) } label: { Image(systemName: "chevron.down") }
                    .accessibilityLabel(L("Older"))
                    .disabled(position.index + 1 >= position.count)
            }
        }
        ToolbarItem(placement: .topBarTrailing) { MoreMenu(message: message) }
        ToolbarItemGroup(placement: .bottomBar) {
            Button { model.act(.flag) } label: {
                Image(systemName: message.flagged ? "flag.fill" : "flag")
            }
            .accessibilityLabel(message.flagged ? L("Unflag") : L("Flag"))
            Menu {
                ForEach(model.folders(of: message.reference), id: \.id) { folder in
                    Button { model.engine.moveTo(references: [message.reference], folder: folder.id) } label: {
                        Label(folder.name, systemImage: folder.role.symbol)
                    }
                }
            } label: {
                Image(systemName: "folder")
            }
            .accessibilityLabel(L("Move"))
            if message.role != .archive {
                Button { model.act(.archive) } label: { Image(systemName: "archivebox") }
                    .accessibilityLabel(L("Archive"))
            }
            Button(role: .destructive) { model.act(.trash) } label: { Image(systemName: "trash") }
                .accessibilityLabel(L("Trash"))
            Spacer()
            Menu {
                Button { model.act(.reply) } label: { Label(L("Reply"), systemImage: "arrowshape.turn.up.left") }
                Button { model.act(.replyAll) } label: { Label(L("Reply all"), systemImage: "arrowshape.turn.up.left.2") }
                Button { model.act(.forward) } label: { Label(L("Forward"), systemImage: "arrowshape.turn.up.right") }
                Divider()
                Button { model.act(.unread) } label: {
                    Label(L("Mark as unread"), systemImage: "envelope.badge")
                }
            } label: {
                // A tap opens the choices: Reply all and Forward behind a long press went unseen.
                Image(systemName: "arrowshape.turn.up.left")
            }
            .accessibilityLabel(L("Reply"))
        }
    }
}

/// Sharing, copying, Drive, spam and the original: what the reader keeps behind one button.
private struct MoreMenu: View {
    @Environment(AppModel.self) private var model
    let message: MessageView

    var body: some View {
        Menu {
            if let link = message.link.flatMap(URL.init(string:)) {
                ShareLink(item: link) { Label(L("Share link to mail"), systemImage: "link") }
            }
            if let sender = message.from.first {
                Button {
                    UIPasteboard.general.string = sender.address
                    model.say(L("Address copied"))
                } label: {
                    Label(L("Copy address"), systemImage: "doc.on.doc")
                }
            }
            Menu {
                Button { model.saveToDrive(.original) } label: { Label(L("Original message"), systemImage: "envelope") }
                ForEach(message.attachments, id: \.index) { attachment in
                    Button { model.saveToDrive(.attachment(index: attachment.index)) } label: { Label(attachment.name, systemImage: "doc") }
                }
            } label: {
                Label(L("Save to Drive"), systemImage: "externaldrive")
            }
            Divider()
            if message.role == .junk {
                Button { model.act(.spam) } label: { Label(L("Not spam"), systemImage: "tray.and.arrow.down") }
            } else if message.role != .drafts && message.role != .sent {
                Button { model.act(.spam) } label: { Label(L("Report spam"), systemImage: "xmark.bin") }
            }
            Button { model.engine.showOriginal() } label: {
                Label(L("Show original"), systemImage: "chevron.left.forwardslash.chevron.right")
            }
        } label: {
            Image(systemName: "ellipsis.circle")
        }
        .accessibilityLabel(L("More"))
    }
}

/// The other mail of the conversation, each a line that opens it. Above the open mail, the
/// older ones fold into one line when there are many, as the web reader folds them.
private struct ThreadItems: View {
    @Environment(AppModel.self) private var model
    let items: [ThreadItemView]
    let folds: Bool
    @State private var unfolded = false

    var body: some View {
        if !items.isEmpty {
            VStack(spacing: 6) {
                if folds && items.count > 2 && !unfolded {
                    line(items[0])
                    Button { unfolded = true } label: {
                        Text(items.count == 3 ? L("1 older message") : L("%@ older messages", "\(items.count - 2)"))
                            .font(.subheadline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.borderless)
                    line(items[items.count - 1])
                } else {
                    ForEach(items, id: \.reference) { line($0) }
                }
            }
        }
    }

    private func line(_ item: ThreadItemView) -> some View {
        Button { model.selected = item.reference } label: {
            HStack(alignment: .top, spacing: 8) {
                Circle()
                    .fill(item.seen ? Color.clear : Color.accentColor)
                    .frame(width: 8, height: 8)
                    .padding(.top, 6)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(item.from.first?.label ?? L("(no sender)"))
                            .font(.subheadline.weight(item.seen ? .regular : .semibold))
                            .lineLimit(1)
                        Spacer(minLength: 6)
                        if item.attachments { Image(systemName: "paperclip").font(.caption2).foregroundStyle(.secondary) }
                        if item.flagged { Image(systemName: "flag.fill").font(.caption2).foregroundStyle(.orange) }
                        Text(shortDate(item.date)).font(.caption).foregroundStyle(.secondary)
                    }
                    Text(item.preview).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

extension PersonView {
    var label: String { name.trimmingCharacters(in: .whitespaces).isEmpty ? address : name }
    var full: String { name.trimmingCharacters(in: .whitespaces).isEmpty ? address : "\(name) <\(address)>" }
}

/// The open mail as it came, as mail programs show it: the facts on top, then every header and part.
private struct OriginalSheet: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            Group {
                if let message = model.message, let original = message.original {
                    content(message, original)
                } else {
                    ProgressView()
                }
            }
            .navigationTitle(L("Original message"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Done")) { model.engine.closeOriginal() }
                }
                if let path = model.message?.original?.path {
                    ToolbarItemGroup(placement: .primaryAction) {
                        Button { UIPasteboard.general.string = (try? String(contentsOfFile: path, encoding: .utf8)) ?? "" } label: {
                            Image(systemName: "doc.on.doc")
                        }
                        .accessibilityLabel(L("Copy"))
                        ShareLink(item: URL(fileURLWithPath: path)) { Image(systemName: "square.and.arrow.up") }
                            .accessibilityLabel(L("Share"))
                    }
                }
            }
        }
    }

    private func content(_ message: MessageView, _ original: OriginalView) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
                fact(L("Message ID"), message.messageId ?? "—")
                fact(L("Created at"), Date(seconds: message.date).formatted(date: .abbreviated, time: .standard))
                fact(L("From"), message.from.map(\.full).joined(separator: ", "))
                fact(L("To"), message.to.map(\.full).joined(separator: ", "))
                fact(L("Subject"), message.subject)
                ForEach(original.checks, id: \.method) { check in
                    fact(check.method.uppercased(), check.domain.map { "\(check.result.uppercased()) · \($0)" } ?? check.result.uppercased())
                }
            }
            .font(.footnote)
            .padding()
            Divider()
            if original.loading {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let path = original.path {
                SourceText(path: path)
            } else {
                Text(original.error ?? L("This mail is larger than 10 MB, too large to show its original here."))
                    .foregroundStyle(.secondary)
                    .padding()
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
        }
    }

    private func fact(_ label: String, _ value: String) -> some View {
        GridRow {
            Text(label).foregroundStyle(.secondary)
            Text(value).textSelection(.enabled).lineLimit(3)
        }
    }
}

/// The source as selectable monospaced text; `UITextView` lays out megabytes only as they scroll by.
private struct SourceText: UIViewRepresentable {
    let path: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isEditable = false
        view.dataDetectorTypes = []
        view.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        view.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        guard context.coordinator.shown != path else { return }
        context.coordinator.shown = path
        view.text = (try? String(contentsOfFile: path, encoding: .utf8)) ?? ""
    }

    final class Coordinator {
        var shown: String?
    }
}

/// An invitation in the mail, answered right here.
private struct InvitationCard: View {
    @Environment(AppModel.self) private var model
    let invitation: InvitationView

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(invitation.summary, systemImage: invitation.cancelled ? "calendar.badge.minus" : "calendar")
                .font(.headline)
            if let start = invitation.start {
                Text(when(start, invitation.end)).font(.subheadline)
            }
            if !invitation.location.isEmpty {
                Label(invitation.location, systemImage: "mappin").font(.subheadline).foregroundStyle(.secondary)
            }
            if invitation.cancelled {
                Text(L("This event was cancelled.")).font(.subheadline).foregroundStyle(.red)
            } else if invitation.answerable {
                HStack {
                    answer(L("Accept"), "ACCEPTED")
                    answer(L("Maybe"), "TENTATIVE")
                    answer(L("Decline"), "DECLINED")
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.accentColor.opacity(0.08), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func answer(_ title: String, _ value: String) -> some View {
        let chosen = invitation.response == value
        return Button(title) { model.engine.respond(answer: value) }
            .buttonStyle(.bordered)
            .tint(chosen ? .accentColor : .secondary)
            .fontWeight(chosen ? .semibold : .regular)
    }

    private func when(_ start: Int64, _ end: Int64?) -> String {
        let from = Date(seconds: start)
        if invitation.allDay { return from.formatted(date: .complete, time: .omitted) }
        guard let end else { return from.formatted(date: .complete, time: .shortened) }
        return (from..<max(from, Date(seconds: end))).formatted(.interval.weekday().day().month().hour().minute())
    }
}
