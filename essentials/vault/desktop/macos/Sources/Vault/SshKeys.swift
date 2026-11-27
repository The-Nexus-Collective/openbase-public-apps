import AppKit
import Darwin
import SwiftUI
import VaultText

enum SshKeys {
    static let itemType = "SSH Key"
    static let privateKey = "private_key"
    static let publicKey = "public_key"
    static let derived: Set<String> = ["public_key", "fingerprint", "key_type"]
    static let kinds: [SshKeyKind] = [.ed25519, .rsa2048, .rsa3072, .rsa4096]
    private static let maxFileBytes = 64 * 1024

    static func name(_ kind: SshKeyKind) -> String {
        switch kind {
        case .ed25519: "Ed25519"
        case .rsa2048: tr("sshKey.rsaBits", ["bits": "2048"])
        case .rsa3072: tr("sshKey.rsaBits", ["bits": "3072"])
        case .rsa4096: tr("sshKey.rsaBits", ["bits": "4096"])
        }
    }

    static func message(_ error: SshKeyError) -> String {
        switch error {
        case .NeedsPassphrase: tr("sshKey.needsPassphrase")
        case .WrongPassphrase: tr("sshKey.wrongPassphrase")
        case .Unsupported: tr("sshKey.unsupported")
        case .Invalid: tr("sshKey.invalid")
        }
    }

    private static func attempt(_ body: () throws -> SshKeyView) -> Result<SshKeyView, SshKeyError> {
        do {
            return .success(try body())
        } catch let error as SshKeyError {
            return .failure(error)
        } catch {
            return .failure(.Invalid)
        }
    }

    static func inspect(_ text: String) -> Result<SshKeyView, SshKeyError> {
        attempt { try sshInspectKey(privateKey: text, passphrase: nil) }
    }

    static func unlock(_ text: String, passphrase: String) async -> Result<SshKeyView, SshKeyError> {
        await Task.detached { attempt { try sshInspectKey(privateKey: text, passphrase: passphrase) } }.value
    }

    static func generate(_ kind: SshKeyKind) async -> Result<SshKeyView, SshKeyError> {
        await Task.detached { attempt { try sshGenerateKey(kind: kind) } }.value
    }

    static func export(_ key: String, _ format: SshKeyFormat, passphrase: String?) async -> String? {
        await Task.detached { try? sshExportKey(privateKey: key, format: format, passphrase: passphrase) }.value
    }

    static func value(_ id: String, in draft: Draft) -> String? {
        draft.sections.lazy.flatMap(\.fields).first { $0.id == id }?.value
    }

    static func setting(_ values: [String: String], in draft: Draft) -> Draft {
        var draft = draft
        for s in draft.sections.indices {
            for f in draft.sections[s].fields.indices {
                if let value = values[draft.sections[s].fields[f].id] { draft.sections[s].fields[f].value = value }
            }
        }
        return draft
    }

    static func filled(_ draft: Draft, with view: SshKeyView?) -> Draft {
        guard let view else { return setting(Dictionary(uniqueKeysWithValues: derived.map { ($0, "") }), in: draft) }
        return setting([privateKey: view.privateKey, publicKey: view.publicKey, "fingerprint": view.fingerprint, "key_type": view.keyType], in: draft)
    }

    static func publicKey(of item: ItemView) -> String? {
        guard item.itemType == itemType else { return nil }
        let key = item.sections.lazy.flatMap(\.fields).first { $0.id == publicKey }?.value?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return key.isEmpty ? nil : key
    }

    static func fileName(_ title: String) -> String {
        title.components(separatedBy: CharacterSet(charactersIn: "/:")).joined(separator: "-").trimmingCharacters(in: .whitespaces)
    }

