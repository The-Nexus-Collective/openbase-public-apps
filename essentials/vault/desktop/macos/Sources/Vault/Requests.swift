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

@Observable
@MainActor
final class RequestPrompt: NSObject, NSWindowDelegate {
    private(set) static var shown: RequestPrompt?
    private(set) static var waiting: RequestPrompt?

    let ask: RequestAsk
    var everyApp = false
    var password = ""
    @ObservationIgnored private var unlockStarted = false
    @ObservationIgnored private let model: AppModel
    @ObservationIgnored private var panel: NSPanel?
    @ObservationIgnored private var done: ((RequestOutcome) -> Void)?
    @ObservationIgnored private var bundle: String?
    @ObservationIgnored private var watcher: NSObjectProtocol?

    private init(ask: RequestAsk, model: AppModel, done: @escaping (RequestOutcome) -> Void) {
        self.ask = ask
        self.model = model
        self.done = done
    }

    static func present(_ ask: RequestAsk, from bundle: String?, model: AppModel, done: @escaping (RequestOutcome) -> Void) {
        shown?.finish(.denied)
        waiting?.finish(.denied)
        let prompt = RequestPrompt(ask: ask, model: model, done: done)
        prompt.bundle = bundle
        guard prompt.inFront else {
            waiting = prompt
            model.requestWaiting = ask.app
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

    private var inFront: Bool {
        guard let bundle, bundle != Bundle.main.bundlePath else { return true }
        let front = NSWorkspace.shared.frontmostApplication
        return front?.bundleURL?.resolvingSymlinksInPath().path == URL(fileURLWithPath: bundle).resolvingSymlinksInPath().path
            || front?.processIdentifier == getpid()
    }

    private func show() {
        guard done != nil, panel == nil else { return }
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
        guard !password.isEmpty, model.screen.state != .unlocking else { return }
        unlockStarted = true
        model.engine.unlock(password: password)
        password = ""
    }

    func touchId() {
        guard offersTouchId, model.screen.state == .locked else { return }
        unlockStarted = true
        model.engine.quickUnlock()
    }

    func stateChanged() {
        guard !locked else { return }
        if unlockStarted { finish(.unlocked) } else if ask.unlockOnly { finish(.approved(everyApp: false)) }
    }

    func finish(_ outcome: RequestOutcome) {
        guard let done else { return }
        self.done = nil
        stopWaiting()
        if Self.shown === self { Self.shown = nil }
        panel?.delegate = nil
        panel?.close()
        done(outcome)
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
            if prompt.locked {
                SecureField(tr("lock.masterPassword"), text: $prompt.password)
                    .textFieldStyle(.roundedBorder)
                    .focused($focused)
                    .disabled(model.screen.state == .unlocking)
                    .onSubmit { prompt.unlock() }
                if let problem = model.screen.problem {
                    Text(shown(problem)).font(.callout).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                }
                HStack {
                    if prompt.offersTouchId {
                        Button { prompt.touchId() } label: { Label(tr("lock.touchId"), systemImage: "touchid") }
                    }
                    Spacer()
                    Button(prompt.ask.deny) { prompt.finish(.denied) }.keyboardShortcut(.cancelAction)
                    Button(tr("unlock")) { prompt.unlock() }
                        .keyboardShortcut(.defaultAction)
                        .disabled(prompt.password.isEmpty || model.screen.state == .unlocking)
                }
            } else {
                if prompt.ask.everyApp {
                    Toggle(tr("ssh.everyApp"), isOn: $prompt.everyApp)
                }
                HStack {
                    Spacer()
                    Button(prompt.ask.deny) { prompt.finish(.denied) }.keyboardShortcut(.cancelAction)
                    Button(prompt.ask.approve) { prompt.finish(.approved(everyApp: prompt.everyApp)) }.keyboardShortcut(.defaultAction)
                }
            }
        }
        .padding(20)
        .frame(width: 420)
        .ignoresSafeArea()
        .onAppear {
            focused = true
            prompt.touchId()
        }
        .onChange(of: model.screen.state) { prompt.stateChanged() }
    }
}
