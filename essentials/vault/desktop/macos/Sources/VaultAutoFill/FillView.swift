import AppKit
import SwiftUI
import VaultText

struct FillView: View {
    @ObservedObject var model: FillModel

    var body: some View {
        Group {
            switch model.stage {
            case .unlock, .working:
                UnlockSheet(model: model)
            case .picking:
                PickerSheet(model: model)
            case .creating:
                CreateSheet(model: model)
            }
        }
        .frame(minWidth: 360, idealWidth: 420, maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
}

struct UnlockSheet: View {
    @ObservedObject var model: FillModel
    @State private var password = ""
    @FocusState private var focused: Bool

    private var busy: Bool { model.stage == .working }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Image(systemName: "lock.shield.fill")
                    .font(.system(size: 26))
                    .foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.title).font(.headline)
                    Text(model.subject).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                }
                Spacer(minLength: 8)
                if model.accounts.count > 1, model.choosesWorkspace {
                    Picker(tr("fill.workspace"), selection: $model.workspace) {
                        ForEach(model.accounts, id: \.workspace) { Text($0.name).tag(Optional($0.workspace)) }
                    }
                    .labelsHidden()
                    .fixedSize()
                    .disabled(busy)
                } else if let account = model.account {
                    Text(account.name).font(.caption.weight(.medium)).lineLimit(1)
                }
            }
            if model.account != nil {
                SecureField(tr("fill.masterPassword"), text: $password)
                    .textFieldStyle(.roundedBorder)
                    .focused($focused)
                    .disabled(busy)
                    .onSubmit(unlock)
            }
            if let problem = model.problem {
                Text(shown(problem))
                    .font(.caption)
                    .foregroundStyle(.red)
                    .lineLimit(2)
            }
            HStack(spacing: 8) {
                if busy { ProgressView().controlSize(.small) }
                Spacer()
                Button(tr("cancel")) { model.cancel() }
                    .keyboardShortcut(.cancelAction)
                if model.account?.touchId == true {
                    Button { model.unlockWithTouchId() } label: {
                        Label("Touch ID", systemImage: "touchid")
                    }
                    .disabled(busy)
                }
                if model.canUseSecurityKey {
                    Button { model.unlockWithSecurityKey() } label: {
                        Label(tr("securityKey.unlock"), systemImage: "key")
                    }
                    .disabled(busy)
                }
                if model.account != nil {
                    Button(tr("unlock"), action: unlock)
                        .keyboardShortcut(.defaultAction)
                        .disabled(password.isEmpty || busy)
                }
            }
        }
        .padding(16)
        .onAppear { focused = true }
        .onChange(of: model.workspace) { _, _ in password = "" }
    }

    private func unlock() {
        guard !password.isEmpty, !busy else { return }
        model.unlockWithPassword(password)
        password = ""
    }
}

struct PickerSheet: View {
    @ObservedObject var model: FillModel
    @FocusState private var searching: Bool

