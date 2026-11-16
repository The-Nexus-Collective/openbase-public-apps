import AppKit
import UserNotifications

/// The engine's alerts as system notifications; a click opens the message.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    private weak var model: AppModel?

    /// Notifications need the app bundle; a bare `swift run` binary has none.
    private var center: UNUserNotificationCenter? {
        Bundle.main.bundleIdentifier == nil ? nil : UNUserNotificationCenter.current()
    }

    func start(_ model: AppModel) {
        self.model = model
        guard let center else { return }
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func post(_ alert: AlertView) {
        guard let center else { return }
        let content = UNMutableNotificationContent()
        content.title = alert.title
        content.body = alert.body
        content.sound = .default
        content.threadIdentifier = alert.channel
        content.userInfo = [
            "workspace": alert.workspace, "channel": alert.channel, "message": alert.message, "thread": alert.thread ?? "",
            "title": alert.title, "body": alert.body,
        ]
        center.add(UNNotificationRequest(identifier: alert.message, content: content, trigger: nil))
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        let text = { (key: String) in info[key] as? String ?? "" }
        let thread = text("thread")
        let alert = AlertView(
            workspace: text("workspace"), channel: text("channel"), message: text("message"),
            thread: thread.isEmpty ? nil : thread, title: text("title"), body: text("body"))
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                NSApp.activate(ignoringOtherApps: true)
                self.model?.engine.openAlert(alert: alert)
            }
        }
        completionHandler()
    }
}
