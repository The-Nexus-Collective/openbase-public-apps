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

    private var passwordOnly: Bool {
        draft.itemType == "Password" && draft.username.isEmpty && draft.url.isEmpty
    }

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
                    if draft.itemType.isEmpty {
                        Picker("Type", selection: $draft.kind) {
                            Text("Login").tag(ItemKind.login)
                            Text("Secure note").tag(ItemKind.note)
                        }
                    }
                } header: {
                    Text(editor.item == nil ? "New item" : "Edit item").font(.title2.weight(.semibold)).textCase(nil)
                }
                if draft.kind == .login {
                    Section("Credentials") {
                        if !passwordOnly {
                            TextField("Username", text: $draft.username)
                        }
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
                        if !passwordOnly {
                            TextField("Website", text: $draft.url)
                        }
                    }
                }
                if !draft.urls.isEmpty {
                    Section("Websites") {
                        ForEach(draft.urls.indices, id: \.self) { i in
                            TextField(draft.urls[i].label.isEmpty ? "Website" : draft.urls[i].label, text: $draft.urls[i].url)
                        }
                    }
                }
                if (draft.kind == .login && !passwordOnly) || !draft.totp.isEmpty {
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
                    Section {
                        HStack {
                            TextField("Section name", text: sectionTitle(s), prompt: Text("Section name"))
                                .labelsHidden()
                                .font(.headline)
                            Menu {
                                Button("Move Section Up") { moveSection(s, by: -1) }
                                    .disabled(s == 0)
                                Button("Move Section Down") { moveSection(s, by: 1) }
                                    .disabled(s == draft.sections.count - 1)
                                Divider()
                                Button("Remove Section", role: .destructive) { removeSection(s) }
                            } label: {
                                Label("Section options", systemImage: "ellipsis.circle").labelStyle(.iconOnly)
                            }
                            .menuStyle(.borderlessButton)
                            .menuIndicator(.hidden)
                            .fixedSize()
                        }
                        ForEach(draft.sections[s].fields.indices, id: \.self) { f in
                            FieldRow(
                                label: fieldText(s, f, \.label),
                                value: fieldText(s, f, \.value),
                                concealed: fieldConcealed(s, f),
                                kind: hasField(s, f) ? draft.sections[s].fields[f].kind : "",
                                template: hasField(s, f) ? templateField(itemType: draft.itemType, id: draft.sections[s].fields[f].id) : nil,
                                first: f == 0,
                                last: f == draft.sections[s].fields.count - 1,
                                move: { moveField(s, f, by: $0) },
                                remove: { removeField(s, f) }
                            )
                        }
                        addFieldMenu { draft.sections[s].fields.append(FieldDraft(label: "", value: "", concealed: $0, origin: nil, kind: "", id: "")) }
                    }
                }
                Section {
                    addFieldMenu(title: "Add Section with Field") { concealed in
                        draft.sections.append(SectionDraft(title: "", fields: [FieldDraft(label: "", value: "", concealed: concealed, origin: nil, kind: "", id: "")], origin: nil))
                    }
                } footer: {
                    Text("Empty fields and sections without fields are left out when you save.").font(.caption).foregroundStyle(.secondary)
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

    private func addFieldMenu(title: String = "Add Field", add: @escaping (Bool) -> Void) -> some View {
        Menu(title) {
            Button("Text") { add(false) }
            Button("Hidden Text") { add(true) }
        }
        .menuStyle(.borderlessButton)
        .fixedSize()
    }

    private func hasField(_ s: Int, _ f: Int) -> Bool {
        draft.sections.indices.contains(s) && draft.sections[s].fields.indices.contains(f)
    }

    private func sectionTitle(_ s: Int) -> Binding<String> {
        Binding(
            get: { draft.sections.indices.contains(s) ? draft.sections[s].title : "" },
            set: { if draft.sections.indices.contains(s) { draft.sections[s].title = $0 } }
        )
    }

    private func fieldText(_ s: Int, _ f: Int, _ path: WritableKeyPath<FieldDraft, String>) -> Binding<String> {
        Binding(
            get: { hasField(s, f) ? draft.sections[s].fields[f][keyPath: path] : "" },
            set: { if hasField(s, f) { draft.sections[s].fields[f][keyPath: path] = $0 } }
        )
    }

    private func fieldConcealed(_ s: Int, _ f: Int) -> Binding<Bool> {
        Binding(
            get: { hasField(s, f) && draft.sections[s].fields[f].concealed },
            set: { if hasField(s, f) { draft.sections[s].fields[f].concealed = $0 } }
        )
    }

    private func moveSection(_ s: Int, by step: Int) {
        let to = s + step
        guard draft.sections.indices.contains(s), draft.sections.indices.contains(to) else { return }
        draft.sections.swapAt(s, to)
    }

    private func removeSection(_ s: Int) {
        guard draft.sections.indices.contains(s) else { return }
        draft.sections.remove(at: s)
    }

    private func moveField(_ s: Int, _ f: Int, by step: Int) {
        guard hasField(s, f), hasField(s, f + step) else { return }
        draft.sections[s].fields.swapAt(f, f + step)
    }

    private func removeField(_ s: Int, _ f: Int) {
        guard hasField(s, f) else { return }
        draft.sections[s].fields.remove(at: f)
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

private struct FieldRow: View {
    @Binding var label: String
    @Binding var value: String
    @Binding var concealed: Bool
    let kind: String
    let template: TemplateFieldView?
    let first: Bool
    let last: Bool
    let move: (Int) -> Void
    let remove: () -> Void
    @State private var shown = false
    @State private var generating = false
    @State private var picking = false

    private var day: Binding<Date> {
        Binding(get: { IsoDay.date(value) ?? Date() }, set: { value = IsoDay.text($0) })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let template {
                LabeledContent(template.label) {
                    HStack(spacing: 6) {
                        input(prompt: kind == "expiry" ? "MM/YY" : kind == "date" ? "YYYY-MM-DD" : template.label)
                        if !template.options.isEmpty {
                            Menu {
                                ForEach(template.options, id: \.self) { option in
                                    Button(option) { value = option }
                                }
                            } label: {
                                Label("Choose \(template.label)", systemImage: "chevron.up.chevron.down").labelStyle(.iconOnly)
                            }
                            .menuStyle(.borderlessButton)
                            .menuIndicator(.hidden)
                            .fixedSize()
                        }
                    }
                }
            } else {
                custom
            }
            if kind == "password" && !value.isEmpty {
                StrengthMeter(password: value)
            }
            if let warning = fieldWarning(kind: kind, value: value) {
                Label(warning, systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func input(prompt: String) -> some View {
        HStack(spacing: 6) {
            Group {
                if kind == "multiline" && (!concealed || shown) {
                    TextField("Value", text: $value, prompt: Text(prompt), axis: .vertical)
                        .font(.body.monospaced())
                        .lineLimit(2...10)
                } else if concealed && !shown {
                    SecureField("Value", text: $value, prompt: Text(prompt))
                } else {
                    TextField("Value", text: $value, prompt: Text(prompt))
                        .font(concealed ? .body.monospaced() : .body)
                }
            }
            .labelsHidden()
            if concealed {
                IconButton(symbol: shown ? "eye.slash" : "eye", label: shown ? "Hide value" : "Show value") { shown.toggle() }
            }
            if kind == "password" {
                IconButton(symbol: "wand.and.stars", label: "Generate Password") { generating = true }
                    .popover(isPresented: $generating, arrowEdge: .bottom) {
                        GeneratorPopover { password in
                            value = password
                            generating = false
                        }
                    }
            }
            if kind == "date" {
                IconButton(symbol: "calendar", label: "Choose Date") { picking = true }
                    .popover(isPresented: $picking, arrowEdge: .bottom) {
                        DatePicker("Date", selection: day, displayedComponents: .date)
                            .datePickerStyle(.graphical)
                            .labelsHidden()
                            .environment(\.timeZone, .gmt)
                            .padding(12)
                    }
            }
        }
    }

    private var custom: some View {
        HStack(spacing: 8) {
            TextField("Label", text: $label, prompt: Text("Label"))
                .labelsHidden()
                .frame(width: 140)
            input(prompt: "Value")
            Menu {
                Toggle("Hidden", isOn: $concealed)
                Divider()
                Button("Move Up") { move(-1) }
                    .disabled(first)
                Button("Move Down") { move(1) }
                    .disabled(last)
                Divider()
                Button("Remove Field", role: .destructive, action: remove)
            } label: {
                Label("Field options", systemImage: "ellipsis.circle").labelStyle(.iconOnly)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
        }
    }
}
