import AppKit
import SwiftUI
import VaultText

struct ItemEditor: View {
    @Environment(AppModel.self) private var model
    let editor: EditorView
    @State private var draft: Draft
    @State private var tagText = ""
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
    }

    var body: some View {
        VStack(spacing: 0) {
            Form {
                Section {
                    TextField(tr("editor.title"), text: $draft.title)
                    if draft.itemType.isEmpty {
                        Picker(tr("editor.type"), selection: $draft.kind) {
                            Text(tr("editor.login")).tag(ItemKind.login)
                            Text(tr("editor.secureNote")).tag(ItemKind.note)
                        }
                    }
                } header: {
                    Text(editor.item == nil ? tr("editor.newItem") : tr("editor.editItem")).font(.title2.weight(.semibold)).textCase(nil)
                }
                if draft.kind == .login {
                    Section(tr("editor.credentials")) {
                        if !passwordOnly {
                            TextField(tr("item.username"), text: $draft.username)
                        }
                        LabeledContent(tr("item.password")) {
                            HStack(spacing: 6) {
                                Group {
                                    if passwordShown {
                                        TextField(tr("item.password"), text: $draft.password).font(.body.monospaced())
                                    } else {
                                        SecureField(tr("item.password"), text: $draft.password)
                                    }
                                }
                                .labelsHidden()
                                IconButton(symbol: passwordShown ? "eye.slash" : "eye", label: passwordShown ? tr("editor.hidePassword") : tr("editor.showPassword")) {
                                    passwordShown.toggle()
                                }
                            }
                        }
                        HStack {
                            Button(tr("editor.copyPassword")) { model.copied(draft.password) }
                                .disabled(draft.password.isEmpty)
                            Button(tr("editor.generatePasswordEllipsis")) { generating = true }
                                .popover(isPresented: $generating, arrowEdge: .bottom) {
                                    GeneratorPopover { password in
                                        draft.password = password
                                        generating = false
                                    }
                                }
                        }
                        if !passwordOnly {
                            TextField(tr("editor.website"), text: $draft.url)
                            Button(tr("editor.addWebsite")) {
                                draft.urls.append(LinkDraft(label: "", url: "", origin: nil))
                            }
                            .buttonStyle(.link)
                        }
                    }
                }
                if !draft.urls.isEmpty {
                    Section(tr("editor.websites")) {
                        ForEach(draft.urls.indices, id: \.self) { i in
                            HStack(spacing: 8) {
                                TextField(tr("editor.label"), text: linkText(i, \.label), prompt: Text(tr("editor.website")))
                                    .labelsHidden()
                                    .frame(width: 140)
                                TextField(tr("editor.website"), text: linkText(i, \.url), prompt: Text(verbatim: "https://"))
                                    .labelsHidden()
                                IconButton(symbol: "minus.circle", label: tr("editor.removeWebsite")) {
                                    if draft.urls.indices.contains(i) { draft.urls.remove(at: i) }
                                }
                            }
                        }
                    }
                }
                if (draft.kind == .login && !passwordOnly) || !draft.totp.isEmpty {
                    Section(tr("editor.oneTimePassword")) {
                        SecureField(tr("editor.oneTimeSecret"), text: $draft.totp)
                        HStack {
                            Button(tr("editor.scanQr")) { scan() }
                                .disabled(scanning)
                            Button(tr("editor.pasteQr")) { pasteQr() }
                                .disabled(scanning)
                            if scanning { ProgressView().controlSize(.small) }
                        }
                        if let scanProblem {
                            VStack(alignment: .leading, spacing: 6) {
                                Text(shown(scanProblem)).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                                if scanDenied, let url = ScreenScan.privacySettings {
                                    Button(tr("editor.openScreenRecording")) { NSWorkspace.shared.open(url) }
                                        .buttonStyle(.link)
                                }
                            }
                        }
                    }
                }
                ForEach(draft.sections.indices, id: \.self) { s in
                    Section {
                        HStack {
                            DragHandle(token: DragToken.section(s), label: tr("editor.dragSection"))
                            TextField(tr("editor.sectionName"), text: sectionTitle(s), prompt: Text(tr("editor.sectionName")))
                                .labelsHidden()
                                .font(.headline)
                            Menu {
                                Button(tr("editor.moveSectionUp")) { moveSection(s, by: -1) }
                                    .disabled(s == 0)
                                Button(tr("editor.moveSectionDown")) { moveSection(s, by: 1) }
                                    .disabled(s == draft.sections.count - 1)
                                Divider()
                                Button(tr("editor.removeSection"), role: .destructive) { removeSection(s) }
                            } label: {
                                Label(tr("editor.sectionOptions"), systemImage: "ellipsis.circle").labelStyle(.iconOnly)
                            }
                            .menuStyle(.borderlessButton)
                            .menuIndicator(.hidden)
                            .fixedSize()
                        }
                        .dropDestination(for: String.self) { tokens, _ in tokens.contains { moveSection(token: $0, to: s) } }
                        ForEach(draft.sections[s].fields.indices, id: \.self) { f in
                            FieldRow(
                                label: fieldText(s, f, \.label),
                                value: fieldText(s, f, \.value),
                                concealed: fieldConcealed(s, f),
                                expiryAlert: fieldExpiryAlert(s, f),
                                kind: hasField(s, f) ? draft.sections[s].fields[f].kind : "",
                                template: hasField(s, f) ? templateField(itemType: draft.itemType, id: draft.sections[s].fields[f].id) : nil,
                                first: f == 0,
                                last: f == draft.sections[s].fields.count - 1,
                                drag: DragToken.field(s, f),
                                move: { moveField(s, f, by: $0) },
                                remove: { removeField(s, f) }
                            )
                            .disabled(SshKeys.derived.contains(sshField(s, f) ?? ""))
                            .dropDestination(for: String.self) { tokens, _ in tokens.contains { moveField(token: $0, to: s, f) } || dropKey(tokens, s, f) }
                            if sshField(s, f) == SshKeys.privateKey {
                                SshKeyControls(draft: $draft)
                            }
                        }
                        addFieldMenu { draft.sections[s].fields.append($0) }
                            .dropDestination(for: String.self) { tokens, _ in
                                tokens.contains { moveField(token: $0, to: s, draft.sections.indices.contains(s) ? draft.sections[s].fields.count : 0) }
                            }
                    }
                }
                Section {
                    addFieldMenu(title: tr("editor.addSectionWithField")) { field in
                        draft.sections.append(SectionDraft(title: "", fields: [field], origin: nil))
                    }
                } footer: {
                    Text(tr("editor.emptyLeftOut")).font(.caption).foregroundStyle(.secondary)
                }
                Section(tr("item.notes")) {
                    TextEditor(text: $draft.notes)
                        .font(.body)
                        .frame(minHeight: 80)
                }
                Section(tr("editor.organization")) {
                    TagField(tags: $draft.tags, text: $tagText, known: model.screen.tags.map(\.name))
                    Toggle(tr("editor.favorite"), isOn: $draft.favorite)
                }
            }
            .formStyle(.grouped)
            Divider()
            HStack {
                if editor.item != nil {
                    Button(tr("delete"), role: .destructive) { deleting = true }
                        .disabled(editor.saving)
                }
                if let problem = editor.problem {
                    Text(shown(problem))
                        .font(.callout)
                        .foregroundStyle(.red)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                if editor.saving { ProgressView().controlSize(.small) }
                Button(tr("cancel")) { model.engine.cancelEdit() }
                    .keyboardShortcut(.cancelAction)
                Button(tr("save")) { model.engine.saveItem(draft: draft.addingTags(from: tagText)) }
                    .keyboardShortcut("s", modifiers: .command)
                    .buttonStyle(.borderedProminent)
                    .disabled(editor.saving || draft.title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            .padding(16)
        }
        .frame(minWidth: 520, idealWidth: 560, minHeight: 560, idealHeight: 680)
        .onChange(of: draft) { model.engine.touch() }
        .deleteConfirmation(isPresented: $deleting) {
            if let item = editor.item { model.engine.deleteItem(vault: editor.vault, item: item) }
        }
    }

    private func addFieldMenu(title: String = tr("editor.addField"), add: @escaping (FieldDraft) -> Void) -> some View {
        Menu(title) {
            Button(tr("editor.text")) { add(newField(label: "", kind: "", concealed: false)) }
            Button(tr("editor.hiddenText")) { add(newField(label: "", kind: "", concealed: true)) }
            Divider()
            ForEach(TypedField.allCases, id: \.self) { type in
                Button(type.name) { add(newField(label: type.name, kind: type.kind, concealed: type.concealed)) }
            }
        }
        .menuStyle(.borderlessButton)
        .fixedSize()
    }

    private func newField(label: String, kind: String, concealed: Bool) -> FieldDraft {
        FieldDraft(label: label, value: "", concealed: concealed, origin: nil, kind: kind, id: "", expiryAlert: false)
    }

    private func linkText(_ i: Int, _ path: WritableKeyPath<LinkDraft, String>) -> Binding<String> {
        Binding(
            get: { draft.urls.indices.contains(i) ? draft.urls[i][keyPath: path] : "" },
            set: { if draft.urls.indices.contains(i) { draft.urls[i][keyPath: path] = $0 } }
        )
    }

    private func moveSection(token: String, to s: Int) -> Bool {
        guard case .section(let from) = DragToken(token), draft.sections.indices.contains(from), draft.sections.indices.contains(s), from != s else { return false }
        draft.sections.insert(draft.sections.remove(at: from), at: s)
        return true
    }

    private func moveField(token: String, to s: Int, _ f: Int) -> Bool {
        guard case .field(let fs, let from) = DragToken(token), fs == s else { return false }
        return draft.moveField(section: s, from: from, to: f)
    }

    private func hasField(_ s: Int, _ f: Int) -> Bool {
        draft.sections.indices.contains(s) && draft.sections[s].fields.indices.contains(f)
    }

    private func sshField(_ s: Int, _ f: Int) -> String? {
        draft.itemType == SshKeys.itemType && hasField(s, f) ? draft.sections[s].fields[f].id : nil
    }

    private func dropKey(_ tokens: [String], _ s: Int, _ f: Int) -> Bool {
        guard sshField(s, f) == SshKeys.privateKey, let text = tokens.first, DragToken(text) == nil else { return false }
        draft.sections[s].fields[f].value = text
        return true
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

    private func fieldExpiryAlert(_ s: Int, _ f: Int) -> Binding<Bool> {
        Binding(
            get: { hasField(s, f) && draft.sections[s].fields[f].expiryAlert },
            set: { if hasField(s, f) { draft.sections[s].fields[f].expiryAlert = $0 } }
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

    private func pasteQr() {
        scanProblem = nil
        scanDenied = false
        Task {
            switch await ScreenScan.clipboardCode() {
            case .found(let url, let link):
                draft.totp = url
                if draft.title.trimmingCharacters(in: .whitespaces).isEmpty { draft.title = link.issuer }
                if draft.username.isEmpty { draft.username = link.account }
            case .problem(let text):
                scanProblem = text
            case .denied:
                break
            }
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
                scanProblem = tr("editor.screenRecordingNeeded")
            }
        }
    }
}

private struct FieldRow: View {
    @Binding var label: String
    @Binding var value: String
    @Binding var concealed: Bool
    @Binding var expiryAlert: Bool
    let kind: String
    let template: TemplateFieldView?
    let first: Bool
    let last: Bool
    let drag: String
    let move: (Int) -> Void
    let remove: () -> Void
    @State private var revealed = false
    @State private var generating = false
    @State private var picking = false
    @State private var pasteProblem: String?

    private var day: Binding<Date> {
        Binding(get: { IsoDay.date(value) ?? Date() }, set: { value = IsoDay.text($0) })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let template {
                LabeledContent {
                    HStack(spacing: 6) {
                        input(prompt: kind == "expiry" ? tr("editor.expiryPrompt") : kind == "date" ? tr("editor.datePrompt") : shown(template.label))
                        if !template.options.isEmpty {
                            Menu {
                                ForEach(template.options, id: \.self) { option in
                                    Button(option) { value = option }
                                }
                            } label: {
                                Label(tr("editor.chooseLabel", ["label": shown(template.label)]), systemImage: "chevron.up.chevron.down").labelStyle(.iconOnly)
                            }
                            .menuStyle(.borderlessButton)
                            .menuIndicator(.hidden)
                            .fixedSize()
                        }
                    }
                } label: {
                    HStack(spacing: 6) {
                        DragHandle(token: drag, label: tr("editor.dragField"))
                        Text(shown(template.label))
                    }
                }
            } else {
                custom
            }
            if let pasteProblem {
                Text(shown(pasteProblem)).font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
            }
            if kind == "password" && !value.isEmpty {
                StrengthMeter(password: value)
            }
            if let warning = fieldWarning(kind: kind, value: value) {
                Label(shown(warning), systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func input(prompt: String) -> some View {
        HStack(spacing: 6) {
            Group {
                if kind == "multiline" && (!concealed || revealed) {
                    TextField(tr("editor.value"), text: $value, prompt: Text(prompt), axis: .vertical)
                        .font(.body.monospaced())
                        .lineLimit(2...10)
                } else if concealed && !revealed {
                    SecureField(tr("editor.value"), text: $value, prompt: Text(prompt))
                } else {
                    TextField(tr("editor.value"), text: $value, prompt: Text(prompt))
                        .font(concealed ? .body.monospaced() : .body)
                }
            }
            .labelsHidden()
            if concealed {
                IconButton(symbol: revealed ? "eye.slash" : "eye", label: revealed ? tr("editor.hideValue") : tr("editor.showValue")) { revealed.toggle() }
            }
            if kind == "password" {
                IconButton(symbol: "wand.and.stars", label: tr("editor.generatePassword")) { generating = true }
                    .popover(isPresented: $generating, arrowEdge: .bottom) {
                        GeneratorPopover { password in
                            value = password
                            generating = false
                        }
                    }
            }
            if kind == "otp" {
                IconButton(symbol: "qrcode", label: tr("editor.pasteQr")) {
                    pasteProblem = nil
                    Task {
                        switch await ScreenScan.clipboardCode() {
                        case .found(let url, _): value = url
                        case .problem(let text): pasteProblem = text
                        case .denied: break
                        }
                    }
                }
            }
            if kind == "date" {
                IconButton(symbol: "calendar", label: tr("editor.chooseDate")) { picking = true }
                    .popover(isPresented: $picking, arrowEdge: .bottom) {
                        DatePicker(tr("editor.date"), selection: day, displayedComponents: .date)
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
            DragHandle(token: drag, label: tr("editor.dragField"))
            TextField(tr("editor.label"), text: $label, prompt: Text(tr("editor.label")))
                .labelsHidden()
                .frame(width: 140)
            input(prompt: tr("editor.value"))
            Menu {
                Toggle(tr("editor.hidden"), isOn: $concealed)
                if kind == "date" || kind == "expiry" {
                    Toggle(tr("editor.expiryAlert"), isOn: $expiryAlert)
                }
                Divider()
                Button(tr("editor.moveUp")) { move(-1) }
                    .disabled(first)
                Button(tr("editor.moveDown")) { move(1) }
                    .disabled(last)
                Divider()
                Button(tr("editor.removeField"), role: .destructive, action: remove)
            } label: {
                Label(tr("editor.fieldOptions"), systemImage: "ellipsis.circle").labelStyle(.iconOnly)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
        }
    }
}

enum TypedField: CaseIterable {
    case password, url, email, phone, date, oneTimePassword

    var kind: String {
        switch self {
        case .password: "password"
        case .url: "url"
        case .email: "email"
        case .phone: "phone"
        case .date: "date"
        case .oneTimePassword: "otp"
        }
    }

    var concealed: Bool { self == .password || self == .oneTimePassword }

    var name: String {
        switch self {
        case .password: tr("editor.typePassword")
        case .url: tr("editor.typeUrl")
        case .email: tr("editor.typeEmail")
        case .phone: tr("editor.typePhone")
        case .date: tr("editor.typeDate")
        case .oneTimePassword: tr("editor.typeOneTimePassword")
        }
    }
}

enum DragToken: Equatable {
    case section(Int)
    case field(Int, Int)

    private static let prefix = "vault-editor:"

    init?(_ token: String) {
        guard token.hasPrefix(Self.prefix) else { return nil }
        let parts = token.dropFirst(Self.prefix.count).split(separator: ":").compactMap { Int($0) }
        switch parts.count {
        case 1: self = .section(parts[0])
        case 2: self = .field(parts[0], parts[1])
        default: return nil
        }
    }

    static func section(_ s: Int) -> String { "\(prefix)\(s)" }
    static func field(_ s: Int, _ f: Int) -> String { "\(prefix)\(s):\(f)" }
}

private struct DragHandle: View {
    let token: String
    let label: String

    var body: some View {
        Image(systemName: "line.3.horizontal")
            .foregroundStyle(.tertiary)
            .frame(width: 14)
            .contentShape(Rectangle())
            .draggable(token)
            .accessibilityLabel(label)
            .help(label)
    }
}

extension Draft {
    mutating func moveField(section s: Int, from: Int, to: Int) -> Bool {
        guard sections.indices.contains(s), sections[s].fields.indices.contains(from), from != to else { return false }
        let field = sections[s].fields.remove(at: from)
        sections[s].fields.insert(field, at: min(max(to, 0), sections[s].fields.count))
        return true
    }

    func addingTags(from text: String) -> Draft {
        var next = self
        next.tags = Self.merged(tags, text.split(separator: ",").map(String.init))
        return next
    }

    static func merged(_ tags: [String], _ more: [String]) -> [String] {
        more.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.reduce(into: tags) { all, tag in
            if !all.contains(where: { $0.caseInsensitiveCompare(tag) == .orderedSame }) { all.append(tag) }
        }
    }
}

func tagSuggestions(for text: String, known: [String], taken: [String]) -> [String] {
    let query = text.trimmingCharacters(in: .whitespaces)
    guard !query.isEmpty else { return [] }
    let open = known.filter { tag in
        tag.localizedCaseInsensitiveContains(query) && !taken.contains { $0.caseInsensitiveCompare(tag) == .orderedSame }
    }
    let first = open.filter { $0.lowercased().hasPrefix(query.lowercased()) }
    return Array((first + open.filter { !first.contains($0) }).prefix(6))
}

private struct TagField: View {
    @Binding var tags: [String]
    @Binding var text: String
    let known: [String]

    private var suggestions: [String] { tagSuggestions(for: text, known: known, taken: tags) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !tags.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(tags, id: \.self) { tag in
                            HStack(spacing: 4) {
                                Text(tag).lineLimit(1)
                                Button {
                                    tags.removeAll { $0 == tag }
                                } label: {
                                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(tr("editor.removeTag", ["tag": tag]))
                            }
                            .font(.callout)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(.tint.opacity(0.15), in: Capsule())
                        }
                    }
                }
            }
            TextField(tr("item.tags"), text: $text, prompt: Text(tr("editor.addTagPrompt")))
                .onSubmit { add(text) }
                .onChange(of: text) { _, typed in
                    guard typed.contains(",") else { return }
                    var parts = typed.split(separator: ",", omittingEmptySubsequences: false).map(String.init)
                    let rest = parts.removeLast()
                    tags = Draft.merged(tags, parts)
                    text = rest
                }
            ForEach(suggestions, id: \.self) { tag in
                Button { add(tag) } label: { Label(tag, systemImage: "tag") }
                    .buttonStyle(.borderless)
            }
        }
    }

    private func add(_ tag: String) {
        tags = Draft.merged(tags, [tag])
        text = ""
    }
}
