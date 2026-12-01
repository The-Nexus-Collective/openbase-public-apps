import AppKit
import UserNotifications

/// The engine's alerts as system notifications; a click opens the message, and a meeting that
/// just started offers to join it.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    private weak var model: AppModel?
    nonisolated private static let meetingCategory = "meeting"
    nonisolated private static let join = "join"

    /// Notifications need the app bundle; a bare `swift run` binary has none.
    private var center: UNUserNotificationCenter? {
        Bundle.main.bundleIdentifier == nil ? nil : UNUserNotificationCenter.current()
    }

    func start(_ model: AppModel) {
        self.model = model
        guard let center else { return }
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
            DispatchQueue.main.async { MainActor.assumeIsolated { Notifier.shared.check() } }
        }
        let join = UNNotificationAction(identifier: Self.join, title: L("Join"), options: [.foreground])
        center.setNotificationCategories([UNNotificationCategory(identifier: Self.meetingCategory, actions: [join], intentIdentifiers: [])])
        // The person may just have changed it in System Settings.
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { Notifier.shared.check() }
        }
    }

    /// Whether macOS lets the app alert and badge its Dock icon. While the person has not
    /// answered the system's question yet, it counts as allowed.
    func check() {
        guard let center else { return }
        center.getNotificationSettings { settings in
            let blocked = switch settings.authorizationStatus {
            case .denied: true
            case .authorized: settings.alertSetting == .disabled || settings.badgeSetting == .disabled
            default: false
            }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    if Notifier.shared.model?.notificationsBlocked != blocked { Notifier.shared.model?.notificationsBlocked = blocked }
                }
            }
        }
    }

    /// The app's own page under Notifications in System Settings.
    func openSettings() {
        let id = Bundle.main.bundleIdentifier ?? ""
        if let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(id)") {
            NSWorkspace.shared.open(url)
        }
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
            "title": alert.title, "body": alert.body, "meeting": alert.meeting ?? "", "meetingUrl": alert.meetingUrl ?? "",
        ]
        if alert.meeting != nil { content.categoryIdentifier = Self.meetingCategory }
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
        let optional = { (key: String) in text(key).isEmpty ? nil : text(key) }
        let alert = AlertView(
            workspace: text("workspace"), channel: text("channel"), message: text("message"),
            thread: optional("thread"), title: text("title"), body: text("body"),
            meeting: optional("meeting"), meetingUrl: optional("meetingUrl"))
        let joining = response.actionIdentifier == Self.join
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                NSApp.activate(ignoringOtherApps: true)
                if joining, let meeting = alert.meeting {
                    self.model?.engine.openMeeting(workspace: alert.workspace, meeting: meeting, link: alert.meetingUrl, title: alert.title)
                } else {
                    self.model?.engine.openAlert(alert: alert)
                }
            }
        }
        completionHandler()
    }
}
