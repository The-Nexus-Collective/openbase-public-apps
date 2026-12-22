import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A mail written in a window of its own, as in Mail: the addresses and the subject as lines
/// above the text, Send and the attachments in the toolbar. Files dropped on it are attached.
/// Closing the window keeps what was written as a draft; without a sender there is no mailbox to
/// keep it in, so the window stays until one is chosen or the mail is thrown away. What it holds
/// and does is `ComposerState`.
struct ComposeWindow: View {
    @Environment(Desk.self) private var desk
    @Environment(\.openWindow) private var openWindow
    let key: String?

    var body: some View {
        if let key, let state = desk.composers[key], !state.finished {
            ComposeForm(state: state)
                .modifier(AskBeforeLosing(state: state))
                .onDisappear {
                    // Before macOS 15 a window cannot ask before it closes: it comes back instead.
                    if state.unsaveable {
                        openWindow(value: key)
                        return
                    }
                    // Closed with the button or ⌘W: what was written stays as a draft.
                    if state.touched { state.close(keeping: true) }
                    desk.composers[key] = nil
                }
        } else {
            // Sent or thrown away, or a window macOS brings back after a restart: no composer is left.
            ClosingView()
        }
    }
}

/// Closes the window it is put in. SwiftUI's `dismiss` does nothing while a question asked in the
/// window (Delete draft) is still sliding away.
private struct ClosingView: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { Closing() }
    func updateNSView(_ view: NSView, context: Context) {}

    private final class Closing: NSView {
        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            guard let window else { return }
            DispatchQueue.main.async { window.close() }
        }
    }
}

/// Asks before a window closes on a mail that cannot be kept as a draft.
private struct AskBeforeLosing: ViewModifier {
    let state: ComposerState

    func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content.dismissalConfirmationDialog(L("Keep this mail as a draft?"), shouldPresent: state.unsaveable) {
                Button(L("Delete draft"), role: .destructive) { state.close(keeping: false) }
                Button(L("Cancel"), role: .cancel) {}
            } message: {
                Text(L("To save the draft, choose a sender first."))
            }
        } else {
            content
        }
    }
}

private struct ComposeForm: View {
    @Environment(AppModel.self) private var model
    @Bindable var state: ComposerState
    @State private var importing = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var discarding = false
    @State private var previewing = false
    @State private var highlighted = 0
    @State private var dismissedQuery = false
    @Environment(\.controlActiveState) private var windowState
    @FocusState private var focus: Field?

    enum Field: Hashable { case to, cc, bcc, subject, body }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                if let error = state.sendError {
                    Text(error).foregroundStyle(.red).textSelection(.enabled).padding(.vertical, 6)
                }
                address(L("To"), $state.to, .to)
                address(L("Cc"), $state.cc, .cc)
                if state.showCopies || !state.bcc.isEmpty {
                    address(L("Bcc"), $state.bcc, .bcc)
                }
                line(L("Subject")) {
                    TextField(L("Subject"), text: $state.subject)
                        .textFieldStyle(.plain)
                        .labelsHidden()
                        .focused($focus, equals: .subject)
                }
                if model.senders.count > 1 || state.sender == nil {
                    line(L("From")) {
                        Picker(L("From"), selection: $state.sender) {
                            if state.sender == nil { Text(L("Choose sender")).tag(nil as SenderView?) }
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
            }
            .padding(.horizontal, 20)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if previewing {
                        MarkdownPreview(text: state.text)
                    } else {
                        TextEditor(text: $state.text)
                            .font(.system(size: 14))
                            .scrollContentBackground(.hidden)
                            .scrollDisabled(true)
                            .focused($focus, equals: .body)
                            .frame(minHeight: 240)
                            .accessibilityLabel(L("Text"))
                    }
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
                Menu {
                    Button(L("Bold")) { format("**") }.keyboardShortcut("b")
                    Button(L("Italic")) { format("*") }.keyboardShortcut("i")
                    Button(L("Strikethrough")) { format("~~") }
                    Button(L("Code")) { format("`") }
                } label: { Label(L("Format"), systemImage: "textformat") }
                .help(L("Format")).disabled(previewing || focus != .body)
                Button { previewing.toggle() } label: {
                    Label(previewing ? L("Edit") : L("Preview"), systemImage: previewing ? "pencil" : "eye")
                }
                .help(previewing ? L("Edit") : L("Preview"))
                Button { discarding = true } label: { Label(L("Delete draft"), systemImage: "trash") }
                    .help(L("Delete draft"))
                Button { importing = true } label: { Label(L("Attach file"), systemImage: "paperclip") }
                    .help(L("Attach file")).disabled(state.sender == nil)
                PhotosPicker(selection: $photos, matching: .any(of: [.images, .videos])) {
                    Label(L("Attach photo"), systemImage: "photo")
                }
                .help(L("Attach photo")).disabled(state.sender == nil)
            }
            ToolbarSpacing()
            ToolbarItem(placement: .primaryAction) {
                Button { state.send() } label: {
                    Label(L("Send"), systemImage: "paperplane.fill")
                }
                .buttonStyle(.borderedProminent)
                .help(invalidAddress.map { L("Check the email address %@", $0) } ?? L("Send"))
                .keyboardShortcut(.return, modifiers: [.command, .shift])
                .disabled(!state.canSend)
            }
        }
        .confirmationDialog(L("Delete draft"), isPresented: $discarding) {
            Button(L("Delete draft"), role: .destructive) { state.close(keeping: false) }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { state.attach(urls) }
        }
        .dropDestination(for: URL.self) { urls, _ in
            guard state.sender != nil else { return false }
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
        .onChange(of: lookup) { _, value in
            highlighted = 0
            dismissedQuery = false
            if let value { state.suggest(value.text) }
        }
        .onChange(of: state.fingerprint) { state.changed() }
        .onAppear { focus = state.draft.to.isEmpty ? .to : .body }
        .onChange(of: previewing) { _, preview in if !preview { focus = .body } }
        .frame(minWidth: 520, minHeight: 420)
    }

