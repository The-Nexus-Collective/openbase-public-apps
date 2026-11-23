import AppKit
import LocalAuthentication
import Observation
import Security
import SwiftUI

@Observable
@MainActor
final class AppModel {
    let engine: Engine
    let biometrics: Bool
    private let bridge = Bridge()

    var account: AccountView
    var screen: ScreenView
    var quick: QuickView
    var watchtower: WatchtowerView
    var breachCheck: Bool
    var watch: WatchFilter?
    var notice: String?
    @ObservationIgnored private var quickAccess: QuickAccess?
    @ObservationIgnored var openMain: OpenWindowAction?
    private var noticeSerial = 0

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dir = support.appendingPathComponent("Vault", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let origin = ProcessInfo.processInfo.environment["OPENBASE_ORIGIN"]
        engine = Engine(config: Config(dataDir: dir.path, accessGroup: Self.accessGroup, origin: origin))
        biometrics = LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        account = engine.account()
        screen = engine.screen()
        quick = engine.quick()
        watchtower = engine.watchtower()
        breachCheck = Self.loadBreachCheck()
        engine.setBreachCheck(enabled: breachCheck)
        bridge.model = self
        engine.listen(listener: bridge)
        observe()
        quickAccess = QuickAccess(model: self)
    }

    private static var accessGroup: String? {
        guard let task = SecTaskCreateFromSelf(nil),
              let groups = SecTaskCopyValueForEntitlement(task, "keychain-access-groups" as CFString, nil) as? [String]
        else { return nil }
        return groups.first
    }

    func toggleQuickAccess() {
        quickAccess?.toggle()
    }

    func showMain() {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        if let window = NSApp.windows.first(where: { !($0 is NSPanel) && $0.canBecomeMain && ($0.isVisible || $0.isMiniaturized) }) {
            if window.isMiniaturized { window.deminiaturize(nil) }
            window.makeKeyAndOrderFront(nil)
        } else {
            openMain?(id: "main")
        }
    }

    var workspaceName: String {
        account.workspaces.first { $0.id == account.current }?.name ?? ""
    }

    var canAddItem: Bool {
        screen.vaults.first { $0.id == screen.selected }?.editable ?? false
    }

    func refresh() {
        let account = engine.account()
        if self.account != account { self.account = account }
        let screen = engine.screen()
        if self.screen != screen { self.screen = screen }
        let quick = engine.quick()
        if self.quick != quick { self.quick = quick }
        let watchtower = engine.watchtower()
        if self.watchtower != watchtower { self.watchtower = watchtower }
        if let text = engine.takeNotice() { say(text) }
    }

    func copied(_ text: String) {
        Clipboard.write(text)
        say("Copied. Vault clears the clipboard in 90 seconds.")
    }

    func say(_ text: String) {
        noticeSerial += 1
        let serial = noticeSerial
        withAnimation(.snappy) { notice = text }
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(5))
            if self.noticeSerial == serial { withAnimation(.snappy) { self.notice = nil } }
        }
    }

    private func observe() {
        let lock: @Sendable (Notification) -> Void = { [weak self] _ in
            DispatchQueue.main.async { MainActor.assumeIsolated { self?.engine.lock() } }
        }
        let workspace = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
            workspace.addObserver(forName: name, object: nil, queue: .main, using: lock)
        }
        DistributedNotificationCenter.default().addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main, using: lock)
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.engine.wake() }
        }
    }
}

final class Bridge: Listener, @unchecked Sendable {
    weak var model: AppModel?

    func changed() {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.model?.refresh() }
        }
    }

    func clipboard(text: String) {
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.model?.copied(text) }
        }
    }
}

@MainActor
enum Clipboard {
    private static let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
    private static let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")
    private static var written: Int?

    static func write(_ text: String) {
        let board = NSPasteboard.general
        board.declareTypes([.string, concealed, transient], owner: nil)
        board.setString(text, forType: .string)
        board.setData(Data(), forType: concealed)
        board.setData(Data(), forType: transient)
        let count = board.changeCount
        written = count
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(90))
            if written == count { clear() }
        }
    }

    static func clear() {
        guard let count = written else { return }
        written = nil
        if NSPasteboard.general.changeCount == count { NSPasteboard.general.clearContents() }
    }
}

extension Color {
    init(rgb: UInt32) {
        self.init(
            .sRGB,
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255
        )
    }
}

func formatFingerprint(_ value: String) -> String {
    stride(from: 0, to: value.count, by: 4).map { start in
        let from = value.index(value.startIndex, offsetBy: start)
        return String(value[from..<(value.index(from, offsetBy: 4, limitedBy: value.endIndex) ?? value.endIndex)])
    }.joined(separator: " ")
}
