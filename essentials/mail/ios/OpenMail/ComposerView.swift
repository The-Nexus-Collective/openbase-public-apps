import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The composer as a sheet over the app; what it holds and does is `ComposerState`.
struct ComposerView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var state: ComposerState
    @State private var importing = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var closing = false
    @State private var selection: TextSelection?
    @FocusState private var focus: Field?

    enum Field: Hashable { case to, cc, bcc, subject, body }

    init(draft: ComposeDraft, model: AppModel) {
        _state = State(initialValue: ComposerState(draft: draft, model: model))
    }

    var body: some View {
        @Bindable var state = state
        NavigationStack {
            Form {
                Section {
                    if model.senders.count > 1 || state.sender == nil {
                        Picker(L("From"), selection: $state.sender) {
                            if state.sender == nil { Text(L("Choose sender")).tag(nil as SenderView?) }
                            ForEach(model.senders, id: \.self) { s in
                                Text(s.label).tag(Optional(s))
                            }
                        }
                    } else if let sender = state.sender {
                        LabeledContent(L("From"), value: sender.address)
                    }
                }
                fields
            }
            .safeAreaInset(edge: .top) {
                if let error = state.sendError {
                    Text(error).font(.callout).foregroundStyle(.red)
                        .padding().frame(maxWidth: .infinity).background(.bar)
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
            .navigationTitle(state.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) {
                        if state.touched { closing = true } else { dismiss() }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Send")) {
                        state.send()
                        dismiss()
                    }
                    .disabled(!state.canSend)
                }
            }
            .confirmationDialog(L("Keep this mail as a draft?"), isPresented: $closing, titleVisibility: .visible) {
                // A draft lies in its sender's mailbox: without one there is nowhere to save it.
                if state.sender != nil { Button(L("Save draft")) { close(keeping: true) } }
                Button(L("Delete draft"), role: .destructive) { close(keeping: false) }
            } message: {
                if state.sender == nil { Text(L("To save the draft, choose a sender first.")) }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result { state.attach(urls) }
            }
            .onChange(of: photos) { _, items in
                photos = []
                for item in items { adopt(item) }
            }
            .onChange(of: focus, initial: true) { _, _ in state.suggest("") }
            .onChange(of: state.sender) { _, _ in state.suggest("") }
            .onChange(of: state.to) { _, value in state.suggest(value) }
            .onChange(of: state.cc) { _, value in state.suggest(value) }
            .onChange(of: state.bcc) { _, value in state.suggest(value) }
            .onChange(of: state.fingerprint) { state.changed() }
            .onAppear {
                guard selection == nil else { return }
                selection = TextSelection(insertionPoint: state.text.startIndex)
                focus = state.draft.to.isEmpty ? .to : .body
            }
        }
        .interactiveDismissDisabled(state.touched)
    }

    @ViewBuilder private var fields: some View {
        @Bindable var state = state
        Section {
            address(L("To"), $state.to, .to)
            if state.showCopies || !state.cc.isEmpty || !state.bcc.isEmpty {
                address(L("Cc"), $state.cc, .cc)
                address(L("Bcc"), $state.bcc, .bcc)
            } else {
                Button(L("Cc, Bcc")) { state.showCopies = true; focus = .cc }
                    .foregroundStyle(.secondary)
            }
            TextField(L("Subject"), text: $state.subject).focused($focus, equals: .subject)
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
            TextEditor(text: $state.text, selection: $selection)
                .focused($focus, equals: .body)
                .frame(minHeight: 220)
        }
        if let quoted = state.quoted {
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
            if state.draft.hasOriginalAttachments && state.draft.mode == .forward {
                Toggle(L("Include the original attachments"), isOn: $state.forwardAttachments)
            }
            ForEach(state.files, id: \.path) { file in
                Label(file.name, systemImage: "doc")
            }
            .onDelete { state.files.remove(atOffsets: $0) }
            Button { importing = true } label: { Label(L("Attach file"), systemImage: "paperclip") }
            PhotosPicker(selection: $photos, matching: .any(of: [.images, .videos])) {
                Label(L("Attach photo"), systemImage: "photo")
            }
        }
    }

    @ViewBuilder private func address(_ label: String, _ value: Binding<String>, _ field: Field) -> some View {
        LabeledContent(label) {
            TextField("", text: value)
                .addressField()
                .focused($focus, equals: field)
        }
        if let invalid = state.invalid(value.wrappedValue) {
            Text(L("Check the email address %@", invalid)).foregroundStyle(.red).font(.caption)
        }
    }

    private func pick(_ suggestion: SuggestionView, into field: Field) {
        switch field {
        case .to: state.to = state.picking(suggestion, in: state.to)
        case .cc: state.cc = state.picking(suggestion, in: state.cc)
        case .bcc: state.bcc = state.picking(suggestion, in: state.bcc)
        default: break
        }
    }

    private func close(keeping: Bool) {
        state.close(keeping: keeping)
        dismiss()
    }

    private func adopt(_ item: PhotosPickerItem) {
        Task { @MainActor in
            guard let data = try? await item.loadTransferable(type: Data.self) else { return }
            state.attach(data: data, type: item.supportedContentTypes.first?.preferredFilenameExtension)
        }
    }
}
