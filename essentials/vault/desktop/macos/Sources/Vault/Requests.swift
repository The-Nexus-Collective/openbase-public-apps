import AppKit
import Observation
import SwiftUI
import VaultText

enum RequestOutcome: Sendable {
    case denied
    case approved(everyApp: Bool)
    case unlocked(BrowserUnlockTarget?)
}

struct RequestAsk {
    let app: String
    let title: String
    let detail: String
    let approve: String
    let deny: String
    let everyApp: Bool
    var unlockOnly = false
    var browserTargets: [BrowserUnlockTarget] = []
    var browserValid: (@Sendable () -> Bool)?
}

final class PromptUnlockCompletion: RequestUnlockCompletion, BrowserUnlockAttempt, Sendable {
    private let attempt: BrowserSelection.Attempt?
    let delivery: @MainActor @Sendable (Bool) -> Void

    init(attempt: BrowserSelection.Attempt? = nil, delivery: @escaping @MainActor @Sendable (Bool) -> Void) {
        self.attempt = attempt
        self.delivery = delivery
    }

    func valid() -> Bool { attempt?.valid() == true }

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
    private(set) var selection: BrowserSelection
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
    @ObservationIgnored private let requestStillValid: (@MainActor @Sendable () -> Bool)?

    private init(ask: RequestAsk, model: AppModel, valid: (@MainActor @Sendable () -> Bool)?, done: @escaping Completion) {
        self.ask = ask
        self.selection = BrowserSelection(ask.browserTargets.map(\.workspace))
        self.model = model
        self.workspace = model.account.current
        self.generation = model.engine.accessGeneration()
        self.requestStillValid = valid
        self.done = done
    }

