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
                    if message.askAiBookings { AskAiBookings(workspace: message.reference.workspace) }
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
                Image(systemName: message.flagged ? "star.fill" : "star")
            }
            .accessibilityLabel(message.flagged ? L("Remove star") : L("Star"))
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
                .accessibilityLabel(trashLabel(message.role))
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
