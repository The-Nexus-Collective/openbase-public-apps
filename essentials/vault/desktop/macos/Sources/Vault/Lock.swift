import AppKit
import SwiftUI
import VaultText

struct LockPane: View {
    @Environment(AppModel.self) private var model
    @State private var password = ""
    @FocusState private var focused: Bool
    @State private var prompted = false

    private var busy: Bool { model.screen.state == .unlocking }

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "lock.fill")
                .font(.system(size: 44))
                .foregroundStyle(.secondary)
            Text(model.workspaceName)
                .font(.title2.weight(.semibold))
            Text(tr("lock.prompt"))
                .foregroundStyle(.secondary)
            SecureField(tr("lock.masterPassword"), text: $password)
                .textFieldStyle(.roundedBorder)
                .frame(width: 280)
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
        guard !prompted, NSApp.isActive, model.biometrics, model.screen.touchId, model.screen.quickUnlock, model.screen.passwordDue == nil, model.screen.state == .locked else { return }
        prompted = true
        model.engine.quickUnlock()
    }

    private func unlock() {
        guard !password.isEmpty, !busy else { return }
        model.engine.unlock(password: password)
        password = ""
    }
}