    static func present(_ ask: RequestAsk, from bundle: String?, model: AppModel,
                        valid: (@MainActor @Sendable () -> Bool)? = nil, done: @escaping Completion) {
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

    private var browserFailure = false

    var browserTarget: BrowserUnlockTarget? {
        ask.browserTargets.first { $0.workspace == selection.selected }
    }

    var needsChoice: Bool { !ask.browserTargets.isEmpty && browserTarget == nil }

    func choose(_ workspace: String?) {
        guard done != nil, stillCurrent, !unlocking, selection.choose(workspace) else { return }
        password = ""
        browserFailure = false
        touchId(automatically: true)
    }

    var locked: Bool {
        if needsChoice { return true }
        guard let target = browserTarget else { return model.screen.state != .unlocked }
        return !model.account.unlockedWorkspaces.contains(target.workspace)
    }

    var canUnlock: Bool {
        if needsChoice { return false }
        guard let target = browserTarget else { return model.screen.state == .locked }
        return locked && model.account.workspaces.contains { $0.id == target.workspace }
    }

    var problem: String? {
        guard !ask.browserTargets.isEmpty else { return model.screen.problem }
        return browserFailure ? tr("browser.unlockFailed") : nil
    }

    var offersTouchId: Bool {
        !needsChoice && model.biometrics && (browserTarget?.quick ?? (model.screen.touchId && model.screen.quickUnlock && model.screen.passwordDue == nil))
    }

    var offersSecurityKey: Bool {
        !needsChoice && (browserTarget?.workspace ?? model.account.current) == model.account.current && model.canUnlockWithSecurityKey
    }

    func unlock() {
        guard !password.isEmpty, startUnlock(password: password) else { return }
        password = ""
    }

    func touchId(automatically: Bool = false) {
        guard offersTouchId, !automatically || model.allowsAutomaticTouchId else { return }
        _ = startUnlock(password: nil)
    }

    func securityKey() {
        guard offersSecurityKey else { return }
        _ = startUnlock(password: nil, hardware: true)
    }

    private func startUnlock(password: String?, hardware: Bool = false) -> Bool {
        guard done != nil, stillCurrent, !unlocking, canUnlock,
              let workspace, workspace == model.account.current else { return false }
        let chosen = browserTarget
        let attempt: BrowserSelection.Attempt?
        if let chosen {
            guard let valid = ask.browserValid, let started = selection.begin(current: valid), started.workspace == chosen.workspace else { return false }
            attempt = started
        } else {
            attempt = nil
        }
        browserFailure = false
        unlocking = true
        let completion = PromptUnlockCompletion(attempt: attempt) { [weak self] unlocked in
            guard let self, self.done != nil, self.unlocking else { return }
            self.unlocking = false
            if let attempt, !self.selection.consume(attempt) { self.finish(.denied); return }
            guard self.stillCurrent, self.browserTarget == chosen, self.model.engine.account().current == workspace else {
                self.finish(.denied)
                return
            }
            let target = chosen?.workspace ?? workspace
            if unlocked && self.model.engine.account().unlockedWorkspaces.contains(target) {
                self.finish(.unlocked(chosen))
            } else {
                self.browserFailure = true
                self.stateChanged()
            }
        }
        if !hardware, let target = chosen {
            model.engine.unlockBrowser(target: target, generation: generation, password: password, completion: completion)
            return true
        }
        if hardware {
            let started = model.unlockWithHardwareKey(window: panel, stillCurrent: { [weak self] in
                self?.done != nil && self?.stillCurrent == true
            }, completion: completion, cancelled: { [weak self] in
                self?.selection.cancel()
                self?.unlocking = false
            })
            if !started { selection.cancel(); unlocking = false }
            return started
        }
        model.engine.unlockRequest(workspace: workspace, password: password, completion: completion)
        return true
    }

    func stateChanged() {
        // App-wide lock state is for rendering only, never proof of approval.
        let targetsChanged = ask.browserTargets.contains { target in
            !model.account.workspaces.contains { $0.id == target.workspace }
                || (model.account.unlockedWorkspaces.contains(target.workspace) && !(unlocking && target == browserTarget))
        }
        if !stillCurrent || targetsChanged || (ask.unlockOnly && !needsChoice && !canUnlock && !unlocking) {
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
        selection.cancel()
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
                if prompt.ask.browserTargets.count > 1 {
                    Picker(tr("fill.workspace"), selection: Binding<String?>(
                        get: { prompt.selection.selected }, set: { prompt.choose($0) }
                    )) {
                        Text(tr("browser.chooseWorkspace")).tag(String?.none).disabled(true)
                        ForEach(prompt.ask.browserTargets, id: \.workspace) { target in
                            Text("\(target.name) (\(target.person.workspace))").tag(String?.some(target.workspace))
                        }
                    }
                    .disabled(prompt.unlocking)
                }
                SecureField(tr("lock.masterPassword"), text: $prompt.password)
                    .textFieldStyle(.roundedBorder)
                    .focused($focused)
                    .disabled(prompt.unlocking || prompt.needsChoice || model.screen.state == .unlocking)
                    .onSubmit { prompt.unlock() }
                if let problem = prompt.problem {
                    Text(shown(problem)).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                }
                if prompt.offersSecurityKey {
                    Button { prompt.securityKey() } label: { Label(tr("securityKey.unlock"), systemImage: "key") }
                        .disabled(prompt.unlocking)
                }
                HStack {
                    if prompt.offersTouchId {
                        Button { prompt.touchId() } label: { Label(tr("lock.touchId"), systemImage: "touchid") }
                            .disabled(prompt.unlocking || !prompt.canUnlock)
                    }
                    Spacer()
                    Button(prompt.ask.deny) { prompt.finish(.denied) }.keyboardShortcut(.cancelAction)
                    Button(tr("unlock")) { prompt.unlock() }
                        .keyboardShortcut(.defaultAction)
                        .disabled(prompt.password.isEmpty || prompt.unlocking || !prompt.canUnlock)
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
            focused = !prompt.needsChoice
            prompt.touchId(automatically: true)
        }
        .onChange(of: prompt.selection.selected) { focused = true }
        .onChange(of: model.screen.state) { prompt.stateChanged() }
        .onChange(of: model.account.current) { prompt.stateChanged() }
    }
}
