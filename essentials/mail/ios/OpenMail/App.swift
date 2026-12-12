import SwiftUI
import UIKit
import UserNotifications

@main
struct OpenMailApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(delegate.model)
        }
        .commands { MailCommands(model: delegate.model) }
        .onChange(of: phase) { _, new in
            switch new {
            case .active: delegate.model.cameToFront()
            case .background: delegate.wentToBack()
            default: break
            }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    let model = AppModel()
    private var flushing: UIBackgroundTaskIdentifier = .invalid

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Push.shared.received(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Push.shared.failed()
    }

    /// Mail in the outbox goes out before the system suspends the app.
    func wentToBack() {
        model.wentToBack()
        guard flushing == .invalid, model.engine.unsent() > 0 else { return }
        flushing = UIApplication.shared.beginBackgroundTask(withName: "OpenMail.send") { [weak self] in self?.endFlush() }
        Task { @MainActor in
            let deadline = Date().addingTimeInterval(25)
            while model.engine.unsent() > 0 && Date() < deadline {
                try? await Task.sleep(for: .milliseconds(300))
            }
            endFlush()
        }
    }

    private func endFlush() {
        guard flushing != .invalid else { return }
        UIApplication.shared.endBackgroundTask(flushing)
        flushing = .invalid
    }

    /// In front, the list already shows the new mail.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.badge]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        guard let target = Push.target(info) else { return }
        await MainActor.run {
            model.engine.openPush(workspace: target.workspace, path: target.path)
        }
    }
}

/// The keyboard on the iPad, as Mail has it; holding ⌘ lists them.
struct MailCommands: Commands {
    let model: AppModel

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button(L("New mail")) { model.compose(.new) }
                .keyboardShortcut("n")
                .disabled(model.account.phase != .ready || model.senders.isEmpty)
        }
        CommandMenu(L("Message")) {
            Group {
                Button(L("Reply")) { model.act(.reply) }.keyboardShortcut("r")
                Button(L("Reply all")) { model.act(.replyAll) }.keyboardShortcut("r", modifiers: [.command, .shift])
                Button(L("Forward")) { model.act(.forward) }.keyboardShortcut("f", modifiers: [.command, .shift])
                Divider()
                Button(L("Archive")) { model.act(.archive) }.keyboardShortcut("a", modifiers: [.command, .control])
                Button(trashLabel(model.message?.role)) { model.act(.trash) }.keyboardShortcut(.delete)
                Button(L("Mark as unread")) { model.act(.unread) }.keyboardShortcut("u", modifiers: [.command, .shift])
                Button(model.message?.flagged == true ? L("Remove star") : L("Star")) { model.act(.flag) }.keyboardShortcut("l", modifiers: [.command, .shift])
                Button(model.message?.role == .junk ? L("Not spam") : L("Report spam")) { model.act(.spam) }.keyboardShortcut("j", modifiers: [.command, .shift])
            }
            .disabled(model.message == nil)
            Divider()
            Button(L("Newer")) { model.step(-1) }
                .keyboardShortcut(.upArrow)
                .disabled((model.position?.index ?? 0) == 0)
            Button(L("Older")) { model.step(1) }
                .keyboardShortcut(.downArrow)
                .disabled(model.position.map { $0.index + 1 >= $0.count } ?? true)
        }
    }
}
