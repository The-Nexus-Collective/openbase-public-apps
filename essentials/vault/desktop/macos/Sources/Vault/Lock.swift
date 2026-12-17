import AppKit
import SwiftUI
import VaultText

struct LockPane: View {
    @Environment(AppModel.self) private var model
    @State private var password = ""
    @FocusState private var focused: Bool
    @State private var prompted = false

    private var busy: Bool { model.screen.state == .unlocking || model.hardwareKeyPending }

    var body: some View {
        VStack(spacing: 16) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 96, height: 96)
                .accessibilityHidden(true)
            Text(model.workspaceName)
                .font(.title.weight(.semibold))
            Text(tr("lock.prompt"))
                .foregroundStyle(.secondary)
            SecureField(tr("lock.masterPassword"), text: $password)
                .textFieldStyle(.roundedBorder)
                .controlSize(.large)
                .frame(width: 320)
                .focused($focused)
                .disabled(busy)
                .onSubmit(unlock)
            if let problem = model.screen.problem {
                Text(shown(problem))
                    .font(.callout)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
            }
            HStack(spacing: 12) {
                if busy { ProgressView().controlSize(.small) }
                Button(tr("unlock"), action: unlock)
                    .controlSize(.large)
                    .buttonStyle(.borderedProminent)
                    .keyboardShortcut(.defaultAction)
                    .disabled(password.isEmpty || busy)
            }
            if model.screen.touchId && model.screen.quickUnlock, let due = model.screen.passwordDue {
                Text(due == .restarted ? tr("lock.dueRestarted") : tr("lock.dueExpired"))
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
            }
            if model.screen.touchId && model.screen.quickUnlock && model.screen.passwordDue == nil {
                Button { model.engine.quickUnlock() } label: {
                    Label(tr("lock.touchId"), systemImage: "touchid")
                }
                .controlSize(.large)
                .disabled(busy)
            }
            if model.canUnlockWithSecurityKey {
                Button { model.unlockWithHardwareKey(completion: model.manualCompletion(.workspace)) } label: {
                    Label(tr("securityKey.unlock"), systemImage: "key")
                }
                .controlSize(.large)
                .disabled(busy)
            }
        }
        .padding(48)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear {
            focused = true
            promptTouchId()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in promptTouchId() }
        .onChange(of: model.account.current) {
            prompted = false
            promptTouchId()
        }
    }

    private func promptTouchId() {
        guard RequestPrompt.shown == nil, model.allowsAutomaticTouchId, !prompted, NSApp.isActive, model.biometrics, model.screen.touchId, model.screen.quickUnlock, model.screen.passwordDue == nil, model.screen.state == .locked else { return }
        prompted = true
        model.engine.quickUnlock()
    }

    private func unlock() {
        guard !password.isEmpty, !busy else { return }
        model.unlockManually(password: password, from: .workspace)
        password = ""
    }
}
