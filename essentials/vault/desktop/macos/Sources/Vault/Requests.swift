import AppKit
import Observation
import SwiftUI
import VaultText

enum RequestOutcome: Sendable {
    case denied
    case approved(everyApp: Bool)
    case unlocked
}

struct RequestAsk {
    let app: String
    let title: String
    let detail: String
    let approve: String
    let deny: String
    let everyApp: Bool
    var unlockOnly = false
}

private final class PromptUnlockCompletion: RequestUnlockCompletion, Sendable {
    let delivery: @MainActor @Sendable (Bool) -> Void

    init(delivery: @escaping @MainActor @Sendable (Bool) -> Void) {
        self.delivery = delivery
    }

    func completed(unlocked: Bool) {
        DispatchQueue.main.async { self.delivery(unlocked) }
    }
}

@Observable
@MainActor
final class RequestPrompt: NSObject, NSWindowDelegate {
    private(set) static var shown: RequestPrompt?
    private(set) static var waiting: RequestPrompt?
    private static var queue = RequestQueue<RequestPrompt>()
    private static var active: RequestPrompt?
    typealias Advance = @MainActor @Sendable () -> Void
    typealias Completion = (RequestOutcome, @escaping Advance) -> Void

    let ask: RequestAsk
    var everyApp = false
    var password = ""
    private(set) var unlocking = false
    @ObservationIgnored private let workspace: String?
    @ObservationIgnored private let generation: UInt64
    @ObservationIgnored private let model: AppModel
    @ObservationIgnored private var panel: NSPanel?
    @ObservationIgnored private var done: Completion?
    @ObservationIgnored private var bundle: String?
    @ObservationIgnored private var watcher: NSObjectProtocol?
    @ObservationIgnored private var validityTimer: Timer?
    @ObservationIgnored private let requestStillValid: (@Sendable () -> Bool)?

    private init(ask: RequestAsk, model: AppModel, valid: (@Sendable () -> Bool)?, done: @escaping Completion) {
        self.ask = ask
        self.model = model
        self.workspace = model.account.current
        self.generation = model.engine.accessGeneration()
        self.requestStillValid = valid
        self.done = done
    }

    static func present(_ ask: RequestAsk, from bundle: String?, model: AppModel,
                        valid: (@Sendable () -> Bool)? = nil, done: @escaping Completion) {
        let prompt = RequestPrompt(ask: ask, model: model, valid: valid, done: done)
        prompt.bundle = bundle
        guard queue.enqueue(prompt) else { prompt.finish(.denied); return }
        advance()
    }