    static func read(_ url: URL) -> String? {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size <= maxFileBytes, let data = try? Data(contentsOf: url) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    @MainActor
    static func save(_ text: String, name: String, secret: Bool) -> Bool? {
        let panel = NSSavePanel()
        panel.title = secret ? tr("sshKey.savePrivateTitle") : tr("sshKey.savePublicTitle")
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { return nil }
        guard secret else { return (try? Data(text.utf8).write(to: url)) != nil }
        let fd = open(url.path, O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, mode_t(0o600))
        guard fd >= 0 else { return false }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        guard fchmod(fd, 0o600) == 0 else { return false }
        do {
            try handle.write(contentsOf: Data(text.utf8))
            try handle.close()
            return true
        } catch {
            return false
        }
    }
}

private struct LockedKey: Identifiable {
    let id = UUID()
    let text: String
    let previous: String
}

struct SshKeyControls: View {
    @Binding var draft: Draft
    @State private var generating = false
    @State private var problem: String?
    @State private var locked: LockedKey?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Menu(tr("sshKey.generate")) {
                    ForEach(SshKeys.kinds, id: \.self) { kind in
                        Button(SshKeys.name(kind)) { generate(kind) }
                    }
                } primaryAction: {
                    generate(.ed25519)
                }
                .fixedSize()
                Button(tr("sshKey.importFile")) { importFile() }
                Button(tr("sshKey.paste")) { paste() }
                if generating { ProgressView().controlSize(.small) }
            }
            .disabled(generating)
            if let problem {
                Text(problem).font(.caption).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
            }
        }
        .dropDestination(for: URL.self) { urls, _ in
            guard let url = urls.first else { return false }
            load(url)
            return true
        }
        .onChange(of: SshKeys.value(SshKeys.privateKey, in: draft) ?? "") { old, new in changed(from: old, to: new) }
        .sheet(item: $locked) { key in
            SshPassphraseSheet(title: tr("sshKey.passphraseTitle"), message: tr("sshKey.passphraseMessage"), action: tr("sshKey.unlockKey"), confirming: false) { passphrase in
                switch await SshKeys.unlock(key.text, passphrase: passphrase) {
                case .success(let view):
                    locked = nil
                    draft = SshKeys.filled(draft, with: view)
                    return nil
                case .failure(.WrongPassphrase), .failure(.NeedsPassphrase):
                    return tr("sshKey.wrongPassphrase")
                case .failure(let error):
                    locked = nil
                    draft = SshKeys.filled(draft, with: nil)
                    problem = SshKeys.message(error)
                    return nil
                }
            } cancel: {
                locked = nil
                setKey(key.previous)
            }
        }
    }

    private func setKey(_ text: String) {
        draft = SshKeys.setting([SshKeys.privateKey: text], in: draft)
    }

    private func changed(from old: String, to new: String) {
        problem = nil
        guard !new.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            draft = SshKeys.filled(draft, with: nil)
            return
        }
        switch SshKeys.inspect(new) {
        case .success(let view):
            draft = SshKeys.filled(draft, with: view)
        case .failure(.NeedsPassphrase):
            locked = LockedKey(text: new, previous: old)
        case .failure(let error):
            draft = SshKeys.filled(draft, with: nil)
            problem = SshKeys.message(error)
        }
    }

    private func generate(_ kind: SshKeyKind) {
        generating = true
        problem = nil
        Task { @MainActor in
            let result = await SshKeys.generate(kind)
            generating = false
            switch result {
            case .success(let view): draft = SshKeys.filled(draft, with: view)
            case .failure(let error): problem = SshKeys.message(error)
            }
        }
    }

    private func importFile() {
        let panel = NSOpenPanel()
        panel.title = tr("sshKey.importTitle")
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.showsHiddenFiles = true
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".ssh", isDirectory: true)
        guard panel.runModal() == .OK, let url = panel.url else { return }
        load(url)
    }

    private func load(_ url: URL) {
        guard let text = SshKeys.read(url) else {
            problem = tr("sshKey.unreadable")
            return
        }
        setKey(text)
    }

    private func paste() {
        guard let text = NSPasteboard.general.string(forType: .string), !text.isEmpty else {
            problem = tr("sshKey.invalid")
            return
        }
        setKey(text)
    }
}

struct SshPassphraseSheet: View {
    let title: String
    let message: String
    let action: String
    let confirming: Bool
    let submit: (String) async -> String?
    let cancel: () -> Void
    @State private var passphrase = ""
    @State private var again = ""
    @State private var busy = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    private var ready: Bool { !passphrase.isEmpty && (!confirming || !again.isEmpty) && !busy }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title).font(.title2.weight(.bold))
            Text(message).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            SecureField(tr("sshKey.passphrase"), text: $passphrase)
                .focused($focused)
                .onSubmit(run)
            if confirming {
                SecureField(tr("sshKey.passphraseAgain"), text: $again)
                    .onSubmit(run)
            }
            if let problem {
                Text(problem).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                if busy { ProgressView().controlSize(.small) }
                Button(tr("cancel"), action: cancel)
                    .keyboardShortcut(.cancelAction)
                Button(action, action: run)
                    .keyboardShortcut(.defaultAction)
                    .disabled(!ready)
            }
        }
        .disabled(busy)
        .padding(24)
        .frame(width: 440)
        .onAppear { focused = true }
    }

    private func run() {
        guard ready else { return }
        guard !confirming || passphrase == again else {
            problem = tr("sshKey.passphraseMismatch")
            return
        }
        busy = true
        problem = nil
        let typed = passphrase
        Task { @MainActor in
            problem = await submit(typed)
            busy = false
            if problem != nil {
                passphrase = ""
                focused = true
            }
        }
    }
}

struct SshKeyExportMenu: View {
    @Environment(AppModel.self) private var model
    let field: Field
    let item: ItemView
    var host: ItemHost = .main
    @State private var encrypting = false

