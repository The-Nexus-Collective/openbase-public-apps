import SwiftUI
import WebKit

/// The open mail: who wrote it to whom, the text, an invitation to answer, the attachments,
/// and what can be done with it.
struct ReaderScreen: View {
    @Environment(AppModel.self) private var model
    @State private var height: CGFloat = 200
    @State private var details = false

    var body: some View {
        if let message = model.message {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    header(message)
                    if let invitation = message.invitation { InvitationCard(invitation: invitation) }
                    Divider()
                    if message.loading && message.text.isEmpty && message.html == nil {
                        ProgressView().frame(maxWidth: .infinity)
                    } else if let error = message.error {
                        Text(error).foregroundStyle(.secondary)
                    } else if let html = message.html {
                        MailBody(html: html, height: $height).frame(height: height)
                    } else {
                        Text(message.text).textSelection(.enabled)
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
                        }
                    }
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
            if !message.origin.isEmpty {
                Text(message.origin).font(.caption).foregroundStyle(.tertiary)
            }
        }
    }

    @ToolbarContentBuilder
    private func tools(_ message: MessageView) -> some ToolbarContent {
        ToolbarItemGroup(placement: .bottomBar) {
            Button { model.engine.setFlagged(references: [message.reference], flagged: !message.flagged) } label: {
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
                Button { model.engine.archive(references: [message.reference]) } label: { Image(systemName: "archivebox") }
                    .accessibilityLabel(L("Archive"))
            }
            Button(role: .destructive) { model.engine.trash(references: [message.reference]) } label: { Image(systemName: "trash") }
                .accessibilityLabel(L("Trash"))
            Spacer()
            Menu {
                Button { model.compose(.reply) } label: { Label(L("Reply"), systemImage: "arrowshape.turn.up.left") }
                Button { model.compose(.replyAll) } label: { Label(L("Reply all"), systemImage: "arrowshape.turn.up.left.2") }
                Button { model.compose(.forward) } label: { Label(L("Forward"), systemImage: "arrowshape.turn.up.right") }
                Divider()
                Button { model.engine.setSeen(references: [message.reference], seen: false) } label: {
                    Label(L("Mark as unread"), systemImage: "envelope.badge")
                }
                Button { model.engine.showOriginal() } label: {
                    Label(L("Show original"), systemImage: "chevron.left.forwardslash.chevron.right")
                }
            } label: {
                Image(systemName: "arrowshape.turn.up.left")
            } primaryAction: {
                model.compose(.reply)
            }
            .accessibilityLabel(L("Reply"))
        }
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

/// The mail's HTML without scripts and without loading anything from the network, sized to
/// its content.
private struct MailBody: UIViewRepresentable {
    let html: String
    @Binding var height: CGFloat

    func makeCoordinator() -> Coordinator { Coordinator(height: $height) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.dataDetectorTypes = [.link, .phoneNumber, .address, .calendarEvent]
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.scrollView.isScrollEnabled = false
        view.isOpaque = false
        view.backgroundColor = .clear
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard context.coordinator.shown != html else { return }
        context.coordinator.shown = html
        let page = """
        <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'">
        <style>:root{color-scheme:light dark}body{font:-apple-system-body;margin:0;word-wrap:break-word}img{max-width:100%;height:auto}</style>
        </head><body>\(html)</body></html>
        """
        view.loadHTMLString(page, baseURL: nil)
    }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var shown: String?
        let height: Binding<CGFloat>

        init(height: Binding<CGFloat>) { self.height = height }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            webView.evaluateJavaScript("document.documentElement.scrollHeight") { [height] value, _ in
                if let value = value as? CGFloat { height.wrappedValue = max(60, value) }
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            if action.navigationType == .linkActivated, let url = action.request.url {
                await UIApplication.shared.open(url)
                return .cancel
            }
            return .allow
        }
    }
}
