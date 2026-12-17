import OpenbaseDesktopUI
import SwiftUI
import VaultText

let tileColors: [UInt32] = [0x2F6FED, 0x7A4DE0, 0x1E9E74, 0xD9822B, 0xC2416B, 0x3B8BA5]

struct WorkspacePane: View {
    @Environment(AppModel.self) private var model
    @State private var offerTouchId = false
    @State private var offerAutoFill = false

    private var retry: some View {
        HStack(spacing: 8) {
            Button(tr("workspace.retry")) {
                if let workspace = model.account.current { model.engine.retryWorkspace(id: workspace) }
            }
            .disabled(model.screen.syncing || model.account.current == nil)
            if model.screen.syncing { ProgressView().controlSize(.small) }
        }
    }

    var body: some View {
        Group {
            switch model.screen.state {
            case .loading:
                ProgressView().controlSize(.large).frame(maxWidth: .infinity, maxHeight: .infinity)
            case .unavailable(let reason):
                ContentUnavailableView {
                    Label(tr("workspace.unavailable"), systemImage: "exclamationmark.triangle")
                } description: {
                    Text(shown(reason))
                } actions: {
                    retry
                }
            case .noProfile:
                ContentUnavailableView {
                    Label(tr("workspace.setUpFirst"), systemImage: "lock.open")
                } description: {
                    Text(tr("workspace.setUpDetail"))
                } actions: {
                    retry
                }
            case .locked, .unlocking:
                LockPane()
            case .unlocked:
                VaultsPane()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Open, the account sits at the foot of the sidebar; until then in the same corner, so
        // another workspace and signing out stay in reach of the lock screen.
        .overlay(alignment: .bottomLeading) {
            if model.screen.state != .unlocked {
                AccountButton().frame(width: 260).padding(8)
            }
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
        .alert(tr("workspace.offerTouchId"), isPresented: $offerTouchId) {
            Button(tr("workspace.useTouchId")) {
                model.engine.setQuickUnlock(enabled: true)
                hintAutoFill()
            }
            Button(tr("workspace.notNow"), role: .cancel) { hintAutoFill() }
        } message: {
            Text(tr("workspace.offerTouchIdDetail", ["workspace": model.workspaceName]))
        }
        .alert(tr("workspace.offerAutoFill"), isPresented: $offerAutoFill) {
            Button(tr("workspace.turnOn")) { AutoFillSetup.turnOn() }
            Button(tr("workspace.notNow"), role: .cancel) {}
        } message: {
            Text(tr("workspace.offerAutoFillDetail"))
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

/// You and the open workspace at the foot of the sidebar, as in Teams, Mail and Calendar. Its
/// menu, drawn as the launcher's account menu (OpenbaseDesktopUI), switches workspaces, turns
/// Touch ID on and off, opens the settings and signs out.
struct AccountButton: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openSettings) private var openSettings
    @State private var menuShown = false

    var body: some View {
        if let person = model.account.person {
            let workspaces = model.account.workspaces
            let index = workspaces.firstIndex { $0.id == model.account.current }
            AccountMenu(isPresented: $menuShown, entries: entries) {
                HStack(spacing: 9) {
                    Circle()
                        .fill(Color(rgb: tileColor(person)).gradient)
                        .frame(width: 28, height: 28)
                        .overlay(Text(initials(person)).font(.system(size: 11, weight: .semibold)).foregroundStyle(.white))
                    VStack(alignment: .leading, spacing: 1) {
                        Text(person).fontWeight(.semibold).lineLimit(1)
                        if let index {
                            HStack(spacing: 4) {
                                WorkspaceMark(name: workspaces[index].name, color: tileColors[index % tileColors.count], size: 12)
                                Text(workspaces[index].name).lineLimit(1)
                            }
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }
                    }
                    Spacer(minLength: 4)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 8)
                .frame(maxWidth: .infinity, minHeight: 44)
            }
            .help(person)
            .accessibilityLabel(tr("workspace.accountMenu", ["person": person]))
        }
    }

    private func entries() -> [MenuEntry] {
        var entries: [MenuEntry] = [.header(tr("workspace.workspaces"))]
        for (index, workspace) in model.account.workspaces.enumerated() {
            entries.append(.choice(
                workspace.name,
                chosen: workspace.id == model.account.current,
                picture: AnyView(WorkspaceMark(name: workspace.name, color: tileColors[index % tileColors.count], size: 20))
            ) { model.changeWorkspace(to: workspace.id) })
        }
        entries.append(.divider)
        // Touch ID is turned on only for an open vault, which it then unlocks; off at any time.
        let quickUnlock = model.screen.quickUnlock
        if model.screen.touchId && model.biometrics {
            let changeable = quickUnlock || model.screen.state == .unlocked
            entries.append(.choice(
                tr("lock.touchId"),
                chosen: quickUnlock,
                picture: AnyView(Image(systemName: "touchid")),
                enabled: changeable
            ) {
                model.engine.setQuickUnlock(enabled: !quickUnlock)
            })
        }
        entries.append(.item(tr("menu.settings")) { openSettings() })
        entries += [.divider, .item(tr("account.signOut"), enabled: model.canRequestSignOut) { model.requestSignOut() }]
        return entries
    }

    private func tileColor(_ person: String) -> UInt32 {
        let seed = person.lowercased().utf8.reduce(UInt32(2_166_136_261)) { ($0 ^ UInt32($1)) &* 16_777_619 }
        return tileColors[Int(seed % UInt32(tileColors.count))]
    }
}

/// The initials of a name, at most two.
func initials(_ name: String) -> String {
    let letters = name.split(separator: " ").prefix(2).compactMap(\.first).map { String($0).uppercased() }.joined()
    return letters.isEmpty ? "?" : letters
}

/// A workspace's coloured square with its initials.
struct WorkspaceMark: View {
    let name: String
    let color: UInt32
    var size: CGFloat = 12

    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(Color(rgb: color).gradient)
            .frame(width: size, height: size)
            .overlay(Text(initials(name)).font(.system(size: size * 0.45, weight: .bold)).foregroundStyle(.white))
            .accessibilityHidden(true)
    }
}