    private var invalidAddress: String? {
        state.invalid(state.to) ?? state.invalid(state.cc) ?? state.invalid(state.bcc)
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

    private struct Lookup: Equatable {
        let field: Field
        let text: String
        let workspace: String
    }

    private var lookup: Lookup? {
        guard windowState == .key, let workspace = state.sender?.workspace, let field = focus else { return nil }
        switch field {
        case .to: return Lookup(field: field, text: state.to, workspace: workspace)
        case .cc: return Lookup(field: field, text: state.cc, workspace: workspace)
        case .bcc: return Lookup(field: field, text: state.bcc, workspace: workspace)
        default: return nil
        }
    }

    private var matches: [SuggestionView] {
        guard !dismissedQuery, let lookup, !model.suggestions.isEmpty else { return [] }
        let query = RecipientList(lookup.text).query
        guard query.count >= 2 else { return [] }
        return Array(model.engine.suggestionsFor(workspace: lookup.workspace, query: query).prefix(6))
    }

    private func address(_ label: String, _ value: Binding<String>, _ field: Field) -> some View {
        let addresses = state.recipients(value.wrappedValue)
        let chips = focus != field && !addresses.isEmpty && state.invalid(value.wrappedValue) == nil
        let options = focus == field ? matches : []
        return VStack(alignment: .leading, spacing: 0) {
            line(label) {
                TextField(label, text: value)
                    .textFieldStyle(.plain)
                    .labelsHidden()
                    .addressField()
                    .focused($focus, equals: field)
                    .opacity(chips ? 0 : 1)
                    .overlay {
                        if chips {
                            ScrollView(.horizontal) {
                                HStack(spacing: 4) {
                                    ForEach(addresses.indices, id: \.self) { i in
                                        HStack(spacing: 4) {
                                            Text(addresses[i]).lineLimit(1).onTapGesture { focus = field }
                                            Button {
                                                var remaining = addresses
                                                remaining.remove(at: i)
                                                value.wrappedValue = remaining.joined(separator: ", ")
                                            } label: { Image(systemName: "xmark.circle.fill") }
                                            .buttonStyle(.plain).accessibilityLabel(L("Remove %@", addresses[i]))
                                        }
                                        .padding(.horizontal, 7).padding(.vertical, 3)
                                        .background(Color.accentColor.opacity(0.15), in: Capsule())
                                    }
                                }
                            }
                            .scrollIndicators(.hidden)
                            .frame(height: 24)
                        }
                    }
                    .onKeyPress(keys: [.upArrow, .downArrow, .return, .escape]) { key in
                        guard !options.isEmpty, key.modifiers.intersection([.command, .control, .option]).isEmpty else { return .ignored }
                        switch key.key {
                        case .upArrow: highlighted = max(0, highlighted - 1)
                        case .downArrow: highlighted = min(options.count - 1, highlighted + 1)
                        case .return: pick(options[min(highlighted, options.count - 1)], into: field)
                        default: dismissedQuery = true
                        }
                        return .handled
                    }
                if field == .cc && !state.showCopies && state.bcc.isEmpty {
                    Button(L("Bcc")) {
                        state.showCopies = true
                        focus = .bcc
                    }
                    .buttonStyle(.plain).foregroundStyle(.secondary)
                }
            }
            if !options.isEmpty {
                ForEach(options.indices, id: \.self) { i in
                    let person = options[i]
                    Button { pick(person, into: field) } label: {
                        HStack {
                            Text(person.name).fontWeight(.medium)
                            Text(person.address).foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(6)
                        .background(highlighted == i ? Color.accentColor.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 5))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).padding(.leading, 72)
                }
            } else if let invalid = state.invalid(value.wrappedValue) {
                Text(L("Check the email address %@", invalid))
                    .font(.caption).foregroundStyle(.red).lineLimit(2).padding(.leading, 72)
            }
        }
    }

    private func format(_ marker: String) {
        guard let editor = NSApp.keyWindow?.firstResponder as? NSTextView, !editor.isFieldEditor else { return }
        let range = editor.selectedRange()
        let selection = (editor.string as NSString).substring(with: range)
        editor.insertText(marker + selection + marker, replacementRange: range)
        editor.setSelectedRange(NSRange(location: range.location + marker.utf16.count, length: range.length))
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
        dismissedQuery = true
        focus = field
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
