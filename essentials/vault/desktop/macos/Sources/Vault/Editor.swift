import AppKit
import SwiftUI

struct ItemEditor: View {
    @Environment(AppModel.self) private var model
    let editor: EditorView
    @State private var draft: Draft
    @State private var tags: String
    @State private var deleting = false
    @State private var scanning = false
    @State private var scanProblem: String?
    @State private var scanDenied = false
    @State private var passwordShown = false
    @State private var generating = false

    init(editor: EditorView) {
        self.editor = editor
        _draft = State(initialValue: editor.draft)
        _tags = State(initialValue: editor.draft.tags.joined(separator: ", "))
    }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section {
                    TextField("Title", text: $draft.title)
                    Picker("Type", selection: $draft.kind) {
                        Text("Login").tag(ItemKind.login)
                        Text("Secure note").tag(ItemKind.note)
                    }
                } header: {
                    Text(editor.item == nil ? "New item" : "Edit item").font(.title2.weight(.semibold)).textCase(nil)
                }
                if draft.kind == .login {
                    Section("Credentials") {
                        TextField("Username", text: $draft.username)
                        LabeledContent("Password") {
                            HStack(spacing: 6) {
                                Group {
                                    if passwordShown {
                                        TextField("Password", text: $draft.password).font(.body.monospaced())
                                    } else {
                                        SecureField("Password", text: $draft.password)
                                    }
                                }
                                .labelsHidden()
                                IconButton(symbol: passwordShown ? "eye.slash" : "eye", label: passwordShown ? "Hide password" : "Show password") {
                                    passwordShown.toggle()
                                }
                            }
                        }
                        HStack {
                            Button("Copy password") { model.copied(draft.password) }
                                .disabled(draft.password.isEmpty)
                            Button("Generate Password…") { generating = true }
                                .popover(isPresented: $generating, arrowEdge: .bottom) {
                                    GeneratorPopover { password in
                                        draft.password = password
                                        generating = false
                                    }
                                }
                        }
                        TextField("Website", text: $draft.url)
                    }
                }
                if !draft.urls.isEmpty {
                    Section("Websites") {
                        ForEach(draft.urls.indices, id: \.self) { i in
                            TextField(draft.urls[i].label.isEmpty ? "Website" : draft.urls[i].label, text: $draft.urls[i].url)
                        }
                    }
                }
                if draft.kind == .login || !draft.totp.isEmpty {
                    Section("One-time password") {
                        SecureField("One-time password secret", text: $draft.totp)
                        HStack {
                            Button("Scan QR Code on Screen") { scan() }
                                .disabled(scanning)
                            if scanning { ProgressView().controlSize(.small) }
                        }
                        if let scanProblem {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(scanProblem).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                                if scanDenied, let url = ScreenScan.privacySettings {
                                    Button("Open Screen Recording Settings") { NSWorkspace.shared.open(url) }
                                        .buttonStyle(.link)
                                }
                            }
                        }
                    }
                }
                ForEach(draft.sections.indices, id: \.self) { s in
                    Section(draft.sections[s].title.isEmpty ? "Details" : draft.sections[s].title) {
                        ForEach(draft.sections[s].fields.indices, id: \.self) { f in
                            let label = draft.sections[s].fields[f].label
                            if draft.sections[s].fields[f].concealed {
                                SecureField(label, text: $draft.sections[s].fields[f].value)
                            } else {
                                TextField(label, text: $draft.sections[s].fields[f].value)
                            }
                        }
                    }
                }
                Section("Notes") {
                    TextEditor(text: $draft.notes)
                        .font(.body)
                        .frame(minHeight: 80)
                }
                Section("Organization") {
                    TextField("Tags", text: $tags, prompt: Text("Separate with commas"))
                    Toggle("Favorite", isOn: $draft.favorite)
                }
            }
            .formStyle(.grouped)
            Divider()
            HStack {
                if editor.item != nil {
                    Button("Delete", role: .destructive) { deleting = true }
                        .disabled(editor.saving)
                }
                if let problem = editor.problem {
                    Text(problem)
                        .font(.callout)
                        .foregroundStyle(.red)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if editor.saving { ProgressView().controlSize(.small) }
                Button("Cancel") { model.engine.cancelEdit() }
                    .keyboardShortcut(.cancelAction)
                Button("Save") { model.engine.saveItem(draft: draft) }
                    .keyboardShortcut("s", modifiers: .command)
                    .buttonStyle(.borderedProminent)
                    .disabled(editor.saving || draft.title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(16)
        }
        .frame(minWidth: 520, idealWidth: 560, minHeight: 560, idealHeight: 680)
        .onChange(of: tags) { _, text in
            draft.tags = text.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        }
        .onChange(of: draft) { model.engine.touch() }
        .deleteConfirmation(isPresented: $deleting) {
            if let item = editor.item { model.engine.deleteItem(vault: editor.vault, item: item) }
        }
    }

    private func scan() {
        scanning = true
        scanProblem = nil
        scanDenied = false
        Task {
            let outcome = await ScreenScan.oneTimeCode()
            scanning = false
            switch outcome {
            case .found(let url, let link):
                draft.totp = url
                if draft.title.trimmingCharacters(in: .whitespaces).isEmpty { draft.title = link.issuer }
                if draft.username.isEmpty { draft.username = link.account }
            case .problem(let text):
                scanProblem = text
            case .denied:
                scanDenied = true
                scanProblem = "Vault needs Screen Recording permission to read a QR code. Allow Vault in System Settings › Privacy & Security › Screen & System Audio Recording, then try again."
            }
        }
    }
}
