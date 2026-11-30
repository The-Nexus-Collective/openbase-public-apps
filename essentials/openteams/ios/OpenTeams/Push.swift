import UIKit
import UserNotifications

/// The device's push address for the engine, which registers it in every workspace of the
/// account. OpenBase.one sends to the phone directly through Apple; only OpenTeams' own
/// notifications reach this app, and its badge counts only those.
@MainActor
final class Push {
    static let shared = Push()

    private weak var model: AppModel?
    private var token: String?
    /// PushKit's token, so a huddle rings as a call (`Calls`).
    private var callToken: String?
    private var granted = false

    /// Stays the same for this installation, also for the share extension.
    private var installation: String {
        let key = "push.installation"
        if let id = Host.defaults.string(forKey: key) { return id }
        let id = UUID().uuidString.lowercased()
        Host.defaults.set(id, forKey: key)
        return id
    }

    /// After the sign-in: asks once whether notifications are allowed and registers either way,
    /// so the server knows the device even when they are not.
    func start(_ model: AppModel) {
        self.model = model
        Task { @MainActor in
            let center = UNUserNotificationCenter.current()
            let settings = await center.notificationSettings()
            if settings.authorizationStatus == .notDetermined {
                granted = (try? await center.requestAuthorization(options: [.alert, .badge, .sound])) ?? false
            } else {
                granted = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            }
            UIApplication.shared.registerForRemoteNotifications()
            if token != nil { register() }
        }
    }

    func received(_ deviceToken: Data) {
        token = deviceToken.map { String(format: "%02x", $0) }.joined()
        register()
    }

    func failed() {
        token = nil
        register()
    }

    func receivedCall(_ token: String?) {
        callToken = token
        if self.token != nil { register() }
    }

    private func register() {
        guard let model, model.account.phase == .ready else { return }
        model.engine.registerPush(device: PushDevice(
            installation: installation,
            token: granted ? token : nil,
            topic: Host.appBundle,
            sandbox: Host.pushSandbox,
            label: UIDevice.current.model,
            callToken: granted ? callToken : nil
        ))
    }

    /// The notification the person tapped: its workspace and the place it points to.
    static func target(_ info: [AnyHashable: Any]) -> (workspace: String, path: String)? {
        guard let workspace = info["tenantId"] as? String, let path = info["path"] as? String else { return nil }
        return (workspace, path)
    }
}