    private static func advance() {
        guard let prompt = queue.take() else { return }
        active = prompt
        prompt.stateChanged()
        guard active === prompt else { return }
        if prompt.requestStillValid != nil {
            prompt.validityTimer = Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak prompt] _ in
                MainActor.assumeIsolated { prompt?.stateChanged() }
            }
        }
        guard prompt.inFront else {
            waiting = prompt
            prompt.model.requestWaiting = prompt.ask.app
            prompt.watcher = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { if prompt.inFront { prompt.show() } }
            }
            return
        }
        prompt.show()
    }

    static func showWaiting() {
        waiting?.show()
    }

    static func denyPending() {
        let pending = queue.drain()
        for prompt in pending { prompt.finish(.denied) }
        active?.finish(.denied)
    }

    private var stillCurrent: Bool {
        (requestStillValid?() ?? true) && workspace == model.account.current
            && model.engine.accessIsCurrent(generation: generation)
    }

    private var inFront: Bool {
        guard let bundle, bundle != Bundle.main.bundlePath else { return true }
        let front = NSWorkspace.shared.frontmostApplication
        return front?.bundleURL?.resolvingSymlinksInPath().path == URL(fileURLWithPath: bundle).resolvingSymlinksInPath().path
            || front?.processIdentifier == getpid()
    }

    private func show() {
        guard Self.active === self, done != nil, panel == nil else { return }
        stateChanged()
        guard done != nil else { return }
        stopWaiting()
        let panel = QuickPanel(
            contentRect: NSRect(x: 0, y: 0, width: 420, height: 220),
            styleMask: [.nonactivatingPanel, .titled, .fullSizeContentView],
            backing: .buffered,
            defer: true
        )
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isMovableByWindowBackground = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        for button in [NSWindow.ButtonType.miniaturizeButton, .zoomButton] {
            panel.standardWindowButton(button)?.isHidden = true
        }
        panel.delegate = self
        let host = NSHostingView(rootView: RequestView().environment(model).environment(self))
        panel.contentView = host
        panel.setContentSize(host.fittingSize)
        panel.center()
        self.panel = panel
        Self.shown = self
        panel.makeKeyAndOrderFront(nil)
    }

    private func stopWaiting() {
        if let watcher { NSWorkspace.shared.notificationCenter.removeObserver(watcher) }
        watcher = nil
        if Self.waiting === self {
            Self.waiting = nil
            model.requestWaiting = nil
        }
    }

    var locked: Bool { model.screen.state != .unlocked }

    var offersTouchId: Bool { model.biometrics && model.screen.touchId && model.screen.quickUnlock && model.screen.passwordDue == nil }

    func unlock() {
        guard !password.isEmpty, startUnlock(password: password) else { return }
        password = ""
    }

    func touchId(automatically: Bool = false) {
        guard offersTouchId, !automatically || model.allowsAutomaticTouchId else { return }
        _ = startUnlock(password: nil)
    }

    func securityKey() {
        guard model.canUnlockWithSecurityKey else { return }
        _ = startUnlock(password: nil, hardware: true)
    }

    private func startUnlock(password: String?, hardware: Bool = false) -> Bool {
        guard done != nil, stillCurrent, !unlocking, model.screen.state == .locked,
              let workspace, workspace == model.account.current else { return false }
        unlocking = true
        let completion = PromptUnlockCompletion { [weak self] unlocked in
            guard let self, self.done != nil, self.unlocking else { return }
            self.unlocking = false
            guard self.stillCurrent, self.model.engine.account().current == workspace else {
                self.finish(.denied)
                return
            }
            if unlocked && self.model.engine.screen().state == .unlocked {
                self.finish(.unlocked)
            } else {
                self.stateChanged()
            }
        }
        if hardware {
            let started = model.unlockWithHardwareKey(window: panel, stillCurrent: { [weak self] in
                self?.done != nil && self?.stillCurrent == true
            }, completion: completion, cancelled: { [weak self] in
                self?.unlocking = false
            })
            if !started { unlocking = false }
            return started
        }
        model.engine.unlockRequest(workspace: workspace, password: password, completion: completion)
        return true
    }

    func stateChanged() {
        // App-wide lock state is for rendering only, never proof of approval.
        if !stillCurrent || (ask.unlockOnly && !locked && !unlocking) {
            finish(.denied)
        }
    }

    func approve() {
        guard stillCurrent, !ask.unlockOnly, !locked, !unlocking else { return }
        finish(.approved(everyApp: everyApp))
    }

    func finish(_ outcome: RequestOutcome) {
        guard let done else { return }
        self.done = nil
        validityTimer?.invalidate()
        validityTimer = nil
        password = ""
        stopWaiting()
        if Self.shown === self { Self.shown = nil }
        panel?.delegate = nil
        panel?.close()
        let ownsSlot = Self.active === self
        if ownsSlot { Self.active = nil }
        done(outcome) {
            if ownsSlot {
                Self.queue.finished()
                Self.advance()
            }
        }
    }

    func windowWillClose(_ notification: Notification) {
        finish(.denied)
    }
}

struct RequestView: View {
    @Environment(AppModel.self) private var model
    @Environment(RequestPrompt.self) private var prompt
    @FocusState private var focused: Bool

    var body: some View {
        @Bindable var prompt = prompt
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                Image(nsImage: NSApp.applicationIconImage)
                    .resizable()
                    .frame(width: 48, height: 48)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 6) {
                    Text(prompt.ask.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                    Text(prompt.locked ? tr("request.unlockDetail") : prompt.ask.detail)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if prompt.locked || prompt.unlocking {
                SecureField(tr("lock.masterPassword"), text: $prompt.password)
                    .textFieldStyle(.roundedBorder)
                    .focused($focused)
                    .disabled(prompt.unlocking || model.screen.state == .unlocking)
                    .onSubmit { prompt.unlock() }
                if let problem = model.screen.problem {
                    Text(shown(problem)).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                }
                if model.canUnlockWithSecurityKey {
                    Button { prompt.securityKey() } label: { Label(tr("securityKey.unlock"), systemImage: "key") }
                        .disabled(prompt.unlocking)
                }
                HStack {
                    if prompt.offersTouchId {
                        Button { prompt.touchId() } label: { Label(tr("lock.touchId"), systemImage: "touchid") }
                            .disabled(prompt.unlocking || model.screen.state != .locked)
                    }
                    Spacer()
                    Button(prompt.ask.deny) { prompt.finish(.denied) }.keyboardShortcut(.cancelAction)
                    Button(tr("unlock")) { prompt.unlock() }
                        .keyboardShortcut(.defaultAction)
                        .disabled(prompt.password.isEmpty || prompt.unlocking || model.screen.state != .locked)
                }
            } else {
                if prompt.ask.everyApp {
                    Toggle(tr("ssh.everyApp"), isOn: $prompt.everyApp)
                }
                HStack {
                    Spacer()
                    Button(prompt.ask.deny) { prompt.finish(.denied) }.keyboardShortcut(.cancelAction)
                    if !prompt.ask.unlockOnly {
                        Button(prompt.ask.approve) { prompt.approve() }.keyboardShortcut(.defaultAction)
                    }
                }
            }
        }
        .padding(20)
        .frame(width: 420)
        .ignoresSafeArea()
        .onAppear {
            focused = true
            prompt.touchId(automatically: true)
        }
        .onChange(of: model.screen.state) { prompt.stateChanged() }
        .onChange(of: model.account.current) { prompt.stateChanged() }
    }
}
