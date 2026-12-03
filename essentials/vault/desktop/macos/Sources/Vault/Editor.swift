import AppKit
import SwiftUI
import VaultText

private struct EditorContent {
    var draft: Draft
    var fields: EditorFieldIdentity

    init(_ draft: Draft) {
        self.draft = draft
        fields = EditorFieldIdentity(counts: draft.sections.map { $0.fields.count })
    }

    func position(of id: UUID) -> (section: Int, field: Int)? {
        guard let at = fields.position(of: id), draft.sections.indices.contains(at.section),
              draft.sections[at.section].fields.indices.contains(at.field) else { return nil }
        return at
    }

    func field(_ id: UUID) -> FieldDraft? {
        guard let at = position(of: id) else { return nil }
        return draft.sections[at.section].fields[at.field]
    }
}

struct ItemEditor: View {
    @Environment(AppModel.self) private var model
    let editor: EditorView
    @State private var content: EditorContent
    @State private var original: Draft
    @State private var originalVault: String
    @State private var showingCurrent = false
    @State private var tagText = ""
    @State private var deleting = false
    @State private var scanning = false
    @State private var scanProblem: String?
    @State private var scanDenied = false
    @State private var passwordShown = false
    @State private var generating = false
    @State private var totpOpen = false

    private var draft: Draft {
        get { content.draft }
        nonmutating set { content.draft = newValue }
    }

    private var passwordOnly: Bool {
        draft.itemType == "Password" && draft.username.isEmpty && draft.url.isEmpty
    }

    private var destinations: [VaultRow] {
        model.screen.vaults.filter { $0.status == .open && $0.editable && !$0.rotating }
    }

    private var selectedDestination: String {
        destinations.contains { $0.id == editor.vault } ? editor.vault : ""
    }

    private var hasChanges: Bool {
        editor.conflict != nil || draft.addingTags(from: tagText) != original ||
            (editor.item == nil && editor.vault != originalVault)
    }

    init(editor: EditorView) {
        self.editor = editor
        _content = State(initialValue: EditorContent(editor.draft))
        _original = State(initialValue: editor.draft)
        _originalVault = State(initialValue: editor.vault)
    }

    private func close() {
        model.noteEditorChange(hasChanges)
        model.closeEditor()
    }

