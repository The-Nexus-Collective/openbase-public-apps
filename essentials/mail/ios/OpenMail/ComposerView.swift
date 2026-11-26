import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A new mail, an answer or a forward. It goes out from one address of one workspace; an
/// answer starts from the address the mail was sent to.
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
    @State private var discarding = false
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
                    TextEditor(text: $text)
                        .focused($focus, equals: .body)
                        .frame(minHeight: 220)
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
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) {
                        if text.isEmpty && files.isEmpty { dismiss() } else { discarding = true }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Send")) { send() }
                        .disabled(sender == nil || recipients(to).isEmpty && recipients(cc).isEmpty && recipients(bcc).isEmpty)
                }
            }
            .confirmationDialog(L("Discard this mail?"), isPresented: $discarding, titleVisibility: .visible) {
                Button(L("Discard"), role: .destructive) { dismiss() }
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
            .onAppear(perform: start)
        }
        .interactiveDismissDisabled(!text.isEmpty || !files.isEmpty)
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
        sender = draft.sender ?? model.senders.first
        to = draft.to.joined(separator: ", ")
        cc = draft.cc.joined(separator: ", ")
        showCopies = !draft.cc.isEmpty
        subject = draft.subject
        focus = draft.to.isEmpty ? .to : .body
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
        guard let sender else { return }
        model.engine.sendMail(mail: OutgoingMail(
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
            forwardAttachments: draft.mode == .forward && draft.hasOriginalAttachments && forwardAttachments
        ))
        dismiss()
    }
}
