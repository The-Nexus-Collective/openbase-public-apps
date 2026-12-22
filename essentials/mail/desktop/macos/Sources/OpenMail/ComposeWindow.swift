import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A mail written in a window of its own, as in Mail: the addresses and the subject as lines
/// above the text, Send and the attachments in the toolbar. Files dropped on it are attached.
/// Closing the window keeps what was written as a draft; what it holds and does is `ComposerState`.
struct ComposeWindow: View {
    @Environment(Desk.self) private var desk
    @Environment(\.dismiss) private var dismiss
    let key: String?

    var body: some View {
        if let key, let state = desk.composers[key] {
            ComposeForm(state: state)
                .onDisappear {
                    // Closed with the button or ⌘W: what was written stays as a draft.
                    if state.touched { state.close(keeping: true) }
                    desk.composers[key] = nil
                }
        } else {
            // A window macOS brings back after a restart has no composer left.
            Color.clear.onAppear { dismiss() }
        }
    }
}

private struct ComposeForm: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Bindable var state: ComposerState
    @State private var importing = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var discarding = false
    @FocusState private var focus: Field?

    enum Field: Hashable { case to, cc, bcc, subject, body }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                address(L("To"), $state.to, .to)
                if state.showCopies || !state.bcc.isEmpty {
                    address(L("Cc"), $state.cc, .cc)
                    address(L("Bcc"), $state.bcc, .bcc)
                } else {
                    line(L("Cc")) {
                        TextField(L("Cc"), text: $state.cc)
                            .textFieldStyle(.plain)
                            .labelsHidden()
                            .addressField()
                            .focused($focus, equals: .cc)
                        Button(L("Bcc")) {
                            state.showCopies = true
                            focus = .bcc
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                    }
                }
                line(L("Subject")) {
                    TextField(L("Subject"), text: $state.subject)
                        .textFieldStyle(.plain)
                        .labelsHidden()
                        .focused($focus, equals: .subject)
                }
                if model.senders.count > 1 {
                    line(L("From")) {
                        Picker(L("From"), selection: $state.sender) {
                            ForEach(model.senders, id: \.self) { s in
                                Text(s.label).tag(Optional(s))
                            }
                        }
                        .labelsHidden()
                        .fixedSize()
                        Spacer()
                    }
                } else if let sender = state.sender {
                    line(L("From")) {
                        Text(sender.address).foregroundStyle(.secondary)
                        Spacer()
                    }
                }
                // Below the lines, whose height the suggestions count on.
                if let invalid = invalid(except: focus) {
                    Text(L("Check the email address %@", invalid))
                        .font(.caption)
                        .foregroundStyle(.red)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.leading, 72)
                        .padding(.top, 6)
                }
            }
            .padding(.horizontal, 20)
            .overlay(alignment: .topLeading) { suggestions }
            .zIndex(1)
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    TextEditor(text: $state.text)
                        .font(.system(size: 14))
                        .scrollContentBackground(.hidden)
                        .scrollDisabled(true)
                        .focused($focus, equals: .body)
                        .frame(minHeight: 240)
                        .accessibilityLabel(L("Text"))
                    if !state.files.isEmpty || state.draft.hasOriginalAttachments && state.draft.mode == .forward {
                        files
                    }
                    if let quoted = state.quoted {
                        // The server quotes the original below what is written; this shows what goes along.
                        DisclosureGroup {
                            Text(quoted.text)
                                .font(.callout)
                                .foregroundStyle(.secondary)
                                .lineLimit(12)
                                .textSelection(.enabled)
                        } label: {
                            Text(quoted.header).font(.callout).foregroundStyle(.secondary)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
        }
        .background(Platform.canvas)
        .navigationTitle(state.subject.isEmpty ? state.title : state.subject)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button { discarding = true } label: { Label(L("Delete draft"), systemImage: "trash") }
                    .help(L("Delete draft"))
                Button { importing = true } label: { Label(L("Attach file"), systemImage: "paperclip") }
                    .help(L("Attach file"))
                PhotosPicker(selection: $photos, matching: .any(of: [.images, .videos])) {
                    Label(L("Attach photo"), systemImage: "photo")
                }
                .help(L("Attach photo"))
            }
            ToolbarSpacing()
            ToolbarItem(placement: .primaryAction) {
                Button {
                    state.send()
                    dismiss()
                } label: {
                    Label(L("Send"), systemImage: "paperplane.fill")
                }
                .buttonStyle(.borderedProminent)
                .help(invalid(except: nil).map { L("Check the email address %@", $0) } ?? L("Send"))
                .keyboardShortcut(.return, modifiers: [.command, .shift])
                .disabled(!state.canSend)
            }
        }
        .confirmationDialog(L("Delete draft"), isPresented: $discarding) {
            Button(L("Delete draft"), role: .destructive) {
                state.close(keeping: false)
                dismiss()
            }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { state.attach(urls) }
        }
        .dropDestination(for: URL.self) { urls, _ in
            let local = urls.filter(\.isFileURL)
            state.attach(local)
            return !local.isEmpty
        }
        .onChange(of: photos) { _, items in
            photos = []
            for item in items {
                Task { @MainActor in
                    guard let data = try? await item.loadTransferable(type: Data.self) else { return }
                    state.attach(data: data, type: item.supportedContentTypes.first?.preferredFilenameExtension)
                }
            }
        }
        .onChange(of: state.to) { _, value in state.suggest(value) }
        .onChange(of: state.cc) { _, value in state.suggest(value) }
        .onChange(of: state.bcc) { _, value in state.suggest(value) }
        .onChange(of: state.fingerprint) { state.changed() }
        .onAppear { focus = state.draft.to.isEmpty ? .to : .body }
        .frame(minWidth: 520, minHeight: 420)
    }

    /// The first address that cannot be right, leaving out the field still being written.
    private func invalid(except writing: Field?) -> String? {
        [(Field.to, state.to), (.cc, state.cc), (.bcc, state.bcc)].lazy.filter { $0.0 != writing }.compactMap { state.invalid($0.1) }.first
    }

    private func line<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .foregroundStyle(.secondary)
                .frame(width: 64, alignment: .trailing)
            content()
        }
        .frame(minHeight: 34)
        .overlay(alignment: .bottom) { Divider() }
    }

    private func address(_ label: String, _ value: Binding<String>, _ field: Field) -> some View {
        line(label) {
            TextField(label, text: value)
                .textFieldStyle(.plain)
                .labelsHidden()
                .addressField()
                .focused($focus, equals: field)
        }
    }

    /// Addresses that start like the last one typed, under the field being written.
    @ViewBuilder
    private var suggestions: some View {
        if let field = focus, [Field.to, .cc, .bcc].contains(field), !model.suggestions.isEmpty {
            let rows = field == .to ? 1 : field == .cc ? 2 : 3
            VStack(alignment: .leading, spacing: 0) {
                ForEach(model.suggestions.prefix(6), id: \.address) { s in
                    Button { pick(s, into: field) } label: {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(s.name.isEmpty ? s.address : s.name).fontWeight(.medium)
                            if !s.name.isEmpty { Text(s.address).font(.caption).foregroundStyle(.secondary) }
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 5)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(5)
            .frame(width: 300)
            .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .shadow(color: .black.opacity(0.18), radius: 14, y: 6)
            .offset(x: 92, y: CGFloat(rows) * 34 + 2)
        }
    }

    private var files: some View {
        VStack(alignment: .leading, spacing: 8) {
            if state.draft.hasOriginalAttachments && state.draft.mode == .forward {
                Toggle(L("Include the original attachments"), isOn: $state.forwardAttachments)
            }
            FlowRow(files: state.files) { file in
                state.files.removeAll { $0.path == file.path }
            }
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
}

/// The attached files as chips, each with a button that takes it off again.
private struct FlowRow: View {
    let files: [NewFile]
    let remove: (NewFile) -> Void

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 180), alignment: .leading)], alignment: .leading, spacing: 8) {
            ForEach(files, id: \.path) { file in
                HStack(spacing: 8) {
                    Image(systemName: "doc.fill").foregroundStyle(Platform.brand)
                    Text(file.name).lineLimit(1)
                    Spacer(minLength: 0)
                    Button { remove(file) } label: { Image(systemName: "xmark") }
                        .buttonStyle(.plain)
                        .foregroundStyle(.secondary)
                        .accessibilityLabel(L("Remove %@", file.name))
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(Platform.card, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            }
        }
    }
}
