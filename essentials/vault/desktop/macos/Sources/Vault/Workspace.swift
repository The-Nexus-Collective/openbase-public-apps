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
        HStack(spacing: 0) {
            RailPane()
            Divider()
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

struct RailPane: View {
    @Environment(AppModel.self) private var model
    @State private var accountShown = false

    var body: some View {
        VStack(spacing: 10) {
            ForEach(Array(model.account.workspaces.enumerated()), id: \.element.id) { index, workspace in
                let selected = workspace.id == model.account.current
                Button {
                    model.changeWorkspace(to: workspace.id)
                } label: {
                    WorkspaceTile(name: workspace.name, color: tileColors[index % tileColors.count], selected: selected)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(workspace.name)
                .accessibilityAddTraits(selected ? .isSelected : [])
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
                .accessibilityLabel(tr("workspace.accountMenu", ["person": person]))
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
                Toggle(tr("lock.touchId"), isOn: Binding(
                    get: { model.screen.quickUnlock },
                    set: { model.engine.setQuickUnlock(enabled: $0) }
                ))
                .disabled(!model.screen.quickUnlock && model.screen.state != .unlocked)
            }
            Divider()
            Button(tr("account.signOut")) {
                done()
                model.requestSignOut()
            }
            .buttonStyle(.link)
            .disabled(!model.canRequestSignOut)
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
