// Compile alongside Sources/Vault/TouchIDSetup.swift. No system defaults or authentication.
import Foundation

@main
struct TouchIDSetupTests {
    private final class Preferences: TouchIDPreferences {
        var values: [String: Any] = [:]
        func object(forKey key: String) -> Any? { values[key] }
        func set(_ value: Any?, forKey key: String) { values[key] = value }
    }

    private static func settings() -> TouchIDSetup.Target {
        .init(workspace: "a", generation: 1, source: .settings, automatic: false)
    }

    static func main() {
        unlockAndConsent()
        interruption()
        confirmedResult()
        reminders()
        print("Touch ID setup, cancellation, retry, scope and reminders passed")
    }

    private static func unlockAndConsent() {
        var setup = TouchIDSetup()
        let first = settings(), retry = settings()
        setup.begin(first, unlocked: false, enabling: true, available: true)
        setup.confirm(first, available: true)
        setup.validate(workspace: "a", current: true, unlocked: true)
        precondition(setup.phase == .unlocking) // A global state change is not approval.
        setup.finish(.cancelled)
        setup.begin(retry, unlocked: false, enabling: true, available: true)
        setup.unlocked(first, available: true)
        precondition(setup.phase == .unlocking)
        setup.unlocked(retry, available: true)
        precondition(setup.phase == .confirming)
        setup.confirm(first, available: true)
        precondition(setup.phase == .confirming)
        setup.confirm(retry, available: true)
        precondition(setup.phase == .saving(true))
        setup.saved(first, success: true, enabled: true)
        precondition(setup.phase == .saving(true))
        setup.saved(retry, success: true, enabled: true)
        precondition(setup.phase == .idle && setup.status == nil)
    }

    private static func interruption() {
        for (workspace, current, unlocked) in [("b", true, true), ("a", false, true), ("a", true, false)] {
            var setup = TouchIDSetup()
            let request = settings()
            setup.begin(request, unlocked: true, enabling: true, available: true)
            precondition(setup.phase == .confirming)
            setup.validate(workspace: workspace, current: current, unlocked: unlocked)
            setup.confirm(request, available: true)
            precondition(setup.target == nil && setup.status == .interrupted)
        }
        var setup = TouchIDSetup()
        let request = settings()
        setup.begin(request, unlocked: false, enabling: true, available: true)
        setup.validate(workspace: "b", current: true, unlocked: false)
        setup.unlocked(request, available: true)
        precondition(setup.status == .interrupted)
        setup.begin(request, unlocked: false, enabling: true, available: false)
        precondition(setup.status == .unavailable && setup.target == nil)
        setup.begin(request, unlocked: false, enabling: true, available: true)
        setup.unlocked(request, available: false)
        precondition(setup.status == .unavailable && setup.target == nil)
        setup.begin(request, unlocked: true, enabling: true, available: true)
        setup.confirm(request, available: false)
        precondition(setup.status == .unavailable && setup.target == nil)
    }

    private static func confirmedResult() {
        var setup = TouchIDSetup()
        for (success, enabled) in [(true, false), (false, true), (false, false)] {
            let request = settings()
            setup.begin(request, unlocked: true, enabling: true, available: true)
            setup.confirm(request, available: true)
            setup.saved(request, success: success, enabled: enabled)
            precondition(setup.status == .failed && setup.target == nil)
        }
        let disable = settings()
        setup.begin(disable, unlocked: false, enabling: false, available: false)
        precondition(setup.phase == .saving(false))
        setup.saved(disable, success: true, enabled: false)
        precondition(setup.status == nil)
    }

    private static func reminders() {
        let prefs = Preferences()
        let offer = TouchIDOffer(preferences: prefs)
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let request = TouchIDSetup.Target(workspace: "a", generation: 1, source: .quickAccess, automatic: true)
        var setup = TouchIDSetup()
        setup.offerAfterUnlock(request, enabled: true, available: true, offer: offer, now: now)
        setup.offerAfterUnlock(request, enabled: false, available: false, offer: offer, now: now)
        precondition(setup.phase == .idle && offer.due("a", now: now))
        setup.offerAfterUnlock(request, enabled: false, available: true, offer: offer, now: now)
        precondition(setup.phase == .confirming && !offer.due("a", now: now))
        setup.finish()
        setup.offerAfterUnlock(request, enabled: false, available: true, offer: offer, now: now)
        precondition(setup.phase == .idle)
        offer.record("a", remindAfter: now)
        let restarted = TouchIDOffer(preferences: prefs)
        let due = now.addingTimeInterval(30 * 86_400)
        precondition(restarted.due("b", now: now))
        precondition(!restarted.due("a", now: due.addingTimeInterval(-1)))
        precondition(restarted.due("a", now: due))
        setup = TouchIDSetup()
        setup.begin(settings(), unlocked: false, enabling: true, available: true)
        precondition(setup.phase == .unlocking)
        setup.finish(.cancelled)
        precondition(restarted.due("a", now: due))
        setup.offerAfterUnlock(request, enabled: false, available: true, offer: restarted, now: due)
        precondition(setup.phase == .confirming)
        restarted.record("a")
        prefs.set(true, forKey: "touchIdOffered.legacy")
        let again = TouchIDOffer(preferences: prefs)
        precondition(!again.due("a", now: .distantFuture) && !again.due("legacy", now: .distantFuture))
        setup = TouchIDSetup()
        setup.begin(settings(), unlocked: true, enabling: true, available: true)
        precondition(setup.phase == .confirming)
    }
}
