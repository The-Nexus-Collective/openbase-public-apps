import SwiftUI
import UIKit
import UserNotifications

@main
struct OpenTeamsApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(delegate.model)
                .environment(delegate.model.call)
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
        if !model.demo { Calls.shared.start(model) }
        Metrics.launched()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Push.shared.received(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Push.shared.failed()
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        Uploads.shared.handle(identifier: identifier, completion: completionHandler)
        model.engine.wake()
    }

    /// The engine sends what waits and keeps the store consistent before the system suspends the
    /// app: a suspended app may not hold a lock on a file in the App Group.
    func wentToBack() {
        model.wentToBack()
        guard flushing == .invalid else { return }
        flushing = UIApplication.shared.beginBackgroundTask(withName: "OpenTeams.flush") { [weak self] in self?.endFlush() }
        Task { @MainActor in
            let deadline = Date().addingTimeInterval(20)
            try? await Task.sleep(for: .milliseconds(600))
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

    // MARK: UNUserNotificationCenterDelegate

    /// In front, the live connection already showed the message; the system's banner would say
    /// it twice.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        []
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        guard let target = Push.target(info) else { return }
        await MainActor.run {
            model.awaitingPush = true
            model.engine.openPush(workspace: target.workspace, path: target.path)
        }
    }
}
