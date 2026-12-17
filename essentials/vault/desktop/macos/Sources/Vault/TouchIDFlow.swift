import LocalAuthentication
import SwiftUI
import VaultText

private final class QuickUnlockResult: QuickUnlockCompletion {
    let deliver: @MainActor @Sendable (Bool) -> Void

    init(_ deliver: @escaping @MainActor @Sendable (Bool) -> Void) {
        self.deliver = deliver
    }

    func completed(saved: Bool) {
        DispatchQueue.main.async { self.deliver(saved) }
    }
}

extension AppModel {
    private var offer: TouchIDOffer { TouchIDOffer(preferences: UserDefaults.standard) }

    var touchIDMessage: String? {
        switch touchIDSetup.status {
        case .cancelled: tr("settings.touchIdCancelled")
        case .interrupted: tr("settings.touchIdInterrupted")
        case .unavailable: tr("settings.touchIdUnavailable")
        case .failed: tr("settings.touchIdFailed")
        case nil: nil
        }
    }

    private func availableForSetup() -> Bool {
        biometrics = LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometricsOrWatch, error: nil)
        return biometrics && engine.screen().touchId
    }

    private func current(_ request: TouchIDSetup.Target) -> Bool {
        account.current == request.workspace && engine.account().current == request.workspace
            && engine.accessIsCurrent(generation: request.generation)
    }

    // Only the completion of a manual unlock in Vault may offer setup.
    func manualCompletion(_ source: TouchIDSetup.Source) -> PromptUnlockCompletion? {
        guard let workspace = account.current else { return nil }
        let request = TouchIDSetup.Target(workspace: workspace, generation: engine.accessGeneration(), source: source, automatic: true)
        return PromptUnlockCompletion { [weak self] accepted in
            guard let self, accepted, self.current(request), self.touchIDSetup.target == nil,
                  source != .quickAccess || self.quickAccess?.visible == true,
                  self.engine.screen().state == .unlocked else { return }
            let available = self.availableForSetup()
            self.touchIDSetup.offerAfterUnlock(request, enabled: self.engine.screen().quickUnlock,
                                               available: available, offer: self.offer, now: Date())
        }
    }

    func unlockManually(password: String, from source: TouchIDSetup.Source) {
        guard let workspace = account.current, let completion = manualCompletion(source) else { return }
        engine.unlockRequest(workspace: workspace, password: password, completion: completion)
    }

    func changeTouchID(_ enabled: Bool, workspace: String, from source: TouchIDSetup.Source) {
        guard touchIDSetup.target == nil else { return }
        let request = TouchIDSetup.Target(workspace: workspace, generation: engine.accessGeneration(), source: source, automatic: false)
        let state = engine.screen().state
        guard current(request), engine.screen().quickUnlock != enabled,
              !enabled || state == .locked || state == .unlocked else {
            touchIDSetup.finish(.interrupted)
            return
        }
        let available = !enabled || availableForSetup()
        touchIDSetup.begin(request, unlocked: state == .unlocked, enabling: enabled, available: available)
        if let message = touchIDMessage, source != .settings { say(message) }
        if !enabled { saveTouchID(request); return }
        guard touchIDSetup.phase == .unlocking else { return }
        let ask = RequestAsk(
            app: workspaceName, title: tr("settings.touchIdUnlockTitle", ["workspace": workspaceName]),
            detail: tr("settings.touchIdUnlockFirst"), approve: tr("unlock"), deny: tr("cancel"), everyApp: false, unlockOnly: true
        )
        RequestPrompt.present(ask, from: nil, model: self, valid: { [weak self] in
            self?.touchIDSetup.target == request && self?.current(request) == true
        }) { [weak self] outcome, next in
            defer { next() }
            guard let self, self.touchIDSetup.target == request else { return }
            guard self.current(request) else { self.touchIDSetup.finish(.interrupted); return }
            guard case .unlocked = outcome else { self.touchIDSetup.finish(.cancelled); return }
            guard self.engine.screen().state == .unlocked else { self.touchIDSetup.finish(.interrupted); return }
            let available = self.availableForSetup()
            self.touchIDSetup.unlocked(request, available: available)
            if let message = self.touchIDMessage, source != .settings { self.say(message) }
        }
    }

    func declineTouchID(_ request: TouchIDSetup.Target, later: Bool) {
        guard touchIDSetup.target == request, touchIDSetup.phase == .confirming else { return }
        if request.automatic && current(request) { offer.record(request.workspace, remindAfter: later ? Date() : nil) }
        touchIDSetup.finish(request.automatic ? nil : .cancelled)
    }

    func acceptTouchID(_ request: TouchIDSetup.Target) {
        guard touchIDSetup.target == request, touchIDSetup.phase == .confirming else { return }
        guard current(request), engine.screen().state == .unlocked else { touchIDSetup.finish(.interrupted); return }
        let available = availableForSetup()
        touchIDSetup.confirm(request, available: available)
        if let message = touchIDMessage, request.source != .settings { say(message) }
        saveTouchID(request)
    }

    private func saveTouchID(_ request: TouchIDSetup.Target) {
        guard touchIDSetup.target == request, case let .saving(enabled) = touchIDSetup.phase else { return }
        let result = QuickUnlockResult { [weak self] success in
            guard let self, self.touchIDSetup.target == request else { return }
            guard self.current(request) else { self.touchIDSetup.finish(.interrupted); return }
            self.refresh()
            guard self.touchIDSetup.target == request else { return }
            self.touchIDSetup.saved(request, success: success, enabled: self.screen.quickUnlock)
            if let message = self.touchIDMessage { self.say(message) }
            else { self.offer.record(request.workspace) }
        }
        engine.setQuickUnlock(workspace: request.workspace, generation: request.generation, enabled: enabled, completion: result)
    }
}

struct TouchIDConfirmation: ViewModifier {
    @Environment(AppModel.self) private var model
    let source: TouchIDSetup.Source

    func body(content: Content) -> some View {
        let setup = model.touchIDSetup
        let request = setup.target?.source == source && setup.phase == .confirming ? setup.target : nil
        content.alert(tr("workspace.offerTouchId"), isPresented: Binding(
            get: { request != nil },
            set: { shown in
                guard !shown, let request else { return }
                // SwiftUI can dismiss the alert before delivering the button action.
                DispatchQueue.main.async { model.declineTouchID(request, later: true) }
            }
        ), presenting: request) { request in
            Button(tr("workspace.useTouchId")) { model.acceptTouchID(request) }
            if request.automatic {
                Button(tr("workspace.remindTouchId"), role: .cancel) { model.declineTouchID(request, later: true) }
                    .keyboardShortcut(.defaultAction)
                Button(tr("workspace.skipTouchId")) { model.declineTouchID(request, later: false) }
            } else {
                Button(tr("cancel"), role: .cancel) { model.declineTouchID(request, later: false) }
                    .keyboardShortcut(.defaultAction)
            }
        } message: { _ in
            Text(tr("workspace.offerTouchIdDetail", ["workspace": model.workspaceName]))
        }
        .onDisappear {
            guard let active = model.touchIDSetup.target, active.source == source else { return }
            if model.touchIDSetup.phase == .unlocking {
                model.touchIDSetup.finish(.cancelled)
            } else {
                model.declineTouchID(active, later: true)
            }
        }
    }
}