    private var suggested: [FillRow] { model.rows.filter(\.matched) }
    private var others: [FillRow] { model.rows.filter { !$0.matched } }
    private var signsIn: Bool {
        if case .passkeyList = model.request { return true }
        return false
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                if model.accounts.count > 1, model.choosesWorkspace {
                    Picker(tr("fill.workspace"), selection: Binding(
                        get: { model.workspace }, set: model.switchPickerWorkspace
                    )) {
                        ForEach(model.accounts, id: \.workspace) { Text($0.name).tag(Optional($0.workspace)) }
                    }
                }
                TextField(tr("fill.search"), text: $model.query)
                    .textFieldStyle(.roundedBorder)
                    .focused($searching)
                    .onSubmit { model.fill() }
            }
            .padding(12)
            Divider()
            if model.rows.isEmpty && model.passkeys.isEmpty {
                ContentUnavailableView(
                    model.query.isEmpty ? (signsIn ? tr("fill.noPasskeys") : tr("fill.noLogins")) : tr("fill.noMatches"),
                    systemImage: "magnifyingglass",
                    description: Text(model.want == .code ? tr("fill.noCodes") : signsIn ? tr("fill.noPasskeyForSite") : tr("fill.searchHint"))
                )
                .frame(minHeight: 80, maxHeight: .infinity)
            } else {
                List(selection: $model.chosen) {
                    if !model.passkeys.isEmpty {
                        Section(tr("fill.passkeys")) { passkeyRows(model.passkeys) }
                    }
                    if !suggested.isEmpty {
                        Section(tr("fill.suggested")) { rows(suggested) }
                    }
                    if !others.isEmpty {
                        Section(suggested.isEmpty ? tr("fill.logins") : tr("fill.otherLogins")) { rows(others) }
                    }
                }
                .listStyle(.inset)
                .contextMenu(forSelectionType: String.self, menu: { _ in }, primaryAction: { ids in model.fill(ids.first) })
                .frame(minHeight: 80, maxHeight: .infinity)
            }
            Divider()
            HStack {
                Button(tr("cancel")) { model.cancel() }
                    .keyboardShortcut(.cancelAction)
                Spacer()
                Button(model.chosen?.hasPrefix("passkey:") == true ? tr("fill.signIn") : tr("fill.fill")) { model.fill() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.chosen == nil)
            }
            .padding(12)
        }
        .onAppear { searching = true }
    }

    private func passkeyRows(_ rows: [PasskeyRow]) -> some View {
        ForEach(rows, id: \.credentialId) { row in
            VStack(alignment: .leading, spacing: 2) {
                Label(row.userName.isEmpty ? shown(row.title) : row.userName, systemImage: "person.badge.key").lineLimit(1)
                Text([shown(row.title), shown(row.vaultName), row.pending ? tr("fill.notSynced") : ""].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .tag(FillModel.tag(row))
        }
    }

    private func rows(_ rows: [FillRow]) -> some View {
        ForEach(rows, id: \.record) { row in
            VStack(alignment: .leading, spacing: 2) {
                Text(shown(row.title)).lineLimit(1)
                Text([row.username, row.host].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .tag(row.record)
        }
    }
}

struct CreateSheet: View {
    @ObservedObject var model: FillModel

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "person.badge.key.fill")
                    .font(.system(size: 26))
                    .foregroundStyle(.tint)
                VStack(alignment: .leading, spacing: 2) {
                    Text(tr("fill.savePasskey")).font(.headline)
                    Text(model.subject).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                }
            }
            if !model.targets.vaults.isEmpty {
                Form {
                    Picker(tr("vault"), selection: $model.vault) {
                        ForEach(model.targets.vaults, id: \.id) { Text(shown($0.name)).tag(Optional($0.id)) }
                    }
                    Picker(tr("fill.saveIn"), selection: $model.login) {
                        Text(tr("fill.newLogin")).tag(String?.none)
                        ForEach(model.vaultLogins, id: \.item) { login in
                            Text([shown(login.title), login.username].filter { !$0.isEmpty }.joined(separator: " · ")).tag(Optional(login.item))
                        }
                    }
                }
                .formStyle(.columns)
            }
            if model.replacing {
                Text(tr("fill.replaceWarning"))
                    .font(.caption)
                    .foregroundStyle(.orange)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let vault = model.chosenVault, !vault.personal {
                Text(tr("fill.everyoneCanSignIn", ["vault": shown(vault.name)]))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let vault = model.chosenVault {
                Text(tr("fill.savedLater", ["vault": shown(vault.name)]))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let problem = model.problem {
                Text(shown(problem)).font(.caption).foregroundStyle(.red).lineLimit(2)
            }
            HStack {
                Spacer()
                Button(tr("cancel")) { model.cancel() }
                    .keyboardShortcut(.cancelAction)
                Button(model.replacing ? tr("fill.replacePasskey") : tr("fill.savePasskeyButton")) { model.create() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.vault == nil)
            }
        }
        .padding(16)
    }
}