    var body: some View {
        @Bindable var model = model
        VStack(spacing: 0) {
            if let conflict = editor.conflict {
                VStack(alignment: .leading, spacing: 8) {
                    Text(tr("editor.conflictExplain")).font(.callout)
                    Picker(tr("editor.conflictVersion"), selection: $showingCurrent) {
                        Text(tr("editor.myVersion")).tag(false)
                        Text(tr("editor.currentVersion")).tag(true)
                    }
                    .pickerStyle(.segmented)
                    .onChange(of: showingCurrent) { _, current in
                        content = EditorContent(current ? conflict.current : editor.draft)
                        passwordShown = false
                    }
                }
                .padding(16)
            }
            Form {
                Section {
                    HStack(spacing: 12) {
                        typeIcon
                        TextField(tr("editor.title"), text: $content.draft.title, prompt: Text(tr("editor.title")))
                            .labelsHidden()
                            .textFieldStyle(.plain)
                            .font(.title2.weight(.semibold))
                        IconButton(symbol: draft.favorite ? "star.fill" : "star", label: tr("editor.favorite")) { draft.favorite.toggle() }
                            .foregroundStyle(draft.favorite ? Color.yellow : Color.secondary)
                            .help(tr("editor.favorite"))
                    }
                    .padding(.vertical, 4)
                } header: {
                    Text(editor.item == nil ? tr("editor.newItem") : tr("editor.editItem")).font(.title2.weight(.semibold)).textCase(nil)
                }
                if editor.item == nil {
                    Section {
                        Picker(tr("fill.saveIn"), selection: Binding(
                            get: { selectedDestination },
                            set: { model.engine.chooseItemVault(vault: $0) }
                        )) {
                            if selectedDestination.isEmpty {
                                Text(tr("editor.chooseVault")).tag("").disabled(true)
                            }
                            ForEach(destinations, id: \.id) { vault in
                                Text(vault.name).tag(vault.id)
                            }
                        }
                    }
                }
                if draft.kind == .login {
                    Section {
                        if !passwordOnly {
                            Stacked(label: tr("item.username")) {
                                TextField(tr("item.username"), text: $content.draft.username).labelsHidden().textFieldStyle(.plain)
                            }
                        }
                        Stacked(label: tr("item.password")) {
                            HStack(spacing: 6) {
                                Group {
                                    if passwordShown {
                                        TextField(tr("item.password"), text: $content.draft.password).font(.body.monospaced())
                                    } else {
                                        SecureField(tr("item.password"), text: $content.draft.password)
                                    }
                                }
                                .labelsHidden()
                                .textFieldStyle(.plain)
                                IconButton(symbol: passwordShown ? "eye.slash" : "eye", label: passwordShown ? tr("editor.hidePassword") : tr("editor.showPassword")) {
                                    passwordShown.toggle()
                                }
                                IconButton(symbol: "wand.and.stars", label: tr("editor.generatePassword")) { generating = true }
                                    .popover(isPresented: $generating, arrowEdge: .bottom) {
                                        GeneratorPopover { password in
                                            draft.password = password
                                            generating = false
                                        }
                                    }
                            }
                        }
                        if draft.password.isEmpty {
                            Button {
                                if let next = generatePassword(recipe: GeneratorOptions.saved.recipe) {
                                    draft.password = next
                                    passwordShown = true
                                }
                            } label: {
                                Label(tr("editor.createPassword"), systemImage: "key.fill")
                            }
                            .buttonStyle(.link)
                        }
                    }
                }
                if (draft.kind == .login && !passwordOnly) || !draft.urls.isEmpty {
                    Section {
                        if draft.kind == .login && !passwordOnly {
                            HStack(spacing: 8) {
                                Stacked(label: tr("editor.website")) {
                                    TextField(tr("editor.website"), text: $content.draft.url, prompt: Text(verbatim: "https://")).labelsHidden().textFieldStyle(.plain)
                                    FillNote(rule: draft.urlFill)
                                }
                                FillMenu(rule: $content.draft.urlFill)
                            }
                        }
                        ForEach(draft.urls.indices, id: \.self) { i in
                            HStack(spacing: 8) {
                                DragHandle(token: DragToken.link(i), label: tr("editor.dragWebsite"))
                                VStack(alignment: .leading, spacing: 2) {
                                    Caption(text: linkText(i, \.label), prompt: tr("editor.website"))
                                    TextField(tr("editor.website"), text: linkText(i, \.url), prompt: Text(verbatim: "https://")).labelsHidden().textFieldStyle(.plain)
                                    FillNote(rule: draft.urls.indices.contains(i) ? draft.urls[i].fill : "")
                                }
                                FillMenu(rule: linkText(i, \.fill))
                                IconButton(symbol: "minus.circle", label: tr("editor.removeWebsite")) {
                                    if draft.urls.indices.contains(i) { draft.urls.remove(at: i) }
                                }
                                .foregroundStyle(.red)
                            }
                            .dropDestination(for: String.self) { tokens, _ in tokens.contains { moveLink(token: $0, to: i) } }
                        }
                        Button(tr("editor.addWebsite")) {
                            draft.urls.append(LinkDraft(label: "", url: "", origin: nil, fill: ""))
                        }
                        .buttonStyle(.link)
                    }
                }
                if totpOpen || !draft.totp.isEmpty {
                    Section {
                        Stacked(label: tr("editor.oneTimeSecret")) {
                            SecureField(tr("editor.oneTimeSecret"), text: $content.draft.totp).labelsHidden().textFieldStyle(.plain)
                        }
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
                    if !draft.sections[s].fields.isEmpty {
                        Section {
                            ForEach(content.fields.ids(in: s), id: \.self) { id in
                                if let field = content.field(id) {
                                    fieldRow(id, field)
                                }
                            }
                        } header: {
                            if !draft.sections[s].title.isEmpty {
                                Text(draft.sections[s].title)
                            }
                        }
                    }
                }
                Section {
                    addMoreMenu
                } footer: {
                    Text(tr("editor.emptyLeftOut")).font(.caption).foregroundStyle(.secondary)
                }
                Section {
                    Stacked(label: tr("item.notes")) {
                        TextEditor(text: $content.draft.notes)
                            .font(.body)
                            .scrollContentBackground(.hidden)
                            .frame(minHeight: 80)
                    }
                }
                Section {
                    Stacked(label: tr("item.tags")) {
                        TagField(tags: $content.draft.tags, text: $tagText, known: model.screen.tags.map(\.name))
                    }
                }
            }
            .formStyle(.grouped)
            .disabled(editor.conflict != nil || editor.saving)
            Divider()
            HStack {
                if editor.item != nil && editor.conflict == nil {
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
                Button(tr("cancel")) { close() }
                    .keyboardShortcut(.cancelAction)
                    .disabled(editor.saving)
                if let conflict = editor.conflict, let item = editor.item {
                    Button(tr("editor.useCurrent")) { close() }
                        .disabled(editor.saving)
                    Button(tr("editor.saveMyVersion"), role: .destructive) {
                        model.engine.replaceConflictingItem(vault: editor.vault, item: item, revision: conflict.revision)
                    }
                    .disabled(editor.saving)
                } else {
                    Button(tr("save")) { model.engine.saveItem(draft: draft.addingTags(from: tagText)) }
                        .keyboardShortcut("s", modifiers: .command)
                        .buttonStyle(.borderedProminent)
                        .disabled(editor.saving || draft.title.trimmingCharacters(in: .whitespaces).isEmpty ||
                                  (editor.item == nil && selectedDestination.isEmpty))
                }
            }
            .padding(16)
        }
        .frame(minWidth: 520, idealWidth: 560, minHeight: 560, idealHeight: 680)
        .onChange(of: editor.conflict) { _, conflict in
            guard let conflict else { return }
            content = EditorContent(showingCurrent ? conflict.current : editor.draft)
            tagText = ""
            passwordShown = false
            generating = false
            totpOpen = false
            scanning = false
        }
        .onChange(of: draft) { model.engine.touch() }
        .onChange(of: hasChanges, initial: true) { _, dirty in model.noteEditorChange(dirty) }
        .interactiveDismissDisabled(editor.saving || hasChanges)
        .alert(tr("editor.discardTitle"), isPresented: $model.discardEditorPrompt) {
            Button(tr("editor.keepEditing"), role: .cancel) { model.keepEditor() }
            Button(tr("editor.discard"), role: .destructive) { model.discardEditor() }
        } message: {
            Text(tr("editor.discardDetail"))
        }
        .deleteConfirmation(isPresented: $deleting) {
            if let item = editor.item { model.engine.deleteItem(vault: editor.vault, item: item) }
        }
    }

    private var category: String {
        draft.itemType.isEmpty ? (draft.kind == .login ? "Login" : "Secure Note") : draft.itemType
    }

    private var typeIcon: some View {
        ZStack(alignment: .bottomTrailing) {
            ItemIcon(title: draft.title, website: draft.url, symbol: typeSymbol(category: category, symbol: newItemTypes().first { $0.name == category }?.symbol ?? "square.dashed"), size: 44)
            if draft.itemType.isEmpty {
                Menu {
                    Picker(tr("editor.type"), selection: $content.draft.kind) {
                        Text(tr("editor.login")).tag(ItemKind.login)
                        Text(tr("editor.secureNote")).tag(ItemKind.note)
                    }
                    .pickerStyle(.inline)
                } label: {
                    Image(systemName: "chevron.down")
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .padding(2)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 4))
                .offset(x: 6, y: 6)
                .help(tr("editor.type"))
                .accessibilityLabel(tr("editor.type"))
            }
        }
    }

    private func moveLink(token: String, to i: Int) -> Bool {
        guard case .link(let from) = DragToken(token), draft.urls.indices.contains(from), draft.urls.indices.contains(i), from != i else { return false }
        draft.urls.insert(draft.urls.remove(at: from), at: i)
        return true
    }

    private var addMoreMenu: some View {
        Menu {
            Button(tr("editor.text")) { addMore(kind: "", label: "", concealed: false) }
            Divider()
            ForEach(TypedField.allCases, id: \.self) { type in
                Button(type.name) { addMore(kind: type.kind, label: type.name, concealed: type.concealed) }
            }
        } label: {
            Label(tr("editor.addMore"), systemImage: "plus")
        }
        .menuStyle(.borderlessButton)
        .fixedSize()
    }

    private func addMore(kind: String, label: String, concealed: Bool) {
        if kind == "otp" && draft.kind == .login && draft.totp.isEmpty && !totpOpen {
            totpOpen = true
            return
        }
        let field = newField(label: label, kind: kind, concealed: concealed)
        var next = content
        if let last = next.draft.sections.indices.last, next.draft.sections[last].title.trimmingCharacters(in: .whitespaces).isEmpty {
            next.draft.sections[last].fields.append(field)
            next.fields.append(in: last)
        } else {
            next.fields.append(in: next.draft.sections.count)
            next.draft.sections.append(SectionDraft(title: "", fields: [field], origin: nil))
        }
        content = next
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

    @ViewBuilder
    private func fieldRow(_ id: UUID, _ field: FieldDraft) -> some View {
        let ssh = draft.itemType == SshKeys.itemType ? field.id : ""
        FieldRow(
            label: fieldValue(id, \.label, default: ""),
            value: fieldValue(id, \.value, default: ""),
            expiryAlert: fieldValue(id, \.expiryAlert, default: false),
            concealed: field.concealed,
            kind: field.kind,
            template: templateField(itemType: draft.itemType, id: field.id),
            drag: DragToken.field(id),
            choices: editor.signIn,
            remove: { removeField(id) },
            revealed: Binding(get: { content.fields.isRevealed(id) }, set: { content.fields.reveal(id, shown: $0) })
        )
        .disabled(SshKeys.derived.contains(ssh))
        .dropDestination(for: String.self) { tokens, _ in tokens.contains { moveField(token: $0, onto: id) } || dropKey(tokens, on: id) }
        if ssh == SshKeys.privateKey {
            SshKeyControls(draft: $content.draft)
        }
    }

    private func moveField(token: String, onto target: UUID) -> Bool {
        guard case .field(let source) = DragToken(token),
              let from = content.position(of: source), let to = content.position(of: target),
              from.section == to.section else { return false }
        var next = content
        guard next.draft.moveField(section: from.section, from: from.field, to: to.field) else { return false }
        next.fields.move(source, onto: target)
        content = next
        return true
    }

    private func dropKey(_ tokens: [String], on id: UUID) -> Bool {
        guard draft.itemType == SshKeys.itemType, content.field(id)?.id == SshKeys.privateKey,
              let at = content.position(of: id), let text = tokens.first, !DragToken.isEditorToken(text) else { return false }
        content.draft.sections[at.section].fields[at.field].value = text
        return true
    }

    private func fieldValue<T>(_ id: UUID, _ path: WritableKeyPath<FieldDraft, T>, default fallback: T) -> Binding<T> {
        Binding(
            get: { content.field(id)?[keyPath: path] ?? fallback },
            set: { value in
                guard let at = content.position(of: id) else { return }
                content.draft.sections[at.section].fields[at.field][keyPath: path] = value
            }
        )
    }

    private func removeField(_ id: UUID) {
        guard let at = content.position(of: id) else { return }
        var next = content
        next.fields.remove(id)
        next.draft.sections[at.section].fields.remove(at: at.field)
        content = next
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
    @Binding var expiryAlert: Bool
    let concealed: Bool
    let kind: String
    let template: TemplateFieldView?
    let drag: String
    let choices: [ChoiceRow]
    let remove: () -> Void
    @Binding var revealed: Bool
    @State private var generating = false
    @State private var picking = false
    @State private var pasteProblem: String?

    private var day: Binding<Date> {
        Binding(get: { IsoDay.date(value) ?? Date() }, set: { value = IsoDay.text($0) })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                DragHandle(token: drag, label: tr("editor.dragField"))
                VStack(alignment: .leading, spacing: 2) {
                    if let template {
                        Text(shown(template.label)).font(.caption).foregroundStyle(Color.accentColor)
                    } else {
                        Caption(text: $label, prompt: tr("editor.label"))
                    }
                    HStack(spacing: 6) {
                        input(prompt: kind == "expiry" ? tr("editor.expiryPrompt") : kind == "date" ? tr("editor.datePrompt") : template.map { shown($0.label) } ?? tr("editor.value"))
                        if let template, !template.options.isEmpty {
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
                }
                if template == nil {
                    if kind == "date" || kind == "expiry" {
                        IconButton(symbol: expiryAlert ? "bell.fill" : "bell", label: tr("editor.expiryAlert")) { expiryAlert.toggle() }
                            .help(tr("editor.expiryAlert"))
                    }
                    IconButton(symbol: "minus.circle", label: tr("editor.removeField"), action: remove)
                        .foregroundStyle(.red)
                }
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
                if kind == "signIn" {
                    Picker(tr("editor.typeSignIn"), selection: $value) {
                        Text(tr("editor.chooseLogin")).tag("")
                        ForEach(choices, id: \.id) { choice in
                            Text(shown(choice.title)).tag(choice.id)
                        }
                        if !value.isEmpty && !choices.contains(where: { $0.id == value }) {
                            Text(tr("item.signInMissing")).tag(value)
                        }
                    }
                } else if (kind == "multiline" || kind == "address") && (!concealed || revealed) {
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
            .textFieldStyle(.plain)
            if concealed {
                IconButton(symbol: revealed ? "eye.slash" : "eye", label: revealed ? tr("editor.hideValue") : tr("editor.showValue")) { revealed.toggle() }
            }
            if kind == "password" || kind == "securityAnswer" {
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

}

enum TypedField: CaseIterable {
    case password, url, email, phone, date, oneTimePassword, securityAnswer, address, signIn

    var kind: String {
        switch self {
        case .password: "password"
        case .url: "url"
        case .email: "email"
        case .phone: "phone"
        case .date: "date"
        case .oneTimePassword: "otp"
        case .securityAnswer: "securityAnswer"
        case .address: "address"
        case .signIn: "signIn"
        }
    }

    var concealed: Bool { self == .password || self == .oneTimePassword || self == .securityAnswer }

    var name: String {
        switch self {
        case .password: tr("editor.typePassword")
        case .url: tr("editor.typeUrl")
        case .email: tr("editor.typeEmail")
        case .phone: tr("editor.typePhone")
        case .date: tr("editor.typeDate")
        case .oneTimePassword: tr("editor.typeOneTimePassword")
        case .securityAnswer: tr("editor.typeSecurityQuestion")
        case .address: tr("editor.typeAddress")
        case .signIn: tr("editor.typeSignIn")
        }
    }
}

enum DragToken: Equatable {
    case field(UUID)
    case link(Int)

    private static let prefix = "vault-editor:"
    private static let linkPrefix = "vault-editor-link:"

    init?(_ token: String) {
        if token.hasPrefix(Self.linkPrefix), let i = Int(token.dropFirst(Self.linkPrefix.count)) {
            self = .link(i)
            return
        }
        guard token.hasPrefix(Self.prefix) else { return nil }
        guard let id = UUID(uuidString: String(token.dropFirst(Self.prefix.count))) else { return nil }
        self = .field(id)
    }

    static func isEditorToken(_ token: String) -> Bool {
        token.hasPrefix(Self.prefix) || token.hasPrefix(Self.linkPrefix)
    }

    static func field(_ id: UUID) -> String { "\(prefix)\(id.uuidString)" }
    static func link(_ i: Int) -> String { "\(linkPrefix)\(i)" }
}

private struct Stacked<Content: View>: View {
    let label: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(.caption).foregroundStyle(Color.accentColor)
            content
        }
    }
}

private struct FillMenu: View {
    @Binding var rule: String

    var body: some View {
        Menu {
            Picker(tr("editor.autofill"), selection: $rule) {
                Text(tr("editor.fillDomain")).tag("")
                Text(tr("editor.fillHost")).tag("host")
                Text(tr("editor.fillNever")).tag("never")
            }
            .pickerStyle(.inline)
        } label: {
            Label(tr("editor.autofill"), systemImage: "slider.horizontal.3").labelStyle(.iconOnly)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(tr("editor.autofill"))
    }
}

private struct FillNote: View {
    let rule: String

    var body: some View {
        if rule == "host" || rule == "never" {
            Text(rule == "host" ? tr("editor.fillsHost") : tr("editor.fillsNever")).font(.caption).foregroundStyle(.secondary)
        }
    }
}

private struct Caption: View {
    @Binding var text: String
    let prompt: String

    var body: some View {
        TextField(prompt, text: $text, prompt: Text(prompt))
            .labelsHidden()
            .textFieldStyle(.plain)
            .font(.caption)
            .foregroundStyle(Color.accentColor)
    }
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
    @State private var adding = false
    @FocusState private var focused: Bool

    private var suggestions: [String] { tagSuggestions(for: text, known: known, taken: tags) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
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
                    Button {
                        adding = true
                        focused = true
                    } label: {
                        Label(tr("editor.addTag"), systemImage: "plus")
                    }
                    .buttonStyle(.plain)
                    .font(.callout)
                    .foregroundStyle(Color.accentColor)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .overlay(Capsule().strokeBorder(Color.accentColor.opacity(0.4)))
                }
            }
            if adding || !text.isEmpty {
                TextField(tr("item.tags"), text: $text, prompt: Text(tr("editor.addTagPrompt")))
                    .labelsHidden()
                    .textFieldStyle(.plain)
                    .focused($focused)
                    .onSubmit { add(text) }
                    .onChange(of: text) { _, typed in
                        guard typed.contains(",") else { return }
                        var parts = typed.split(separator: ",", omittingEmptySubsequences: false).map(String.init)
                        let rest = parts.removeLast()
                        tags = Draft.merged(tags, parts)
                        text = rest
                    }
                    .onChange(of: focused) { _, now in if !now && text.isEmpty { adding = false } }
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