    var body: some View {
        Menu {
            Menu(tr("sshKey.copyUnencrypted")) {
                formats { format in exported(format, passphrase: nil) { model.copied($0) } }
            }
            Menu(tr("sshKey.saveUnencrypted")) {
                formats { format in exported(format, passphrase: nil) { save($0, format) } }
            }
            Button(tr("sshKey.saveEncrypted")) { encrypting = true }
        } label: {
            Label(tr("sshKey.export"), systemImage: "square.and.arrow.up").labelStyle(.iconOnly)
        }
        .menuStyle(.borderlessButton)
        .menuIndicator(.hidden)
        .fixedSize()
        .help(tr("sshKey.export"))
        .sheet(isPresented: $encrypting) {
            SshPassphraseSheet(title: tr("sshKey.encryptTitle"), message: tr("sshKey.encryptMessage"), action: tr("sshKey.saveEncryptedAction"), confirming: true) { passphrase in
                encrypting = false
                exported(.openSsh, passphrase: passphrase) { save($0, .openSsh) }
                return nil
            } cancel: {
                encrypting = false
            }
        }
    }

    @ViewBuilder
    private func formats(_ pick: @escaping (SshKeyFormat) -> Void) -> some View {
        Button { pick(.openSsh) } label: { Text(verbatim: "OpenSSH") }
        Button { pick(.pkcs8) } label: { Text(verbatim: "PKCS#8") }
    }

    private func exported(_ format: SshKeyFormat, passphrase: String?, use: @escaping (String) -> Void) {
        model.withSecret(field, of: item, in: host) { key in
            Task { @MainActor in
                guard let text = await SshKeys.export(key, format, passphrase: passphrase) else {
                    model.say(tr("sshKey.exportFailed"))
                    return
                }
                use(text)
            }
        }
    }

    private func save(_ text: String, _ format: SshKeyFormat) {
        let name = SshKeys.fileName(shown(item.title)) + (format == .pkcs8 ? ".pem" : "")
        switch SshKeys.save(text, name: name, secret: true) {
        case nil: break
        case false?: model.say(tr("sshKey.saveFailed"))
        case true?: model.say(tr("sshKey.saved"))
        }
    }
}

struct SshPublicKeySave: View {
    @Environment(AppModel.self) private var model
    let title: String
    let publicKey: String

    var body: some View {
        IconButton(symbol: "square.and.arrow.down", label: tr("sshKey.savePublicKey")) {
            let line = publicKey.trimmingCharacters(in: .whitespacesAndNewlines) + "\n"
            switch SshKeys.save(line, name: SshKeys.fileName(title) + ".pub", secret: false) {
            case nil: break
            case false?: model.say(tr("sshKey.saveFailed"))
            case true?: model.say(tr("sshKey.saved"))
            }
        }
        .help(tr("sshKey.savePublicKey"))
    }
}

enum CommitSigning {
    static var program: String {
        Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/vault-ssh-sign").path
    }

    static func settings(publicKey: String) -> [(String, String)] {
        [("user.signingkey", publicKey), ("gpg.format", "ssh"), ("gpg.ssh.program", program), ("commit.gpgsign", "true")]
    }

    static func snippet(publicKey: String) -> String {
        "[user]\n  signingkey = \(publicKey)\n[gpg]\n  format = ssh\n[gpg \"ssh\"]\n  program = \"\(program)\"\n[commit]\n  gpgsign = true\n"
    }

    static func configure(publicKey: String) async -> Bool {
        let settings = settings(publicKey: publicKey)
        return await Task.detached {
            settings.allSatisfy { key, value in
                let git = Process()
                git.executableURL = URL(fileURLWithPath: "/usr/bin/git")
                git.arguments = ["config", "--global", key, value]
                git.standardInput = FileHandle.nullDevice
                git.standardOutput = FileHandle.nullDevice
                git.standardError = FileHandle.nullDevice
                do {
                    try git.run()
                } catch {
                    return false
                }
                git.waitUntilExit()
                return git.terminationStatus == 0
            }
        }.value
    }
}

struct CommitSigningSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let publicKey: String
    @State private var busy = false
    @State private var edited: Bool?

    private var snippet: String { CommitSigning.snippet(publicKey: publicKey) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(tr("signing.title")).font(.title2.weight(.bold))
            Text(tr("signing.message")).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            ScrollView(.horizontal) {
                Text(snippet).font(.callout.monospaced()).textSelection(.enabled).padding(10)
            }
            .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 6))
            Label(tr("signing.hint"), systemImage: "info.circle")
                .font(.callout)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            if let edited {
                Label(edited ? tr("signing.done") : tr("signing.failed"), systemImage: edited ? "checkmark.circle" : "exclamationmark.triangle")
                    .foregroundStyle(edited ? .green : .red)
                    .fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Button(tr("signing.copySnippet")) {
                    let board = NSPasteboard.general
                    board.clearContents()
                    board.setString(snippet, forType: .string)
                    model.say(tr("notice.copied"))
                }
                Spacer()
                if busy { ProgressView().controlSize(.small) }
                Button(tr("done")) { dismiss() }
                    .keyboardShortcut(.cancelAction)
                Button(tr("signing.editAutomatically")) {
                    busy = true
                    edited = nil
                    Task { @MainActor in
                        edited = await CommitSigning.configure(publicKey: publicKey)
                        busy = false
                    }
                }
                .keyboardShortcut(.defaultAction)
                .disabled(busy)
            }
        }
        .padding(24)
        .frame(width: 600)
    }
}
