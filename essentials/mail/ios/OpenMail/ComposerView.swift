import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A new mail, an answer or a forward. It goes out from one address of one workspace; an
/// answer starts from the address the mail was sent to. What is written is saved as a draft
/// while writing, and once more when the composer closes.
struct ComposerView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let draft: ComposeDraft

    @State private var sender: SenderView?
    @State private var to = ""
    @State private var cc = ""
    @State private var bcc = ""
    @State private var subject = ""
    @State private var text = ""
    @State private var files: [NewFile] = []
    @State private var forwardAttachments = true
    @State private var showCopies = false
    @State private var importing = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var closing = false
    @State private var session = UUID().uuidString
    @State private var selection: TextSelection?
    /// What the composer started with; a change from it is worth a draft.
    @State private var initial: String?
    @State private var touched = false
    @State private var saving: Task<Void, Never>?
    @FocusState private var focus: Field?

    enum Field: Hashable { case to, cc, bcc, subject, body }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if model.senders.count > 1 {
                        Picker(L("From"), selection: $sender) {
                            ForEach(model.senders, id: \.self) { s in
                                Text(s.label).tag(Optional(s))
                            }
                        }
                    } else if let sender {
                        LabeledContent(L("From"), value: sender.address)
                    }
                    address(L("To"), $to, .to)
                    if showCopies || !cc.isEmpty || !bcc.isEmpty {
                        address(L("Cc"), $cc, .cc)
                        address(L("Bcc"), $bcc, .bcc)
                    } else {
                        Button(L("Cc, Bcc")) { showCopies = true; focus = .cc }
                            .foregroundStyle(.secondary)
                    }
                    TextField(L("Subject"), text: $subject).focused($focus, equals: .subject)
                }
                if let field = focus, [Field.to, .cc, .bcc].contains(field), !model.suggestions.isEmpty {
                    Section {
                        ForEach(model.suggestions, id: \.address) { s in
                            Button { pick(s, into: field) } label: {
                                VStack(alignment: .leading) {
                                    Text(s.name.isEmpty ? s.address : s.name)
                                    if !s.name.isEmpty { Text(s.address).font(.caption).foregroundStyle(.secondary) }
                                }
                            }
                        }
                    }
                }
                Section {
                    TextEditor(text: $text, selection: $selection)
                        .focused($focus, equals: .body)
                        .frame(minHeight: 220)
                }
                if let quoted {
                    Section {
                        // The server quotes the original below what is written; this shows what goes along.
                        DisclosureGroup {
                            Text(quoted.text)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .lineLimit(12)
                        } label: {
                            Text(quoted.header).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
                Section {
                    if draft.hasOriginalAttachments && draft.mode == .forward {
                        Toggle(L("Include the original attachments"), isOn: $forwardAttachments)
                    }
                    ForEach(files, id: \.path) { file in
                        Label(file.name, systemImage: "doc")
                    }
                    .onDelete { files.remove(atOffsets: $0) }
                    Button { importing = true } label: { Label(L("Attach file"), systemImage: "paperclip") }
                    PhotosPicker(selection: $photos, matching: .any(of: [.images, .videos])) {
                        Label(L("Attach photo"), systemImage: "photo")
                    }
                }
            }
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Button { importing = true } label: { Label(L("Attach file"), systemImage: "paperclip") }
                    PhotosPicker(selection: $photos, matching: .any(of: [.images, .videos])) {
                        Label(L("Attach photo"), systemImage: "photo")
                    }
                    Spacer()
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) {
                        if touched { closing = true } else { dismiss() }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Send")) { send() }
                        .disabled(sender == nil || recipients(to).isEmpty && recipients(cc).isEmpty && recipients(bcc).isEmpty)
                }
            }
            .confirmationDialog(L("Keep this mail as a draft?"), isPresented: $closing, titleVisibility: .visible) {
                Button(L("Save draft")) { close(keeping: true) }
                Button(L("Delete draft"), role: .destructive) { close(keeping: false) }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result {
                    files += urls.compactMap { Host.adopt($0, demo: model.demo) }
                }
            }
            .onChange(of: photos) { _, items in
                photos = []
                for item in items { adopt(item) }
            }
            .onChange(of: to) { _, value in suggest(value) }
            .onChange(of: cc) { _, value in suggest(value) }
            .onChange(of: bcc) { _, value in suggest(value) }
            .onChange(of: sender) { old, new in swapSignature(from: old, to: new) }
            .onChange(of: fingerprint) { _, now in
                guard let initial, now != initial else { return }
                touched = true
                saveSoon()
            }
            .onAppear(perform: start)
        }
        .interactiveDismissDisabled(touched)
    }

    /// The mail answered or forwarded, when it is the one open in the reader.
    private var quoted: (header: String, text: String)? {
        guard draft.mode != .new, let message = model.message, message.reference == draft.reply, !message.text.isEmpty else { return nil }
        let from = message.from.map(\.label).joined(separator: ", ")
        let when = Date(seconds: message.date).formatted(date: .abbreviated, time: .shortened)
        let header = draft.mode == .forward ? L("Forwarded message") : L("On %1$@, %2$@ wrote:", when, from)
        return (header, message.text.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    /// Everything a draft keeps, to tell whether it changed.
    private var fingerprint: String {
        [sender?.address ?? "", to, cc, bcc, subject, text, files.map(\.path).joined(separator: "|")].joined(separator: "\u{1}")
    }

    private var title: String {
        switch draft.mode {
        case .new: L("New mail")
        case .reply, .replyAll: L("Reply")
        case .forward: L("Forward")
        }
    }

    private func address(_ label: String, _ value: Binding<String>, _ field: Field) -> some View {
        LabeledContent(label) {
            TextField("", text: value)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($focus, equals: field)
        }
    }

    private func start() {
        guard initial == nil else { return }
        sender = draft.sender ?? model.senders.first
        to = draft.to.joined(separator: ", ")
        cc = draft.cc.joined(separator: ", ")
        bcc = draft.bcc.joined(separator: ", ")
        showCopies = !draft.cc.isEmpty || !draft.bcc.isEmpty
        subject = draft.subject
        text = draft.body
        files = draft.attachments
        forwardAttachments = draft.forwardAttachments
        selection = TextSelection(insertionPoint: text.startIndex)
        focus = draft.to.isEmpty ? .to : .body
        initial = fingerprint
        // A draft opened again or a mail taken back holds writing: closing asks what becomes of it.
        touched = !text.isEmpty && text != model.signatureBlock(sender?.workspace)
    }

    /// The signature follows the sender to another workspace, unless the person changed it.
    private func swapSignature(from old: SenderView?, to new: SenderView?) {
        guard let old, old.workspace != new?.workspace else { return }
        let before = model.signatureBlock(old.workspace)
        let after = model.signatureBlock(new?.workspace)
        if !before.isEmpty, text.hasSuffix(before) {
            text = String(text.dropLast(before.count)) + after
        } else if before.isEmpty, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            text = after
        }
    }

    private func saveSoon() {
        saving?.cancel()
        saving = Task { @MainActor in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled, let mail = outgoing() else { return }
            model.engine.saveDraft(session: session, mail: mail, closing: false)
        }
    }

    private func close(keeping: Bool) {
        saving?.cancel()
        if keeping, let mail = outgoing() {
            model.engine.saveDraft(session: session, mail: mail, closing: true)
        } else if !keeping {
            model.engine.discardDraft(session: session, draft: draft.draft)
        }
        dismiss()
    }

    private func recipients(_ value: String) -> [String] {
        value.split(whereSeparator: { $0 == "," || $0 == ";" }).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    private func suggest(_ value: String) {
        guard let sender else { return }
        let last = value.split(separator: ",", omittingEmptySubsequences: false).last.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
        if last.count >= 2 { model.engine.suggest(workspace: sender.workspace, query: last) }
    }

    private func pick(_ suggestion: SuggestionView, into field: Field) {
        func replaced(_ value: String) -> String {
            var parts = value.split(separator: ",", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
            if !parts.isEmpty { parts.removeLast() }
            parts.append(suggestion.address)
            return parts.filter { !$0.isEmpty }.joined(separator: ", ") + ", "
        }
        switch field {
        case .to: to = replaced(to)
        case .cc: cc = replaced(cc)
        case .bcc: bcc = replaced(bcc)
        default: break
        }
    }

    private func adopt(_ item: PhotosPickerItem) {
        Task { @MainActor in
            guard let data = try? await item.loadTransferable(type: Data.self) else { return }
            let type = item.supportedContentTypes.first
            let name = "\(L("Photo"))-\(files.count + 1).\(type?.preferredFilenameExtension ?? "jpg")"
            if let file = Host.adopt(data: data, name: name, demo: model.demo) { files.append(file) }
        }
    }

    private func send() {
        saving?.cancel()
        guard let mail = outgoing() else { return }
        model.send(session: session, mail: mail)
        dismiss()
    }

    private func outgoing() -> OutgoingMail? {
        guard let sender else { return nil }
        return OutgoingMail(
            workspace: sender.workspace,
            account: sender.account,
            from: sender.address,
            to: recipients(to),
            cc: recipients(cc),
            bcc: recipients(bcc),
            subject: subject,
            body: text,
            mode: draft.mode,
            reply: draft.reply,
            attachments: files,
            forwardAttachments: draft.mode == .forward && draft.hasOriginalAttachments && forwardAttachments,
            draft: draft.draft
        )
    }
}
