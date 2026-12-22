import SwiftUI

/// The open mail on white paper: who wrote it to whom, the subject, the rest of its conversation,
/// an invitation to answer, the bookings it confirms, the text and the attachments. Its toolbar
/// answers, files away and marks it, as Mail's does.
struct Reader: View {
    @Environment(AppModel.self) private var model
    @Environment(Desk.self) private var desk

    var body: some View {
        Group {
            if desk.picked.count > 1 {
                ContentUnavailableView {
                    Label(L("%@ selected", desk.picked.count.formatted()), systemImage: "tray.full")
                } description: {
                    Text(L("%@ messages", desk.targets(model).count.formatted()))
                    if desk.folders(model).isEmpty {
                        Text(L("To move mail, select messages in one account."))
                    }
                }
            } else if let message = model.message, message.reference == model.selected {
                page(message)
            } else if model.selected != nil {
                ProgressView()
            } else {
                ContentUnavailableView(L("No mail selected"), systemImage: "envelope")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Platform.canvas)
        .toolbar { tools }
        .sheet(isPresented: Binding(get: { model.message?.original != nil }, set: { if !$0 { model.engine.closeOriginal() } })) {
            OriginalSheet().environment(model)
        }
    }

    private func page(_ message: MessageView) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                ReaderHeader(message: message)
                Text(message.subject.isEmpty ? L("(no subject)") : message.subject)
                    .font(.system(size: 22, weight: .bold))
                    .textSelection(.enabled)
                ThreadItems(items: Array(message.thread.prefix { !$0.current }), folds: true)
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
                    Attachments(attachments: message.attachments)
                }
                ThreadItems(items: later(message), folds: false)
            }
            .padding(.horizontal, 32)
            .padding(.vertical, 18)
            .frame(maxWidth: 820, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func later(_ message: MessageView) -> [ThreadItemView] {
        guard let i = message.thread.firstIndex(where: \.current) else { return [] }
        return Array(message.thread.suffix(from: i + 1))
    }

    @ToolbarContentBuilder
    private var tools: some ToolbarContent {
        let open = model.message?.loading == false && model.selected == model.message?.reference && desk.picked.count <= 1
        let targets = desk.targets(model)
        let some = !targets.isEmpty
        let trash = desk.trashTitle(model, targets)
        let role = desk.role(model)
        let canFile = desk.canFile(model)
        let folders = desk.folders(model)
        ToolbarItemGroup(placement: .primaryAction) {
            Button { model.act(.reply) } label: { Label(L("Reply"), systemImage: "arrowshape.turn.up.left") }
                .help(L("Reply")).disabled(!open)
            Button { model.act(.replyAll) } label: { Label(L("Reply all"), systemImage: "arrowshape.turn.up.left.2") }
                .help(L("Reply all")).disabled(!open)
            Button { model.act(.forward) } label: { Label(L("Forward"), systemImage: "arrowshape.turn.up.right") }
                .help(L("Forward")).disabled(!open)
        }
        ToolbarSpacing()
        ToolbarItemGroup(placement: .primaryAction) {
            if role != .archive {
                Button { desk.act(.archive, model) } label: { Label(L("Archive"), systemImage: "archivebox") }
                    .help(L("Archive")).disabled(!canFile)
            }
            Button { desk.act(.trash, model) } label: { Label(trash, systemImage: "trash") }
                .help(trash).disabled(!some)
            Button { desk.act(.spam, model) } label: {
                Label(role == .junk ? L("Not spam") : L("Report spam"), systemImage: role == .junk ? "tray.and.arrow.down" : "xmark.bin")
            }
            .help(role == .junk ? L("Not spam") : L("Report spam")).disabled(!canFile)
        }
        ToolbarSpacing()
        ToolbarItemGroup(placement: .primaryAction) {
            Button { desk.act(.flag, model) } label: {
                Label(desk.flagged(model) ? L("Remove star") : L("Star"), systemImage: desk.flagged(model) ? "star.fill" : "star")
            }
            .help(desk.flagged(model) ? L("Remove star") : L("Star")).disabled(!some)
            Menu {
                ForEach(folders, id: \.id) { folder in
                    Button { desk.move(targets, to: folder, model) } label: {
                        Label(folder.name, systemImage: folder.role.symbol)
                    }
                }
            } label: {
                Label(L("Move"), systemImage: "folder")
            }
            .help(L("Move"))
            .disabled(folders.isEmpty)
            MoreMenu().disabled(!open)
        }
    }
}

