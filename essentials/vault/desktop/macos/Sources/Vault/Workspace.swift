import SwiftUI

private let tileColors: [UInt32] = [0x2F6FED, 0x7A4DE0, 0x1E9E74, 0xD9822B, 0xC2416B, 0x3B8BA5]

struct WorkspacePane: View {
    @Environment(AppModel.self) private var model
    @State private var offerTouchId = false
    @State private var offerAutoFill = false

    var body: some View {
        HStack(spacing: 0) {
            RailPane()
            Divider()
            Group {
                switch model.screen.state {
                case .loading:
                    ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity)
                case .unavailable(let reason):
                    ContentUnavailableView("Vault isn't available here", systemImage: "exclamationmark.triangle", description: Text(reason))
                case .noProfile:
                    ContentUnavailableView(
                        "Set up Vault first",
                        systemImage: "lock.open",
                        description: Text("Open Vault in the browser to choose your master password, then come back.")
                    )
                case .locked, .unlocking:
                    LockPane()
                case .unlocked:
                    VaultsPane()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .onChange(of: model.screen.state) { _, state in
            guard state == .unlocked else { return }
            guard model.biometrics, model.screen.touchId, !model.screen.quickUnlock, let workspace = model.account.current else {
                hintAutoFill()
                return
            }
            let key = "touchIdOffered.\(workspace)"
            guard !UserDefaults.standard.bool(forKey: key) else {
                hintAutoFill()
                return
            }
            UserDefaults.standard.set(true, forKey: key)
            offerTouchId = true
        }
        .alert("Unlock with Touch ID?", isPresented: $offerTouchId) {
            Button("Use Touch ID") {
                model.engine.setQuickUnlock(enabled: true)
                hintAutoFill()
            }
            Button("Not Now", role: .cancel) { hintAutoFill() }
        } message: {
            Text("Unlock \(model.workspaceName) with your fingerprint instead of your master password. You can change this later in your account menu.")
        }
        .alert("Fill passwords with Vault?", isPresented: $offerAutoFill) {
            Button("Turn On…") { AutoFillSetup.turnOn() }
            Button("Not Now", role: .cancel) {}
        } message: {
            Text("Turn on Vault in System Settings › General › AutoFill & Passwords to fill your logins and one-time codes in Safari and apps. You can find this later in Vault's Settings.")
        }
    }
}

extension WorkspacePane {
    fileprivate func hintAutoFill() {
        guard AutoFillSetup.available, Preferences.fillsPasswords, !UserDefaults.standard.bool(forKey: Preferences.autoFillHint) else { return }
        Task { @MainActor in
            guard !(await AutoFillSetup.enabled()) else { return }
            UserDefaults.standard.set(true, forKey: Preferences.autoFillHint)
            try? await Task.sleep(for: .milliseconds(400))
            offerAutoFill = true
        }
    }
}

struct RailPane: View {
    @Environment(AppModel.self) private var model
    @State private var accountShown = false

    var body: some View {
        VStack(spacing: 10) {
            ForEach(Array(model.account.workspaces.enumerated()), id: \.element.id) { index, workspace in
                WorkspaceTile(name: workspace.name, color: tileColors[index % tileColors.count], selected: workspace.id == model.account.current)
                    .onTapGesture { model.engine.selectWorkspace(id: workspace.id) }
                    .toolTip(workspace.name)
            }
            Spacer()
            if let person = model.account.person {
                Button { accountShown = true } label: {
                    Image(systemName: "person.crop.circle.fill")
                        .font(.system(size: 26))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .toolTip(person)
                .popover(isPresented: $accountShown, arrowEdge: .trailing) {
                    AccountPopover(person: person) { accountShown = false }
                }
            }
        }
        .padding(.vertical, 12)
        .frame(width: 64)
    }
}

struct AccountPopover: View {
    @Environment(AppModel.self) private var model
    let person: String
    let done: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(person).font(.headline)
                Text(model.workspaceName).font(.caption).foregroundStyle(.secondary)
            }
            if model.screen.touchId && model.biometrics {
                Divider()
                Toggle("Unlock with Touch ID", isOn: Binding(
                    get: { model.screen.quickUnlock },
                    set: { model.engine.setQuickUnlock(enabled: $0) }
                ))
                .disabled(!model.screen.quickUnlock && model.screen.state != .unlocked)
            }
            Divider()
            Button("Sign out") {
                done()
                model.engine.signOut()
            }
            .buttonStyle(.link)
        }
        .padding(16)
        .frame(minWidth: 240, alignment: .leading)
    }
}

struct WorkspaceTile: View {
    let name: String
    let color: UInt32
    let selected: Bool

    private var initials: String {
        String(name.split(separator: " ").prefix(2).compactMap(\.first)).uppercased()
    }

    var body: some View {
        RoundedRectangle(cornerRadius: selected ? 12 : 14, style: .continuous)
            .fill(Color(rgb: color).gradient)
            .frame(width: 40, height: 40)
            .overlay(Text(initials).font(.system(size: 15, weight: .bold)).foregroundStyle(.white))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(Color.primary.opacity(selected ? 0.85 : 0), lineWidth: 2)
                    .padding(-4)
            )
            .frame(width: 48, height: 48)
            .contentShape(Rectangle())
            .animation(.snappy(duration: 0.18), value: selected)
    }
}
