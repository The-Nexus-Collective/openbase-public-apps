import AppKit
import SwiftUI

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
            Text("Enter your master password to unlock your vaults.")
                .foregroundStyle(.secondary)
            SecureField("Master password", text: $password)
                .textFieldStyle(.roundedBorder)
                .frame(width: 280)
                .focused($focused)
                .disabled(busy)
                .onSubmit(unlock)
            if let problem = model.screen.problem {
                Text(problem)
                    .font(.callout)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: 360)
            }
            HStack(spacing: 12) {
                if busy { ProgressView().controlSize(.small) }
                Button("Unlock", action: unlock)
                    .keyboardShortcut(.defaultAction)
                    .disabled(password.isEmpty || busy)
            }
            if model.screen.touchId && model.screen.quickUnlock {
                Button { model.engine.quickUnlock() } label: {
                    Label("Unlock with Touch ID", systemImage: "touchid")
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
        guard !prompted, NSApp.isActive, model.biometrics, model.screen.touchId, model.screen.quickUnlock, model.screen.state == .locked else { return }
        prompted = true
        model.engine.quickUnlock()
    }

    private func unlock() {
        guard !password.isEmpty, !busy else { return }
        model.engine.unlock(password: password)
        password = ""
    }
}