/// The sender's picture, name and address, when it came, to whom, and which account it lies in.
private struct ReaderHeader: View {
    @Environment(AppModel.self) private var model
    let message: MessageView
    @State private var details = false

    var body: some View {
        let sender = message.from.first
        HStack(alignment: .top, spacing: 12) {
            Circle()
                .fill(AccountButton.color(of: sender?.address ?? "").gradient)
                .frame(width: 40, height: 40)
                .overlay(Text(AccountButton.initials(of: sender?.label ?? "")).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(message.from.map(\.label).joined(separator: ", "))
                        .font(.system(size: 14, weight: .semibold))
                        .textSelection(.enabled)
                        .help(message.from.map(\.address).joined(separator: ", "))
                    Spacer(minLength: 8)
                    Text(Date(seconds: message.date).formatted(date: .abbreviated, time: .shortened))
                        .font(.callout).foregroundStyle(.secondary)
                }
                Button { details.toggle() } label: {
                    Text(L("To: %@", message.to.map(\.label).joined(separator: ", ")))
                        .lineLimit(details ? nil : 1)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                if details {
                    Group {
                        Text(message.from.map(\.address).joined(separator: ", "))
                        Text(L("To: %@", message.to.map(\.address).joined(separator: ", ")))
                        if !message.cc.isEmpty { Text(L("Cc: %@", message.cc.map(\.address).joined(separator: ", "))) }
                    }
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                }
                if let origin = model.origin(of: message.reference, text: message.origin) {
                    HStack {
                        OriginLine(origin: origin)
                        if let folder = model.folder(of: message.reference) {
                            Label(folder.name, systemImage: folder.role.symbol).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }
}

/// The attachments as tiles that open in Quick Look; a right click saves one to Drive.
private struct Attachments: View {
    @Environment(AppModel.self) private var model
    let attachments: [AttachmentView]

    private func save(_ attachment: AttachmentView) {
        model.engine.exportAttachment(index: attachment.index, recipient: AttachmentExport())
    }

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 200), alignment: .leading)], alignment: .leading, spacing: 8) {
            ForEach(attachments, id: \.index) { attachment in
                Button { model.engine.openAttachment(index: attachment.index) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "doc.fill").font(.title2).foregroundStyle(Platform.brand)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(attachment.name).lineLimit(1)
                            Text(ByteCountFormatter.string(fromByteCount: Int64(attachment.size), countStyle: .file))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.trailing, 28)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
                    .background(Platform.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help(attachment.name)
                .overlay(alignment: .trailing) {
                    Button { save(attachment) } label: { Label(L("Save As…"), systemImage: "arrow.down.circle") }
                        .buttonStyle(.plain).labelStyle(.iconOnly).help(L("Save As…")).padding(.trailing, 10)
                }
                .contextMenu {
                    Button { save(attachment) } label: { Label(L("Save As…"), systemImage: "arrow.down.circle") }
                    Button { model.saveToDrive(.attachment(index: attachment.index)) } label: {
                        Label(L("Save to Drive"), systemImage: "externaldrive")
                    }
                }
            }
        }
    }
}

/// Sharing, copying, Drive, the original and reading it as unread: what the reader keeps behind one button.
private struct MoreMenu: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Menu {
            if let message = model.message {
                Button { model.act(.unread) } label: { Label(L("Mark as unread"), systemImage: "envelope.badge") }
                if let link = message.link.flatMap(URL.init(string:)) {
                    ShareLink(item: link) { Label(L("Share link to mail"), systemImage: "link") }
                }
                if let sender = message.from.first {
                    Button {
                        Platform.copy(sender.address)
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
                Button { printMail(message) } label: { Label(L("Print…"), systemImage: "printer") }
                Button { model.engine.showOriginal() } label: {
                    Label(L("Show original"), systemImage: "chevron.left.forwardslash.chevron.right")
                }
            }
        } label: {
            Label(L("More"), systemImage: "ellipsis")
        }
        .help(L("More"))
    }
}
