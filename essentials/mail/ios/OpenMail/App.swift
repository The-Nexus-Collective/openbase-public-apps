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
